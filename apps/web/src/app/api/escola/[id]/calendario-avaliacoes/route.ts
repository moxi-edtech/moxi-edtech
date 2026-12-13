import { NextResponse } from "next/server";
import { printAssessmentCalendar,parseAssessmentPrintTerm,assessmentPrintError } from "@/lib/academico/assessment-calendar-print-server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { authorizePedagogicalOperation } from "@/lib/escola/disciplinas";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const ROLES = [
  "secretaria", "secretaria_financeiro", "admin_secretaria", "admin_secretario",
  "admin", "admin_escola", "staff_admin", "admin_financeiro", "diretor",
] as const;

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const d = new Date(s + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}, "Data inválida");
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida");
const fields = z.object({
  turma_id: uuid,
  turma_disciplina_id: uuid,
  periodo_letivo_id: uuid,
  tipo: z.enum(["Teste", "Prova trimestral", "Trabalho", "Outra"]),
  data: date,
  inicio: hour,
  fim: hour.nullable(),
  descricao: z.string().trim().max(500).nullable(),
}).refine((s) => !s.fim || s.fim > s.inicio, {
  message: "A hora de término deve ser posterior ao início.",
});
const payload = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), items: z.array(fields).min(1).max(500) }),
  z.object({ action: z.literal("edit"), id: uuid, data: date, inicio: hour,
    fim: hour.nullable(), descricao: z.string().trim().max(500).nullable(),
    tipo: z.enum(["Teste", "Prova trimestral", "Trabalho", "Outra"]) }),
  z.object({ action: z.literal("publish"), ids: z.array(uuid).min(1).max(1000) }),
  z.object({ action: z.literal("cancel"), id: uuid }),
  z.object({ action: z.literal("confirm-realization"), id: uuid, expected: z.string().datetime({offset:true}) }).strict(),
  z.object({ action: z.literal("revoke-realization"), id: uuid, expected: z.string().datetime({offset:true}),
    reason:z.enum(["registo_incorrecto","nao_realizada","reagendamento"]) }).strict(),
]);

async function authorize(id: string, operation: "read" | "manage") {
  const db = await supabaseServerTyped<any>();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { error: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  const resolved = await resolveEscolaParam(db, id);
  if (!resolved.escolaId) {
    return { error: NextResponse.json({ ok: false, error: "Escola inexistente" }, { status: 404 }) };
  }
  const escolaId = await resolveEscolaIdForUser(db, user.id, resolved.escolaId);
  if (escolaId !== resolved.escolaId) {
    return { error: NextResponse.json({ ok: false, error: "Outra escola não autorizada" }, { status: 403 }) };
  }
  const check = await authorizePedagogicalOperation(db, escolaId, user.id, operation === "read" ? "calendar.read" : "calendar.manage", ROLES);
  if (!check.allowed) return { error: NextResponse.json({ ok: false, error: "Sem permissão" }, { status: 403 }) };
  return { db, escolaId, user, pedagogical: check.pedagogical };
}

// Preserve complete bounded catalogues with at most 50 records per query.
async function catalogue(build: () => any, ceiling: number) {
  const rows: any[] = [];
  for (let offset = 0; offset < ceiling; offset += 50) {
    const result = await build().range(offset, offset + 49);
    if (result.error) return { data: [], error: result.error };
    rows.push(...(result.data ?? []));
    if ((result.data ?? []).length < 50) break;
  }
  return { data: rows, error: null };
}

type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: Context) {
  try {
    const auth = await authorize((await context.params).id, "read");
    if (auth.error) return auth.error;
    const { db, escolaId } = auth;
    const search = new URL(req.url).searchParams;
    const requestedYear = search.get("ano_letivo_id");
    if (requestedYear && !uuid.safeParse(requestedYear).success) {
      return NextResponse.json({ ok: false, error: "Ano letivo inválido" }, { status: 400 });
    }
    // O calendário operacional usa exclusivamente o ano letivo ativo da escola.
    // Um query param não pode reativar turmas históricas/arquivadas.
    const { data: ano, error: yearError } = await db.from("anos_letivos")
      .select("id,ano,ativo,data_inicio,data_fim,arquivado_em")
      .eq("escola_id", escolaId).eq("ativo", true)
      .order("ano", { ascending: false }).order("id").limit(1).maybeSingle();
    if (yearError) throw yearError;
    if (!ano) return NextResponse.json({ ok: true, ano: null, periodos: [], turmas: [], disciplinas: [], ofertas: [], items: [], historico: [] });
    if (requestedYear && requestedYear !== ano.id) {
      return NextResponse.json({ ok: false, error: "O calendário apresenta apenas o ano letivo ativo desta escola." }, { status: 409 });
    }

    if(search.get("modo")==="realizacao"){
      if(ano.arquivado_em)return NextResponse.json({ok:false,error:"O ano lectivo está arquivado."},{status:409});
      const cursor=search.get("cursor");
      if(cursor&&!uuid.safeParse(cursor).success)return NextResponse.json({ok:false,error:"Página inválida."},{status:400});
      const parts=Object.fromEntries(new Intl.DateTimeFormat("sv-SE",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
      const day=parts.year+"-"+parts.month+"-"+parts.day,time=parts.hour+":"+parts.minute+":"+parts.second;
      // A keyset page of pending events only. Names resolved by existing FKs
      // and caller RLS, not by privileged clients or separate per-event queries.
      let q=db.from("calendario_avaliacoes").select("id,turma_id,turma_disciplina_id,tipo,data,inicio,fim,estado,updated_at,published_at,realizacao_confirmada_em,realizacao_revisao_motivo,turma:turmas!calendario_avaliacoes_turma_id_fkey!inner(nome,escola_id,session_id,ano_letivo_id,ano_letivo,status_validacao,status_fecho),td:turma_disciplinas!calendario_avaliacoes_turma_disciplina_id_fkey(escola_id,turma_id,matriz:curso_matriz!turma_disciplinas_curso_matriz_id_fkey(escola_id,disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(escola_id,nome)))")
        .eq("escola_id",escolaId).eq("ano_letivo_id",ano.id).eq("estado","publicado")
        .not("published_at","is",null).is("realizacao_confirmada_em",null)
        .eq("turma.escola_id",escolaId).eq("turma.session_id",ano.id).eq("turma.ano_letivo_id",ano.id)
        .eq("turma.ano_letivo",ano.ano).eq("turma.status_validacao","ativo").eq("turma.status_fecho","ABERTO")
        .or(`data.lt.${day},and(data.eq.${day},fim.lte.${time})`)
        .order("id").limit(50);
      if(cursor)q=q.gt("id",cursor);
      const r=await q;
      if(r.error)throw r.error;
      const rows=r.data??[];
      const items=rows.slice(0,50).map((row:any)=>{
        const {turma,td,...event}=row;
        if(turma?.escola_id!==escolaId||td?.escola_id!==escolaId||td.turma_id!==event.turma_id||
           td.matriz?.escola_id!==escolaId||td.matriz?.disciplina?.escola_id!==escolaId||!turma.nome||!td.matriz.disciplina.nome)
          return {...event,turma_nome:null,disciplina_nome:null};
        return {...event,turma_nome:turma.nome,disciplina_nome:td.matriz.disciplina.nome};
      });
      return NextResponse.json({ok:true,items,next_cursor:rows.length===50?items[49].id:null},{headers:{"Cache-Control":"no-store"}});
    }
    if(search.get("modo")==="imprimir"){
      const term=parseAssessmentPrintTerm(search),scope=search.get("escopo"),turma=search.get("turma"),classe=search.get("classe"),draft=search.get("conferencia");
      if(term===undefined||!["turma","classe","escola"].includes(scope??"")||(scope==="turma"?!uuid.safeParse(turma).success:turma!==null)||(scope==="classe"?!/^(0|[1-9][0-9]?)$/.test(classe??""):classe!==null)||(draft!==null&&draft!=="1"))return assessmentPrintError("Selecção inválida.");
      return await printAssessmentCalendar(db,{escolaId,yearId:ano.id,year:ano.ano+"/"+(ano.ano+1),term,turma:turma??undefined,classe:classe??undefined,conference:draft==="1"});
    }
    const [periods, classes, saved, offerings] = await Promise.all([
      catalogue(() => db.from("periodos_letivos").select("id,numero,data_inicio,data_fim,offering_id")
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).order("numero").order("id"), 150),
      catalogue(() => db.from("turmas").select("id,nome,curso_id,classe_num")
        .eq("escola_id", escolaId)
        .eq("ano_letivo_id", ano.id)
        .eq("session_id", ano.id)
        .eq("status_validacao", "ativo")
        .order("nome").order("id"), 500),
      catalogue(() => db.from("calendario_avaliacoes")
        .select("id,ano_letivo_id,periodo_letivo_id,turma_id,turma_disciplina_id,tipo,descricao,data,inicio,fim,estado,updated_at,updated_by,published_at,realizacao_confirmada_em,realizacao_revisao_motivo")
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).order("data").order("id"), 2000),
      catalogue(() => db.from("school_education_offerings").select("id,course_id")
        .eq("escola_id", escolaId).eq("status", "active").order("id"), 500),
    ]);
    if (periods.error || classes.error || saved.error || offerings.error) throw periods.error ?? classes.error ?? saved.error ?? offerings.error;
    if ((periods.data ?? []).length >= 150 || (classes.data ?? []).length >= 500 || (saved.data ?? []).length >= 2000 || (offerings.data ?? []).length >= 500) {
      return NextResponse.json({ ok: false, error: "O catálogo excede o limite seguro. Contacte a administração." }, { status: 409 });
    }
    // Preserva eventos antigos na base/auditoria, mas não os apresenta no planeamento atual.
    const turmaIds = (classes.data ?? []).map((v: any) => v.id);
    const idsAtivos = new Set<string>(turmaIds);
    const itemsAtivos = (saved.data ?? []).filter((item: any) => idsAtivos.has(item.turma_id));
    const td = turmaIds.length
      ? await catalogue(() => db.from("turma_disciplinas").select("id,turma_id,curso_matriz_id")
          .eq("escola_id", escolaId).in("turma_id", turmaIds).order("id"), 3000)
      : { data: [], error: null };
    if (td.error) throw td.error;
    if ((td.data ?? []).length >= 3000) {
      return NextResponse.json({ ok: false, error: "Muitas disciplinas para o mesmo pedido." }, { status: 409 });
    }
    const matrizIds = [...new Set((td.data ?? []).map((v: any) => v.curso_matriz_id).filter(Boolean))] as string[];
    const matrices = matrizIds.length
      ? await catalogue(() => db.from("curso_matriz").select("id,disciplina_id")
          .eq("escola_id", escolaId).in("id", matrizIds).order("id"), 3000)
      : { data: [], error: null };
    if (matrices.error) throw matrices.error;
    if ((matrices.data ?? []).length >= 3000) throw new Error("Catálogo de matrizes incompleto");
    const subjectIds = [...new Set((matrices.data ?? []).map((v: any) => v.disciplina_id).filter(Boolean))] as string[];
    const catalog = subjectIds.length
      ? await catalogue(() => db.from("disciplinas_catalogo").select("id,nome")
          .eq("escola_id", escolaId).in("id", subjectIds).order("id"), 3000)
      : { data: [], error: null };
    if (catalog.error) throw catalog.error;
    if ((catalog.data ?? []).length >= 3000) throw new Error("Catálogo de disciplinas incompleto");
    const idToSubject = new Map<string, string>((catalog.data ?? []).map((v: any): [string, string] => [v.id, v.nome]));
    const matrixToSubject = new Map<string, string>((matrices.data ?? []).map((v: any): [string, string] => [v.id, idToSubject.get(v.disciplina_id) ?? "Disciplina"]));
    const disciplinas = (td.data ?? []).map((v: any) => ({
      id: v.id, turma_id: v.turma_id,
      nome: matrixToSubject.get(v.curso_matriz_id) ?? "Disciplina não identificada",
    })).sort((a: any, b: any) => a.nome.localeCompare(b.nome, "pt"));

    const auditId = search.get("historico");
    let historico: any[] = [];
    if (auditId) {
      if (!uuid.safeParse(auditId).success) return NextResponse.json({ ok: false, error: "Identificador inválido" }, { status: 400 });
      // Do not query a mixed audit payload unless the event is visible in this scope.
      if (auth.pedagogical && !itemsAtivos.some((item: any) => item.id === auditId)) {
        return NextResponse.json({ ok: false, error: "Avaliação não disponível." }, { status: 404 });
      }
      const { data, error } = await db.from("calendario_avaliacoes_auditoria")
        .select("id,actor_id,acao,antes,depois,ocorrido_em")
        .eq("escola_id", escolaId).eq("avaliacao_id", auditId)
        .order("ocorrido_em", { ascending: false }).order("id").limit(50);
      if (error) throw error;
      const logs = data ?? [];
      const userIds = [...new Set(logs.map((h: { actor_id: string }) => h.actor_id).filter(Boolean))];
      const people = userIds.length
        ? await db.from("profiles").select("user_id,nome")
            .eq("escola_id", escolaId).in("user_id", userIds).order("user_id").limit(50)
        : { data: [], error: null };
      // Auditoria continua disponível mesmo quando a política de perfis restringe nomes.
      const byUser = new Map<string, string>((people.data ?? []).map((p: { user_id: string; nome: string }): [string, string] =>
        [p.user_id, p.nome]));
      historico = logs.map((h: { actor_id: string }) => ({ ...h, actor_nome: byUser.get(h.actor_id) ?? null }));
    }
    return NextResponse.json({ ok: true, ano, periodos: periods.data, turmas: classes.data,
      disciplinas, ofertas: offerings.data, items: itemsAtivos, historico }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[calendario-avaliacoes/GET]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível consultar o calendário." }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const auth = await authorize((await context.params).id, "manage");
    if (auth.error) return auth.error;
    const { db, escolaId, user } = auth;
    const parsed = payload.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Pedido inválido" }, { status: 400 });
    const input = parsed.data;
    const { data: ano, error: yearError } = await db.from("anos_letivos")
      .select("id").eq("escola_id", escolaId).eq("ativo", true).limit(1).maybeSingle();
    if (yearError) throw yearError;
    if (!ano) return NextResponse.json({ ok: false, error: "Não existe ano letivo ativo." }, { status: 409 });

    let result;
    if(input.action==="confirm-realization"||input.action==="revoke-realization"){
      const confirming=input.action==="confirm-realization";
      let q=db.from("calendario_avaliacoes").update({
        realizacao_confirmada_em:confirming?new Date().toISOString():null,
        realizacao_confirmada_por:null,
        realizacao_revisao_motivo:confirming?null:input.reason,
      }).eq("escola_id",escolaId).eq("ano_letivo_id",ano.id).eq("id",input.id)
        .eq("estado","publicado").eq("updated_at",input.expected);
      q=confirming?q.is("realizacao_confirmada_em",null):q.not("realizacao_confirmada_em","is",null);
      const r=await q.select("id,realizacao_confirmada_em,updated_at");
      if(r.error){
        const messages:Record<string,string>={
          ASSESSMENT_REALIZATION_NOT_DUE:"A avaliação ainda não terminou.",
          ASSESSMENT_REALIZATION_SCOPE_INVALID:"A turma ou o ano lectivo já não estão disponíveis.",
          ASSESSMENT_REALIZATION_FORBIDDEN:"Não tem autorização para confirmar a realização.",
          ASSESSMENT_REALIZATION_IMMUTABLE:"Reveja primeiro a confirmação de realização.",
        };
        return NextResponse.json({ok:false,error:messages[r.error.message]??"Não foi possível guardar a confirmação."},{status:r.error.code==="42501"?403:409});
      }
      if(r.data?.length!==1)return NextResponse.json({ok:false,error:"A avaliação foi alterada. Actualize a lista."},{status:409});
      return NextResponse.json({ok:true,count:1,item:r.data[0]},{headers:{"Cache-Control":"no-store"}});
    }
    if (input.action === "create") {
      const unique = new Set(input.items.map((i) => [i.turma_disciplina_id, i.periodo_letivo_id, i.tipo, i.data, i.inicio].join(":")));
      if (unique.size !== input.items.length) return NextResponse.json({ ok: false, error: "Existem avaliações duplicadas na seleção." }, { status: 400 });
      result = await db.from("calendario_avaliacoes").insert(input.items.map((item) => ({
        ...item, escola_id: escolaId, ano_letivo_id: ano.id, estado: "rascunho",
        created_by: user.id, updated_by: user.id,
      }))).select("id");
    } else if (input.action === "edit") {
      result = await db.from("calendario_avaliacoes")
        .update({ data: input.data, inicio: input.inicio, fim: input.fim, descricao: input.descricao,
          tipo: input.tipo, updated_by: user.id })
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).eq("id", input.id)
        .neq("estado", "cancelado").select("id");
    } else if (input.action === "cancel") {
      result = await db.from("calendario_avaliacoes")
        .update({ estado: "cancelado", updated_by: user.id })
        .eq("escola_id", escolaId).eq("ano_letivo_id", ano.id).eq("id", input.id)
        .neq("estado", "cancelado").select("id");
    } else {
      result = await db.rpc("publicar_calendario_avaliacoes", { p_ids: input.ids });
    }
    if (result.error) {
      const conflict = result.error.code === "23P01" || result.error.message?.includes("calendario_avaliacoes_turma_sem_sobreposicao");
      const duplicate = result.error.code === "23505";
      const inactiveClass = result.error.message?.includes("CALENDARIO_TURMA_INATIVA_OU_ANO_INCORRETO");
      const realizationLocked=result.error.message?.includes("ASSESSMENT_REALIZATION_IMMUTABLE");
      const message = realizationLocked?"Reveja primeiro a confirmação de realização desta avaliação.":conflict
        ? "Esta turma já tem uma avaliação que coincide com esse horário. Escolha outra hora ou data."
        : inactiveClass ? "A turma não está ativa no ano letivo atual. Atualize a página e escolha uma turma disponível."
        : duplicate ? "Já existe esta avaliação com os mesmos dados. Consulte a agenda antes de criar outra."
        : result.error.message;
      return NextResponse.json({ ok: false, error: message }, { status: 409 });
    }
    if (input.action !== "publish" && (!result.data || result.data.length === 0)) {
      return NextResponse.json({ ok: false, error: "Avaliação não encontrada ou sem alterações." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, count: input.action === "publish" ? result.data : result.data.length },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[calendario-avaliacoes/POST]", error);
    return NextResponse.json({ ok: false, error: "Não foi possível guardar a operação." }, { status: 500 });
  }
}
