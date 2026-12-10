import { NextResponse } from "next/server";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { provisionStudentAccessForOperator, studentAccessFailureReason } from "@/lib/student-integrity/operator-access";
import { recordAuditServer } from "@/lib/audit";
import { assertPortalAccess } from "@/lib/portalAccess";
import { buildCredentialsEmail, sendMail } from "@/lib/mailer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const alunoId = id;
    if (!alunoId) {
      return NextResponse.json({ ok: false, error: "ID do aluno não fornecido" }, { status: 400 });
    }

    const s = await supabaseServerTyped<any>();
    const { data: userRes } = await s.auth.getUser();
    const user = userRes?.user;
    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const portalCheck = await assertPortalAccess(s as any, user.id, "secretaria");
    if (!portalCheck.ok) {
      return NextResponse.json({ ok: false, error: portalCheck.error }, { status: portalCheck.status });
    }

    const { data: prof, error: profErr } = await s
      .from("profiles")
      .select("role, escola_id, current_escola_id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (profErr) {
      return NextResponse.json({ ok: false, error: profErr.message }, { status: 400 });
    }

    const role = (prof as any)?.role as string | undefined;
    let escolaFromProfile = await resolveEscolaIdForUser(s as any, user.id);
    if (!escolaFromProfile) {
      escolaFromProfile = (prof as any)?.current_escola_id || (prof as any)?.escola_id || null;
    }

    if (!escolaFromProfile) {
      return NextResponse.json({ ok: false, error: "Perfil não está vinculado a uma escola" }, { status: 403 });
    }
    const authz = await requireRoleInSchool({
      supabase: s as any,
      escolaId: escolaFromProfile,
      roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP],
    });
    if (authz.error) return authz.error;

    const { data: aluno, error: alunoErr } = await s
      .from("alunos")
      .select("id, escola_id, usuario_auth_id, profile_id, codigo_ativacao, bi_numero")
      .eq("id", alunoId)
      .eq("escola_id",escolaFromProfile)
      .is("deleted_at",null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (alunoErr) {
      return NextResponse.json({ ok: false, error: alunoErr.message }, { status: 400 });
    }
    if (!aluno) {
      return NextResponse.json({ ok: false, error: "Aluno não encontrado" }, { status: 404 });
    }

    const alunoEscolaId = (aluno as any).escola_id as string | null;
    if (!alunoEscolaId) {
      return NextResponse.json({ ok: false, error: "Aluno sem escola definida" }, { status: 400 });
    }

    if (String(alunoEscolaId) !== String(escolaFromProfile)) {
      return NextResponse.json({ ok: false, error: "Aluno não pertence à escola ativa do usuário" }, { status: 403 });
    }

    const userId = (aluno as any).usuario_auth_id || (aluno as any).profile_id || null;

    if (!userId) {
      const data = await provisionStudentAccessForOperator(s,user.id,alunoEscolaId,alunoId,true);
      return NextResponse.json({ ok: true, login: data?.login, senha: data?.senha, created: Boolean(data?.created) }, {headers:{"Cache-Control":"private, no-store"}});
    }

    const data = await provisionStudentAccessForOperator(s,user.id,alunoEscolaId,alunoId,true,userId);
    const response = { ok: true, login: data?.login, senha: data?.senha };

    try {
      const { data: prof } = await s
        .from("profiles")
        .select("email, nome")
        .eq("user_id", userId)
        .maybeSingle();
      const email = (prof as any)?.email as string | undefined;
      if (email && response.senha) {
        const { data: esc } = await s
          .from("escolas")
          .select("nome")
          .eq("id", alunoEscolaId)
          .maybeSingle();
        const escolaNome = (esc as any)?.nome ?? null;
        const loginUrl = process.env.NEXT_PUBLIC_BASE_URL ? `${process.env.NEXT_PUBLIC_BASE_URL}/login` : null;
        const mail = buildCredentialsEmail({
          nome: (prof as any)?.nome ?? null,
          email,
          numero_processo_login: response.login,
          senha_temp: response.senha,
          escolaNome,
          loginUrl,
        });
        await sendMail({ to: email, subject: mail.subject, html: mail.html, text: mail.text });
      }
    } catch {}

    try {
      await recordAuditServer({
        escolaId: alunoEscolaId,
        portal: "secretaria",
        acao: "ALUNO_RESET_SENHA",
        entity: "aluno",
        entityId: String(alunoId),
        details: {
          performed_by: user.id,
          role,
          login: response.login,
        },
      });
    } catch {}

    return NextResponse.json(response, {headers:{"Cache-Control":"private, no-store"}});
  } catch (e) {
    const reason = studentAccessFailureReason(e);
    console.error("[student-access] reset failed", {reason});
    return NextResponse.json({ ok: false, error: "Não foi possível redefinir a senha.", reason }, { status: reason === "STUDENT_ACCESS_FORBIDDEN" || reason === "STUDENT_ACCESS_SESSION_INVALID" ? 403 : 500, headers:{"Cache-Control":"private, no-store"} });
  }
}
