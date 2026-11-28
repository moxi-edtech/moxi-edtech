import { NextResponse } from "next/server";

import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export async function GET(req: Request) {
  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;
    const s = auth.supabase;

    const url = new URL(req.url);
    const format = (url.searchParams.get("format") || "csv").toLowerCase();
    const days = Number(url.searchParams.get("days") || 90);
    const portal = (url.searchParams.get("portal") || "").trim();

    const since = Number.isFinite(days) && days > 0
      ? new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
      : "1970-01-01T00:00:00.000Z";

    let query = s
      .from("audit_logs")
      .select("created_at, escola_id, portal, action, entity, entity_id, details")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000);

    if (portal) {
      query = query.eq("portal", portal);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ ok: false, error: "Não foi possível exportar os registos." }, { status: 500 });
    }

    const logs = data ?? [];
    const ts = new Date().toISOString().replace(/[:.]/g, "-");

    if (format === "json") {
      const res = NextResponse.json(logs);
      res.headers.set("Cache-Control", "private, no-store");
      res.headers.set("Content-Disposition", `attachment; filename=\"super_admin_audit_${ts}.json\"`);
      return res;
    }

    const csvEscape = (val: unknown) => {
      const s = typeof val === "string" ? val : JSON.stringify(val);
      if (s == null) return "";
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(s) ? "'" + s : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const header = ["created_at", "escola_id", "portal", "action", "entity", "entity_id", "details"];
    const csv = [
      header.map(csvEscape).join(","),
      ...logs.map((log: any) =>
        [
          log.created_at,
          log.escola_id,
          log.portal,
          log.action,
          log.entity,
          log.entity_id ?? "",
          JSON.stringify(log.details ?? {}),
        ].map(csvEscape).join(",")
      ),
    ].join("\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="super_admin_audit_${ts}.csv"`,
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500 });
  }
}
