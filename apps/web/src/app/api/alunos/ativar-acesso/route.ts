import { NextResponse } from "next/server";
import { callAuthAdminJob } from "@/lib/auth-admin-job";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const codigo = (body?.codigo || "").toString().trim();
    const bi = (body?.bi || "").toString().trim();

    if (!codigo || !bi) {
      return NextResponse.json({ ok: false, error: "Informe código e BI" }, { status: 400 });
    }

    const activationToken = typeof body?.token === "string" ? body.token : undefined;
    const result = await callAuthAdminJob(req, "activateStudentAccess", { codigo, bi, activationToken });
    const login = (result as any)?.login as string | undefined;
    const senha = (result as any)?.senha as string | undefined;
    const created = Boolean((result as any)?.created);
    return NextResponse.json({ ok: true, login, senha, created }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message === "Código ou BI inválido.") return NextResponse.json({ ok: false, error: message }, { status: 403 });
    console.error("[student-access] public activation failed");
    return NextResponse.json({ ok: false, error: "Não foi possível activar o acesso. Contacte a Secretaria." }, { status: 500 });
  }
}
