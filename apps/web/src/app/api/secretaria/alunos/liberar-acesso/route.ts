import { NextResponse } from "next/server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { callAuthAdminJob } from "@/lib/auth-admin-job";
import { assertPortalAccess } from "@/lib/portalAccess";
import { buildCredentialsEmail, sendMail } from "@/lib/mailer";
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
    const canal = (body?.canal || body?.metodoEnvio || "whatsapp") as string;
    const escolaIdRequest = (body?.escolaId || body?.escola_id || null) as string | null;
    const gerarCredenciais = body?.gerarCredenciais !== false;

    if (!["whatsapp", "email", "print"].includes(canal) || (canal === "print" && !gerarCredenciais)) {
      return NextResponse.json({ ok: false, error: "Seleccione um método de entrega válido." }, { status: 400 });
    }

    if (alunoIds.length === 0) {
      return NextResponse.json({ ok: false, error: "Informe alunos para liberar" }, { status: 400 });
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

    const { data: rpcRes, error: rpcErr } = await (s as any).rpc("request_liberar_acesso", {
      p_escola_id: escolaId,
      p_aluno_ids: alunoIds,
      p_canal: canal || "whatsapp",
    });

    if (rpcErr) {
      console.error("[student-access] request failed", { code: rpcErr.code, canal });
      return NextResponse.json({ ok: false, error: "Não foi possível preparar a liberação de acesso." }, { status: rpcErr.code === "42501" ? 403 : 400 });
    }

    const rows = Array.isArray(rpcRes) ? rpcRes : [];
    const alunoIdsLiberados = rows.map((row: any) => row.aluno_id).filter(Boolean);
    let alunosMap = new Map<
      string,
      { nome: string | null; email: string | null; codigo_ativacao: string | null; bi_numero: string | null }
    >();

    if (alunoIdsLiberados.length > 0) {
      const { data: alunosData, error: alunosErr } = await s
        .from("alunos")
        .select("id, nome, email, encarregado_email, codigo_ativacao, bi_numero")
        .eq("escola_id", escolaId)
        .in("id", alunoIdsLiberados);

      if (!alunosErr && alunosData) {
        alunosMap = new Map(
          alunosData.map((row: any) => [
            row.id,
            {
              nome: row.nome ?? null,
              email: row.email ?? row.encarregado_email ?? null,
              codigo_ativacao: row.codigo_ativacao ?? null,
              bi_numero: row.bi_numero ?? null,
            },
          ])
        );
      }
    }

    const detalhes: Array<{
      id: string;
      status: string;
      request_id?: string | null;
      nome?: string | null;
      codigo_ativacao?: string | null;
      login?: string | null;
      senha?: string | null;
      error?: string | null;
      delivery_status: "queued" | "ready_to_print" | "email_accepted" | "delivery_failed" | "requires_password_reset" | "not_delivered";
    }> = [];

    let activationFailed = false;

    for (const row of rows as any[]) {
      const extra = alunosMap.get(row.aluno_id) || { nome: null, email: null, codigo_ativacao: null, bi_numero: null };
      const codigo = extra.codigo_ativacao || row.codigo_ativacao || null;
      let login: string | null = null;
      let senha: string | null = null;
      let status = "queued";
      let error: string | null = null;
      let deliveryStatus: (typeof detalhes)[number]["delivery_status"] = row.enfileirado && canal === "whatsapp" ? "queued" : "not_delivered";

      if (gerarCredenciais) {
        {
          try {
            const result = await callAuthAdminJob(req, "activateStudentAccess", {
              actorId: user.id,
              escolaId,
              alunoId: row.aluno_id,
              // A liberação é idempotente: retries não devem invalidar uma senha
              // temporária que já tenha sido entregue ao aluno.
              resetExistingPassword: false,
            });
            login = (result as any)?.login ?? null;
            senha = (result as any)?.senha ?? null;
            status = (result as any)?.created ? "activated" : "already_activated";

            if (canal === "print") {
              deliveryStatus = login && senha ? "ready_to_print" : "requires_password_reset";
            }
            // Only the selected email channel may send credentials.
            if (canal === "email") {
              deliveryStatus = !senha ? "requires_password_reset" : "delivery_failed";
              if (!extra.email || !login || !senha) {
                error = !senha ? "A conta já existe. Use Redefinir senha se necessário." : "E-mail do aluno ou encarregado indisponível.";
              } else {
              try {
                const mail = buildCredentialsEmail({
                  nome: extra.nome,
                  email: extra.email,
                  numero_processo_login: login,
                  senha_temp: senha,
                  escolaNome: escolaCfg.nome,
                  loginUrl: process.env.NEXT_PUBLIC_APP_URL ? `${process.env.NEXT_PUBLIC_APP_URL}/login` : null
                });

                const sent = await sendMail({
                  idempotencyKey: `student-access:${row.request_id}:${row.aluno_id}`,
                  to: extra.email,
                  subject: mail.subject,
                  html: mail.html,
                  text: mail.text
                });
                deliveryStatus = sent.ok ? "email_accepted" : "delivery_failed";
                if (!sent.ok) error = "Não foi possível enviar o e-mail. A conta foi liberada.";
              } catch {
                deliveryStatus = "delivery_failed";
                error = "Não foi possível enviar o e-mail. A conta foi liberada.";
              }
              }
            }
          } catch (activationError) {
            status = "activation_failed";
            activationFailed = true;
            deliveryStatus = "not_delivered";
            console.error("[student-access] activation failed", { canal });
            error = "Não foi possível concluir a liberação deste aluno.";
          }
        }
      }

      detalhes.push({
        id: row.aluno_id,
        status,
        request_id: row.request_id,
        nome: extra.nome,
        codigo_ativacao: canal === "print" ? null : codigo,
        login,
        senha,
        error,
        delivery_status: deliveryStatus,
      });
    }

    const returned = new Set(detalhes.map(d => d.id));
    for (const id of alunoIds) {
      if (!returned.has(id)) detalhes.push({ id, status: "not_eligible", error: "Aluno indisponível para liberação ou já liberado.", delivery_status: "not_delivered" });
    }
    const liberados = detalhes.filter((detalhe) => detalhe.status === "activated" || detalhe.status === "already_activated").length;
    const partial = activationFailed || detalhes.some(d => d.status === "not_eligible" || ["delivery_failed", "requires_password_reset"].includes(d.delivery_status));
    return NextResponse.json(
      { ok: !partial, liberados, detalhes, ...(partial ? { error: "Nem todos os acessos ou entregas foram concluídos. Consulte o resultado." } : {}) },
      { status: partial ? 207 : 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
