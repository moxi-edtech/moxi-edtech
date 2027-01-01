// @kf2 allow-scan
import { NextRequest, NextResponse } from "next/server";
import { verifyPublicPauta } from "@/lib/pedagogico/public-pauta-validation";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow, noarchive" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ publicId: string }> }) {
  const result = await verifyPublicPauta((await params).publicId, req.nextUrl.searchParams.get("v"));
  if (result.status === "valid") return NextResponse.json({ ok: true, valid: true, pauta: result.pauta }, { headers });
  if (result.status === "unavailable") return NextResponse.json({ ok: false, valid: false, error: "Verificação temporariamente indisponível." }, { status: 503, headers });
  return NextResponse.json({ ok: false, valid: false, error: "Pauta não encontrada ou já não verificável." }, { status: 404, headers });
}
