import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { normalizePublicColor, resolvePublicSchoolTheme } from "@/lib/school-public-theme";
import { z } from "zod";
import { imageExtension, readWebsiteContent, websiteContentSchema, websiteGalleryPath } from "@/lib/school-website-content";

export const dynamic = "force-dynamic";
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const payload = z.object({
  primary_color: hex, accent_color: hex, footer_color: hex,
  revision: z.number().int().min(0).max(2147483646),
  content: websiteContentSchema.optional(),
}).strict();
const fields = "primary_color, accent_color, footer_color, revision, content" as const;
const roles = ["admin_escola", "admin", "staff_admin", "admin_financeiro"];

function reply(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function context(requestedId: string) {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) return { ok: false, error: reply({ error: "Não autenticado." }, 401) } as const;
  const escolaId = await resolveEscolaIdForUser(db, user.id, requestedId);
  if (!escolaId) return { ok: false, error: reply({ error: "Acesso negado." }, 403) } as const;
  const { data: authorized, error: roleError } = await db.rpc("user_has_role_in_school", { p_escola_id: escolaId, p_roles: roles });
  if (roleError) return { ok: false, error: reply({ error: "Não foi possível verificar permissões." }, 503) } as const;
  if (!authorized) return { ok: false, error: reply({ error: "Acesso negado." }, 403) } as const;
  return { ok: true, db, escolaId } as const;
}

type Params = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Params) {
  const ctx = await context((await params).id);
  if (!ctx.ok) return ctx.error;
  const { db, escolaId } = ctx;
  const [school, palette] = await Promise.all([
    db.from("escolas").select("cor_primaria").eq("id", escolaId).maybeSingle(),
    db.from("school_website_theme").select(fields).eq("escola_id", escolaId).maybeSingle(),
  ]);
  if (school.error || palette.error) return reply({ error: "Não foi possível carregar as cores." }, 503);
  if (!school.data) return reply({ error: "Escola não encontrada." }, 404);
  const theme = resolvePublicSchoolTheme(school.data.cor_primaria, palette.data);
  return reply({ ok: true, palette: { primary_color: theme.primary, accent_color: theme.accent, footer_color: theme.footer, revision: palette.data?.revision ?? 0 }, content: readWebsiteContent(palette.data?.content) });
}

export async function PUT(request: Request, { params }: Params) {
  const ctx = await context((await params).id);
  if (!ctx.ok) return ctx.error;
  const parsed = payload.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Verifique as cores e os limites do conteúdo." }, 400);
  const { revision, content, ...colors } = parsed.data;
  const { db, escolaId } = ctx;
  const next = {
    primary_color: normalizePublicColor(colors.primary_color)!,
    accent_color: normalizePublicColor(colors.accent_color)!,
    footer_color: normalizePublicColor(colors.footer_color)!,
    revision: revision + 1,
    ...(content !== undefined ? { content } : {}),
  };
  const result = revision === 0
    ? await db.from("school_website_theme").insert({ escola_id: escolaId, ...next }).select(fields).maybeSingle()
    : await db.from("school_website_theme").update(next).eq("escola_id", escolaId).eq("revision", revision).select(fields).maybeSingle();
  if (result.error?.code === "23505" || (!result.error && !result.data)) {
    return reply({ error: "O website foi alterado noutra sessão. Recarregue antes de guardar." }, 409);
  }
  if (result.error) return reply({ error: "Não foi possível guardar as cores." }, result.error.code === "42501" ? 403 : 503);
  const { content: storedContent, ...palette } = result.data!;
  return reply({ ok: true, palette, content: readWebsiteContent(storedContent) });
}

export async function POST(request: Request, { params }: Params) {
  const ctx = await context((await params).id);
  if (!ctx.ok) return ctx.error;
  const { db, escolaId } = ctx;
  const max = 2 * 1024 * 1024;
  const declared = Number(request.headers.get("content-length"));
  if (declared > max + 64 * 1024) return reply({ error: "A fotografia deve ter até 2 MB." }, 413);
  const form = await request.formData().catch(() => null);
  const photo = form?.get("photo");
  if (!photo || typeof photo === "string" || photo.size === 0 || photo.size > max) {
    return reply({ error: "Escolha uma fotografia PNG, JPG ou WEBP de até 2 MB." }, 400);
  }
  const bytes = new Uint8Array(await photo.arrayBuffer());
  const extension = imageExtension(photo.type, bytes);
  if (!extension) return reply({ error: "Formato de fotografia inválido." }, 400);
  const file = crypto.randomUUID() + "." + extension;
  const path = websiteGalleryPath(escolaId, file);
  if (!path) return reply({ error: "Escola inválida." }, 400);
  const { error } = await db.storage.from("school-branding").upload(path, bytes, {
    contentType: photo.type, upsert: false, cacheControl: "86400",
  });
  if (error) return reply({ error: "Não foi possível carregar a fotografia." }, error.message.toLowerCase().includes("policy") ? 403 : 503);
  return reply({ ok: true, file, url: db.storage.from("school-branding").getPublicUrl(path).data.publicUrl });
}
