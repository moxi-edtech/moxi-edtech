import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { provisionStudentAccessForOperator, studentAccessFailureReason } from "@/lib/student-integrity/operator-access";
import { assertPortalAccess } from "@/lib/portalAccess";
import type { Database } from "~types/supabase";

export async function POST(req: Request) {
  try {
    const s = await supabaseServerTyped<Database>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const portalCheck = await assertPortalAccess(s as any, user.id, "secretaria");
    if (!portalCheck.ok) {
      return NextResponse.json({ ok: false, error: portalCheck.error }, { status: portalCheck.status });
    }

    const body = await req.json().catch(() => null);
    const alunoIds = Array.isArray(body?.alunoIds) ? [...new Set<string>(body.alunoIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0))] : [];
    const canal = (body?.canal || body?.metodoEnvio || "digital") as string;
    const escolaIdRequest = (body?.escolaId || body?.escola_id || null) as string | null;
    const gerarCredenciais = body?.gerarCredenciais !== false;

    if (!["digital", "whatsapp", "email", "print"].includes(canal) || (canal === "print" && !gerarCredenciais)) {
      return NextResponse.json({ ok: false, error: "Seleccione um método de entrega válido." }, { status: 400 });
    }

    if (alunoIds.length === 0 || alunoIds.length > 50 || alunoIds.some(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
      return NextResponse.json({ ok: false, error: "Seleccione até 50 alunos válidos." }, { status: 400 });
    }

    const escolaId = await resolveEscolaIdForUser(s as any, user.id, escolaIdRequest);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 400 });

    const { data: escolaCfg, error: escolaCfgErr } = await s
      .from("escolas")
      .select("nome, aluno_portal_enabled")
      .eq("id", escolaId)
      .maybeSingle();
    if (escolaCfgErr) return NextResponse.json({ ok: false, error: `Erro ao buscar config da escola: ${escolaCfgErr.message}` }, { status: 400 });
    if (!escolaCfg?.aluno_portal_enabled) {
      return NextResponse.json(
        { ok: false, error: "O Portal do Aluno não está habilitado para esta escola nas configurações globais." },
        { status: 409 }
      );
    }

    const authz = await authorizeEscolaAction(s as any, escolaId, user.id, []);
    if (!authz.allowed) return NextResponse.json({ ok: false, error: `Sem permissão: ${authz.reason || "Ação não autorizada"}` }, { status: 403 });

    // Digital delivery uses both independent canonical channels. A missing
    // contact on one channel must not prevent the other from being queued.
    const channels = canal === "digital" ? ["whatsapp", "email"] : [canal];
    const channelErrors: string[] = [];
    const rows: Array<{aluno_id:string;request_id:string;enfileirado:boolean;canal:string}> = [];
    for (const deliveryChannel of channels) {
      const { data: rpcRes, error: rpcErr } = await (s as any).rpc("request_liberar_acesso", {
        p_escola_id: escolaId,
        p_aluno_ids: alunoIds,
        p_canal: deliveryChannel,
      });
      if (rpcErr) {
        const reason = rpcErr.message === "STUDENT_ACCESS_UNAVAILABLE" ? "STUDENT_ACCESS_UNAVAILABLE"
          : rpcErr.message === "STUDENT_ACCESS_SESSION_INVALID" ? "STUDENT_ACCESS_SESSION_INVALID"
          : rpcErr.message === "PLAN_LIMIT" ? "PLAN_LIMIT" : "OTHER";
        console.error("[student-access] request failed", { code: rpcErr.code, canal: deliveryChannel, reason });
        if (channels.length === 1) {
          return NextResponse.json({ ok: false, error: rpcErr.message === "PLAN_LIMIT" ? "O limite de licenças do plano foi atingido." : "Não foi possível preparar a liberação de acesso." }, { status: rpcErr.code === "42501" ? 403 : rpcErr.message === "PLAN_LIMIT" ? 409 : 400 });
        }
        channelErrors.push(deliveryChannel);
        continue;
      }
      for (const row of Array.isArray(rpcRes) ? rpcRes : []) rows.push({...row,canal:deliveryChannel});
    }
    if (channelErrors.length === channels.length) {
      return NextResponse.json({ok:false,error:"Não foi possível preparar os convites de acesso.",channelErrors},{status:409,headers:{"Cache-Control":"no-store"}});
    }

    const alunoIdsLiberados = [...new Set(rows.map(row => row.aluno_id).filter(Boolean))];
    let alunosMap = new Map<
      string,
      { nome: string | null }
    >();

    if (alunoIdsLiberados.length > 0) {
      const { data: alunosData, error: alunosErr } = await s
        .from("alunos")
        .select("id, nome")
        .eq("escola_id", escolaId)
        .in("id", alunoIdsLiberados);

      if (!alunosErr && alunosData) {
        alunosMap = new Map(
          alunosData.map((row: any) => [
            row.id,
            {
              nome: row.nome ?? null,
            },
          ])
        );
      }
    }

    const detalhes: Array<{
      id: string;
      status: string;
      request_id?: string | null;
      canal?: string;
      nome?: string | null;
      codigo_ativacao?: string | null;
      login?: string | null;
      senha?: string | null;
      error?: string | null;
      delivery_status: "queued" | "ready_to_print" | "invitation_sent" | "delivery_failed" | "requires_password_reset" | "not_delivered";
    }> = [];

    let activationFailed = false;

    for (const row of rows as any[]) {
      const extra = alunosMap.get(row.aluno_id) || { nome: null };
      let login: string | null = null;
      let senha: string | null = null;
      let status = canal !== "print" && !row.enfileirado ? "invitation_sent" : "queued";
      let error: string | null = null;
      let deliveryStatus: (typeof detalhes)[number]["delivery_status"] = canal === "print" ? "not_delivered" : row.enfileirado ? "queued" : "invitation_sent";

      if (gerarCredenciais && canal === "print") {
        {
          try {
            // No Worker self-fetch. Do not reset a previously delivered password.
            const result = await provisionStudentAccessForOperator(s, user.id, escolaId, row.aluno_id, false);
            login = (result as any)?.login ?? null;
            senha = (result as any)?.senha ?? null;
            status = (result as any)?.created ? "activated" : "already_activated";

            if (canal === "print") {
              deliveryStatus = login && senha ? "ready_to_print" : "requires_password_reset";
            }
          } catch (activationError) {
            status = "activation_failed";
            activationFailed = true;
            deliveryStatus = "not_delivered";
            console.error("[student-access] activation failed", { canal, reason: studentAccessFailureReason(activationError) });
            error = "Não foi possível concluir a liberação deste aluno.";
          }
        }
      }

      detalhes.push({
        id: row.aluno_id,
        status,
        request_id: row.request_id,
        canal: row.canal,
        nome: extra.nome,
        codigo_ativacao: null,
        login,
        senha,
        error,
        delivery_status: deliveryStatus,
      });
    }

    const returned = new Set(detalhes.map(d => d.id));
    for (const id of alunoIds) {
      if (!returned.has(id)) detalhes.push({ id, status: "not_eligible", error: canal === "print" ? "Aluno indisponível, bloqueado ou com acesso já liberado. Verifique o cadastro; para uma conta existente, use Redefinir senha se necessário." : "Aluno indisponível, já liberado ou sem BI/contacto para activação remota. Escolha impressão se aplicável.", delivery_status: "not_delivered" });
    }
    const liberados = detalhes.filter((detalhe) => detalhe.status === "activated" || detalhe.status === "already_activated").length;
    const partial = channelErrors.length > 0 || activationFailed || detalhes.some(d => d.status === "not_eligible" || ["delivery_failed", "requires_password_reset"].includes(d.delivery_status));
    return NextResponse.json(
      { ok: !partial, liberados, detalhes, channelErrors, ...(partial ? { error: "Nem todos os acessos ou entregas foram concluídos. Consulte o resultado." } : {}) },
      { status: partial ? 207 : 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
