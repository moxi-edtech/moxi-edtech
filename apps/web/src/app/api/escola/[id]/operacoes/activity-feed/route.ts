import { NextRequest, NextResponse } from "next/server";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";
import { ACTIVITY_FEED_ALLOWED_FAMILIES, DIRECTION_ACTIVITY_EXCLUDED_TYPES, parseActivityFeedFamilies, type ActivityFeedItem } from "@/lib/admin/activityFeed";
import { getGradeActivityContextIds, withGradeActivityContext } from "@/lib/admin/operationalGradeActivityContext";
import { getOperationalEnrollmentClassIds, withOperationalEnrollmentClassNames } from "@/lib/admin/operationalEnrollmentActivityContext";
import { K12_OPERACOES_ROLE_GROUP } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_FAMILIES = ACTIVITY_FEED_ALLOWED_FAMILIES;

function jsonNoStore(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
}

function parseLimit(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LIMIT;
  return Math.min(parsed, MAX_LIMIT);
}

function decodeCursor(cursor: string | null): { occurredAt: string; id: string } | null {
  if (!cursor) return null;

  try {
    const plain = Buffer.from(cursor, "base64").toString("utf8");
    const [occurredAt, id] = plain.split("|");
    if (!occurredAt || !id) return null;
    return { occurredAt, id };
  } catch {
    return null;
  }
}

function encodeCursor(item: Pick<ActivityFeedItem, "occurred_at" | "id">): string {
  return Buffer.from(`${item.occurred_at}|${item.id}`).toString("base64");
}

function normalizeActivityItem(row: Record<string, unknown>): ActivityFeedItem {
  const payload = (row.payload && typeof row.payload === "object" ? row.payload : {}) as Record<string, unknown>;
  return {
    ...(row as unknown as ActivityFeedItem),
    priority: (row.priority ?? payload.priority ?? "informativa") as ActivityFeedItem["priority"],
    action_label: (row.action_label ?? payload.action_label ?? null) as string | null,
    action_url: (row.action_url ?? payload.action_url ?? null) as string | null,
    payload,
  };
}

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id: requestedEscolaId } = await context.params;

  try {
    const supabase = await createRouteClient();
    const { data: authData } = await supabase.auth.getUser();
    const user = authData?.user;

    if (!user) {
      return jsonNoStore({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
    if (!resolvedEscolaId) {
      return jsonNoStore({ ok: false, error: "Sem permissão" }, { status: 403 });
    }

    const roleCheck = await requireRoleInSchool({
      supabase: supabase as any,
      escolaId: resolvedEscolaId,
      roles: [...K12_OPERACOES_ROLE_GROUP],
    });

    if (roleCheck.error) return roleCheck.error;

    const { searchParams } = request.nextUrl;
    const limit = parseLimit(searchParams.get("limit"));
    const familiesResult = parseActivityFeedFamilies(searchParams.get("families"), DEFAULT_FAMILIES);
    if (familiesResult.error) {
      return jsonNoStore({ ok: false, error: familiesResult.error }, { status: 400 });
    }
    const families = familiesResult.families;
    const cursor = decodeCursor(searchParams.get("cursor"));

    let query = (supabase as any)
      .from("vw_admin_activity_feed_enriched")
      .select(
        "id, escola_id, occurred_at, event_family, event_type, actor_name, headline, subline, amount_kz, turma_nome, aluno_nome, payload"
      )
      .eq("escola_id", resolvedEscolaId)
      .in("event_family", families)
      .not("event_type", "in", `(${DIRECTION_ACTIVITY_EXCLUDED_TYPES.join(",")})`)
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);

    if (cursor) {
      query = query.or(
        `occurred_at.lt.${cursor.occurredAt},and(occurred_at.eq.${cursor.occurredAt},id.lt.${cursor.id})`
      );
    }

    const { data, error } = await query;
    if (error) {
      console.error("[operacoes/activity-feed] query failed", error);
      return jsonNoStore({ ok: false, error: "Falha ao carregar feed operacional" }, { status: 500 });
    }

    const rows = (data ?? []).map((row: Record<string, unknown>) => normalizeActivityItem(row));
    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const nextCursor = hasNextPage ? encodeCursor(items[items.length - 1]) : null;
    const { eventIds, subjectIds } = getGradeActivityContextIds(items);
    const classIds = getOperationalEnrollmentClassIds(items);

    // Enrich only the already-authorized page, using the same tenant session.
    const [grades, subjects, classes] = await Promise.all([
      eventIds.length
        ? supabase.from("admin_activity_events")
            .select("id, entity_id")
            .eq("escola_id", resolvedEscolaId)
            .eq("event_type", "NOTA_LANCADA_BATCH")
            .in("id", eventIds)
        : { data: null },
      subjectIds.length
        ? supabase.from("disciplinas_catalogo")
            .select("id, nome")
            .eq("escola_id", resolvedEscolaId)
            .in("id", subjectIds)
        : { data: null },
      classIds.length
        ? supabase.from("turmas")
            .select("id, nome")
            .eq("escola_id", resolvedEscolaId)
            .in("id", classIds)
        : { data: null },
    ]);

    return jsonNoStore({
      ok: true,
      items: withOperationalEnrollmentClassNames(
        withGradeActivityContext(items, grades.data ?? [], subjects.data ?? []),
        classes.data ?? [],
      ),
      nextCursor,
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[operacoes/activity-feed] unexpected failure", error);
    return jsonNoStore({ ok: false, error: "Erro inesperado" }, { status: 500 });
  }
}
