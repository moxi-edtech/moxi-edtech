import { NextResponse } from "next/server";
import { z } from "zod";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveAuthorizedImportSchool } from "../import-school-context";

type Params = { params: Promise<{ importId: string }> };
const importIdSchema = z.string().uuid();

/** The selected school is checked before querying, editing or removing a row. */
async function context(request: Request, params: Params) {
  const { importId } = await params.params;
  if (!importIdSchema.safeParse(importId).success) {
    return { error: NextResponse.json({ error: "Importação inválida." }, { status: 400 }) } as const;
  }
  const client = await createRouteClient();
  const { data: auth } = await client.auth.getUser();
  if (!auth.user) {
    return { error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) } as const;
  }
  const scope = await resolveAuthorizedImportSchool(client as any, request, auth.user.id);
  if (scope.error) return { error: scope.error } as const;
  return { client, importId, escolaId: scope.escolaId, error: null } as const;
}

export async function GET(request: Request, params: Params) {
  const scope = await context(request, params);
  if (scope.error) return scope.error;
  const { data: item, error } = await scope.client
    .from("import_migrations")
    .select("id,escola_id,file_name,status,total_rows,imported_rows,error_rows,processed_at,created_at")
    .eq("id", scope.importId)
    .eq("escola_id", scope.escolaId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível consultar a importação." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Importação não encontrada." }, { status: 404 });
  return NextResponse.json({ ok: true, item });
}

export async function PATCH(request: Request, params: Params) {
  const scope = await context(request, params);
  if (scope.error) return scope.error;
  const body = await request.json().catch(() => null);
  const name = typeof body?.file_name === "string" ? body.file_name.trim() : "";
  if (!name || name.length > 255) {
    return NextResponse.json({ error: "Indique um nome válido (até 255 caracteres)." }, { status: 400 });
  }
  const { data: changed, error } = await scope.client
    .from("import_migrations")
    .update({ file_name: name })
    .eq("id", scope.importId)
    .eq("escola_id", scope.escolaId)
    .select("id")
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Não foi possível renomear a importação." }, { status: 400 });
  if (!changed) return NextResponse.json({ error: "Importação não encontrada nesta escola." }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request, params: Params) {
  const scope = await context(request, params);
  if (scope.error) return scope.error;

  const { data: item, error: lookupError } = await scope.client
    .from("import_migrations")
    .select("id,storage_path")
    .eq("id", scope.importId)
    .eq("escola_id", scope.escolaId)
    .maybeSingle();
  if (lookupError) return NextResponse.json({ error: "Não foi possível consultar a importação." }, { status: 500 });
  if (!item) return NextResponse.json({ error: "Importação não encontrada nesta escola." }, { status: 404 });

  const { error: discardError } = await (scope.client as any).rpc("discard_student_import", {
    p_import_id: scope.importId,
    p_escola_id: scope.escolaId,
  });
  if (discardError) {
    const status = discardError.code === "42501" ? 403 : ["40001", "40P01"].includes(discardError.code) ? 409 : 500;
    return NextResponse.json({ error: status === 409 ? "Esta importação já tem dados associados e não pode ser eliminada." : "Não foi possível eliminar a importação." }, { status });
  }

  // Storage is not part of the PostgreSQL transaction. Never remove the file
  // before committing the discard; a failed cleanup leaves only an orphan.
  let storageCleanupPending = false;
  if (item.storage_path) {
    try {
      const { error } = await scope.client.storage.from("migracoes").remove([item.storage_path]);
      storageCleanupPending = Boolean(error);
    } catch { storageCleanupPending = true; }
  }
  return NextResponse.json({ ok: true, storageCleanupPending });
}
