import { NextResponse } from "next/server";
import { inngest } from "@/inngest/client";
import { FISCAL_PROVIDER_SANDBOX_EVENT, fiscalProviderSandboxEnabled } from "@/inngest/functions/fiscal-provider-sandbox";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

/** Queues one simulated batch. It takes nothing from the caller: the database decides what is due. */
export async function POST() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return auth.response;
  if (process.env.FISCAL_ADMIN_SANDBOX !== "1" || !fiscalProviderSandboxEnabled()) {
    return NextResponse.json({ ok: false, error: "Processamento simulado indisponível neste ambiente." }, { status: 503, headers });
  }
  try {
    await inngest.send({ name: FISCAL_PROVIDER_SANDBOX_EVENT, data: {} });
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível pedir o processamento. Tente novamente." }, { status: 503, headers });
  }
  return NextResponse.json({ ok: true }, { status: 202, headers });
}
