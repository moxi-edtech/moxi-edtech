import { randomUUID } from "node:crypto";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseRouteClient } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  step_code: z.enum(["planilhas", "docs_legais"]),
  created_by: z.literal("escola"),
  categoria: z.enum(["alunos", "bolseiros", "pagamentos", "horarios", "estrutura", "outros"]).default("outros"),
});

const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

const MAX_FILE_BYTES = 4 * 1024 * 1024; // Multipart headroom on Vercel.

function slugFilePart(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || "documento";
}

function extensionForType(type: string) {
  if (type === "application/pdf") return "pdf";
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  if (type === "image/jpeg" || type === "image/jpg") return "jpg";
  if (type === "text/csv") return "csv";
  if (type === "application/msword") return "doc";
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (type === "application/vnd.ms-excel") return "xls";
  return "bin";
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;

    if (!token) {
      return NextResponse.json({ ok: false, error: "Token inválido" }, { status: 400 });
    }

    const form = await req.formData().catch(() => null);
    if (!form) {
      return NextResponse.json({ ok: false, error: "Payload inválido." }, { status: 400 });
    }

    const parsed = BodySchema.safeParse({
      step_code: form.get("step_code"),
      created_by: form.get("created_by"),
      categoria: form.get("categoria") || undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Dados inválidos: " + parsed.error.issues[0]?.message }, { status: 400 });
    }

    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: "Arquivo obrigatório." }, { status: 400 });
    }

    if (!ALLOWED_TYPES.has(file.type)) {
      return NextResponse.json({ ok: false, error: "Formato de arquivo não suportado." }, { status: 400 });
    }

    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ ok: false, error: "O ficheiro está vazio ou excede 4 MB." }, { status: 400 });
    }

    const { step_code, created_by, categoria } = parsed.data;

    const supabase = await supabaseRouteClient();
    const { data: trackingData, error: trackingError } = await (supabase.rpc as any)("get_onboarding_tracking_payload", {
      p_token: token,
    });

    if (trackingError || !trackingData?.ok || !trackingData.request?.id || ["cancelado", "activo"].includes(trackingData.request.status)) {
      return NextResponse.json({ ok: false, error: "Erro ao validar a etapa do onboarding." }, { status: 400 });
    }

    const targetStep = Array.isArray(trackingData?.steps)
      ? trackingData.steps.find((step: { step_code?: string; owner_type?: string; status?: string }) => step.step_code === step_code)
      : null;

    if (!targetStep) {
      return NextResponse.json({ ok: false, error: "Etapa de onboarding não encontrada." }, { status: 400 });
    }

    if (created_by === "escola" && targetStep.owner_type !== "escola") {
      return NextResponse.json(
        { ok: false, error: "A escola só pode enviar documentos para etapas sob sua responsabilidade." },
        { status: 403 }
      );
    }

    // Upload to Supabase Storage
    const fileName = `${categoria}_${randomUUID()}.${extensionForType(file.type)}`;
    const filePath = `${trackingData.request.id}/${slugFilePart(step_code)}/${fileName}`;
    const storage = supabaseServerRole();
    const bytes = await file.arrayBuffer();

    const { error: uploadError } = await storage.storage
      .from("onboarding")
      .upload(filePath, bytes, {
        contentType: file.type,
        upsert: false,
      });

    if (uploadError) {
      return NextResponse.json({ ok: false, error: "Não foi possível enviar o ficheiro." }, { status: 500 });
    }

    const { data: rpcData, error: rpcError } = await (storage.rpc as any)("crm_register_school_upload", {
      p_token: token,
      p_step_code: step_code,
      p_file_path: filePath,
      p_category: step_code === "planilhas" ? categoria : "outros",
      p_original_name: file.name.trim().slice(0,240) || "Documento",
    });

    if (rpcError) {
      await storage.storage.from("onboarding").remove([filePath]).catch(() => null);
      return NextResponse.json({ ok: false, error: "Não foi possível registar o ficheiro." }, { status: 500 });
    }

    if (!rpcData?.ok) {
      await storage.storage.from("onboarding").remove([filePath]).catch(() => null);
      return NextResponse.json({ ok: false, error: rpcData?.error || "Erro ao registrar upload." }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      upload: rpcData.upload,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir o envio." }, { status: 500 });
  }
}
