import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    if (!token) {
      return NextResponse.json({ ok: false, error: "Token inválido" }, { status: 400 });
    }

    const supabase = await supabaseRouteClient();
    const {data, error} = await (supabase.rpc as any)("get_onboarding_tracking_with_terms", {p_token: token});
    if (error || !data?.ok || data.request?.status === "cancelado") {
      return NextResponse.json({ok:false,error:"Pedido indisponível."},{status:404,headers:{"Cache-Control":"no-store"}});
    }
    return NextResponse.json({ok:true,messages:data.messages || []},{headers:{"Cache-Control":"no-store"}});
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir o pedido." }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    if (!token) {
      return NextResponse.json({ ok: false, error: "Token inválido" }, { status: 400 });
    }

    const body = await req.json();
    const { sender_name, message, step_code } = body;

    if (typeof sender_name !== "string" || typeof message !== "string" || sender_name.trim().length < 2 || sender_name.trim().length > 120 || message.trim().length < 2 || message.trim().length > 4000) {
      return NextResponse.json({ ok: false, error: "Nome e mensagem são obrigatórios" }, { status: 400 });
    }

    const supabase = await supabaseRouteClient();
    const { data: doubt, error: insertError } = await (supabase as any).rpc(
      "create_onboarding_doubt_by_token",
      {
        p_token: token,
        p_sender_name: sender_name,
        p_message: message,
        p_step_code: step_code || null,
      }
    );

    if (insertError) {
      if (insertError.message?.includes("onboarding_not_found")) {
        return NextResponse.json({ ok: false, error: "Pedido não encontrado" }, { status: 404 });
      }
      if (insertError.message?.includes("rate_limit_exceeded")) {
        return NextResponse.json(
          { ok: false, error: "Muitas mensagens. Tente novamente mais tarde." },
          { status: 429 }
        );
      }
      return NextResponse.json({ ok: false, error: "Não foi possível registar a mensagem." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, doubt });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: "Não foi possível concluir o pedido." }, { status: 500 });
  }
}
