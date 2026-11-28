// @kf2 allow-scan
import { NextResponse } from "next/server";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

const DOCUMENT_BUCKETS = [
  "documentos",
  "documentos_emitidos",
  "documentos_oficiais",
  "boletins",
  "recibos",
  "declaracoes",
  "pautas_zip",
];

export async function GET() {
  try {
    const auth = await requireSuperAdminRoute();
    if (!auth.ok) return auth.response;
    const s = auth.supabase;

    const { data, error } = await (s as any).rpc("admin_get_storage_usage", {
      p_limit: 200,
      p_bucket_ids: DOCUMENT_BUCKETS,
    });

    if (error) {
      return NextResponse.json({ ok: false, error: "Não foi possível consultar o armazenamento." }, { status: 400 });
    }

    const items = (data || []) as Array<{
      escola_id: string;
      escola_nome: string | null;
      total_bytes: number | null;
      total_documentos: number | null;
      last_30d_bytes: number | null;
      projected_30d_bytes: number | null;
    }>;

    const totalBytes = items.reduce((sum, item) => sum + Number(item.total_bytes ?? 0), 0);
    const alerts = {
      escolas_criticas: items.filter((item) => Number(item.total_bytes ?? 0) >= 200 * 1024 * 1024),
      total_critico: totalBytes >= 800 * 1024 * 1024,
    };

    return NextResponse.json({ ok: true, items, totalBytes, alerts });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir a operação." }, { status: 500 });
  }
}
