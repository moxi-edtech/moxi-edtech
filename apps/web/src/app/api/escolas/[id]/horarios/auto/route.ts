import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizeTimetableManage } from "@/lib/escola/disciplinas";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const BodySchema = z.object({
  turma_id: z.string().uuid(),
  turno: z.string().optional(),
  strategy: z.enum(["v1"]).default("v1"),
  overwrite_unlocked: z.boolean().default(true),
  dry_run: z.boolean().default(true),
  current_items: z.array(z.object({slot_id:z.string().uuid(),disciplina_id:z.string().uuid(),professor_id:z.string().uuid().nullable().optional(),sala_id:z.string().uuid().nullable().optional()})).max(500).optional(),
});

import {generateTimetable,buildDisponibilidadeMap,mapTurnoId,isPracticalDiscipline,isScienceDiscipline,type Slot,type DisciplinaNeed,type DisponibilidadeRow} from "@/lib/horarios/auto-schedule";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const { id: escolaId } = await ctx.params;
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId);
    if (!escolaIdResolved) {
      return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });
    }

    const authz = await authorizeTimetableManage(supabase as any, escolaIdResolved, user.id);
    if (!authz.allowed && (escolaIdResolved!==escolaId || !await hasPedagogicalCapability(supabase, escolaIdResolved, "schedules.manage", user.id))) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
    }

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues?.[0]?.message || "Dados inválidos" },
        { status: 400 }
      );
    }

    const body = parsed.data;

    const {data: turmaRow,error: turmaError} = await supabase.from("turmas")
      .select("turno,ano_letivo_id,sala").eq("escola_id",escolaIdResolved).eq("id",body.turma_id).maybeSingle();
    const turnoId = mapTurnoId(turmaRow?.turno ?? null);
    if (turmaError || !turmaRow?.ano_letivo_id || !turnoId || (body.turno && body.turno !== turnoId))
      return NextResponse.json({ok:false,error:"Turma ou turno inválido."},{status:409});
    const {data: year,error: yearError} = await supabase.from("anos_letivos").select("id")
      .eq("id",turmaRow.ano_letivo_id).eq("escola_id",escolaIdResolved).eq("ativo",true).maybeSingle();
    if (yearError || !year) return NextResponse.json({ok:false,error:"Ano lectivo não activo."},{status:409});

    // A delegated generation must use the same class/year/polo authority as the
    // protected editor, even when no teachers have been assigned yet.
    if(!authz.allowed){
      const {data: scopedSnapshot,error:scopeError}=await supabase.rpc("pedagogical_timetable_editor_v1",{
        p_escola_id:escolaIdResolved,p_turma_id:body.turma_id,p_ano_letivo_id:turmaRow.ano_letivo_id,
      });
      if(scopeError||!scopedSnapshot)return NextResponse.json({ok:false,error:scopeError?.code==="42501"?"Sem permissão para esta turma.":"Não foi possível confirmar o contexto do horário."},{status:scopeError?.code==="42501"?403:scopeError?.code==="PT409"?409:503});
    }
    let roomId:string|null=null;
    if(turmaRow.sala){
      const {data:rooms,error:roomError}=await supabase.from("salas").select("id").eq("escola_id",escolaIdResolved).eq("nome",turmaRow.sala).limit(2);
      if(roomError)return NextResponse.json({ok:false,error:"Não foi possível confirmar a sala da turma."},{status:503});
      if(rooms?.length!==1)return NextResponse.json({ok:false,code:"ROOM_UNRESOLVED",error:"A sala da turma precisa de ser identificada nas configurações."},{status:409});
      roomId=rooms[0].id;
    }
    const slotsQuery = supabase
      .from("horario_slots")
      .select("id, turno_id, ordem, inicio, fim, dia_semana, is_intervalo",{count:"exact"})
      .eq("escola_id", escolaIdResolved).is("retired_at",null)
      .order("dia_semana", { ascending: true })
      .order("ordem", { ascending: true });



    const { data: slotsRows, count: slotCount, error: slotsError } = await slotsQuery;
    if (slotsError||slotCount!==(slotsRows??[]).length) return NextResponse.json({ok:false,error:"Não foi possível confirmar todos os tempos."},{status:503});

    const allSlots: Slot[] = (slotsRows || []).map((slot: any) => ({
      id: slot.id,
      day: slot.dia_semana,
      ordem: slot.ordem,
      start: slot.inicio,
      end: slot.fim,
      turno: slot.turno_id,
      is_intervalo: Boolean(slot.is_intervalo),
    }));

    const slots=allSlots.filter(s=>s.turno===turnoId);
    if (!slots.some(slot=>!slot.is_intervalo)) {
      return NextResponse.json({ok:false,code:"SLOTS_MISSING",error:"Configure os tempos lectivos do turno antes de gerar o horário."},{status:409});
    }


    const {data: yearTurmas,count: turmaCount,error: yearTurmasError} = await supabase.from("turmas")
      .select("id",{count:"exact"}).eq("escola_id",escolaIdResolved).eq("ano_letivo_id",turmaRow.ano_letivo_id).order("id").limit(1000);
    if (yearTurmasError || turmaCount !== (yearTurmas||[]).length)
      return NextResponse.json({ok:false,error:"Não foi possível verificar todas as turmas do ano."},{status:503});
    const quadroRows: Array<{slot_id:string;turma_id:string;disciplina_id:string;professor_id?:string|null;sala_id?:string|null}> = [];
    const turmaIds = (yearTurmas||[]).map((t:{id:string})=>t.id);
    for(let i=0;i<turmaIds.length;i+=50){
      const {data:versions,count:vc,error:ve}=await supabase.from("horario_versoes").select("id",{count:"exact"})
        .eq("escola_id",escolaIdResolved).eq("status","publicada").in("turma_id",turmaIds.slice(i,i+50)).limit(1000);
      if(ve||vc!==(versions||[]).length) return NextResponse.json({ok:false,error:"Não foi possível verificar todas as versões."},{status:503});
      const ids=(versions||[]).map((v:{id:string})=>v.id);
      if(!ids.length)continue;
      for(let j=0;j<ids.length;j+=50){
        const {data:rows,count:rc,error:re}=await supabase.from("quadro_horarios").select("slot_id,turma_id,disciplina_id,professor_id,sala_id",{count:"exact"})
          .eq("escola_id",escolaIdResolved).in("versao_id",ids.slice(j,j+50)).limit(1000);
        if(re||rc!==(rows||[]).length)return NextResponse.json({ok:false,error:"Não foi possível verificar todas as aulas publicadas."},{status:503});
        quadroRows.push(...(rows||[]));
      }
    }
    // Historic reservations stay at their original physical times. The pool of
    // candidate slots above is current only; the solver lookup includes both.
    const currentIds=new Set(allSlots.map(s=>s.id));
    const historicIds=[...new Set(quadroRows.map(r=>r.slot_id))].filter(id=>!currentIds.has(id));
    for(let i=0;i<historicIds.length;i+=100){
      const ids=historicIds.slice(i,i+100);
      const {data:rows,error:err}=await supabase.from("horario_slots").select("id,turno_id,ordem,inicio,fim,dia_semana,is_intervalo").eq("escola_id",escolaIdResolved).in("id",ids);
      if(err||rows?.length!==ids.length)return NextResponse.json({ok:false,error:"Não foi possível confirmar as reservas históricas."},{status:503});
      allSlots.push(...rows.map((s:any)=>({id:s.id,day:s.dia_semana,ordem:s.ordem,start:s.inicio,end:s.fim,turno:s.turno_id,is_intervalo:Boolean(s.is_intervalo)})));
    }

    if(body.current_items!==undefined){
      const ids=new Set<string>();
      for(const item of body.current_items){
        if(ids.has(item.slot_id)||!slots.some(s=>s.id===item.slot_id&&!s.is_intervalo))return NextResponse.json({ok:false,error:"Tempos inválidos na edição actual."},{status:409});
        ids.add(item.slot_id);
      }
      for(let i=quadroRows.length-1;i>=0;i--)if(quadroRows[i].turma_id===body.turma_id)quadroRows.splice(i,1);
      quadroRows.push(...body.current_items.map(item=>({...item,turma_id:body.turma_id})));
    }

    const { data: disciplinasRows, count: discCount, error: discError } = await supabase
      .from("turma_disciplinas")
      .select(
        "id, turma_id, curso_matriz_id, professor_id, carga_horaria_semanal, entra_no_horario, curso_matriz:curso_matriz_id(disciplina_id, carga_horaria_semanal, entra_no_horario, disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome))",{count:"exact"}
      )
      .eq("escola_id", escolaIdResolved)
      .eq("turma_id", body.turma_id);

    if (discError||discCount!==(disciplinasRows??[]).length) return NextResponse.json({ok:false,error:"Não foi possível confirmar todas as disciplinas."},{status:503});

    const subjects=(disciplinasRows??[]).map(row=>{const matrix=Array.isArray(row.curso_matriz)?row.curso_matriz[0]:row.curso_matriz;return {...row,curso_matriz:matrix?{...matrix,disciplina:Array.isArray(matrix.disciplina)?matrix.disciplina[0]:matrix.disciplina}:null};});
    const disciplinaCatalogIds = Array.from(
      new Set(
        subjects
          .map(row => row.curso_matriz?.disciplina_id ?? row.curso_matriz_id)
          .filter(Boolean)
      )
    ) as string[];
    const { data: tdpRows, count: tdpCount, error: tdpError } = disciplinaCatalogIds.length
      ? await supabase
          .from("turma_disciplinas_professores")
          .select("disciplina_id, professor_id",{count:"exact"})
          .eq("escola_id", escolaIdResolved)
          .eq("turma_id", body.turma_id)
          .in("disciplina_id", disciplinaCatalogIds)
      : { data: [] as Array<{ disciplina_id: string | null; professor_id: string | null }>, error: null,count:0 };
    if(tdpError||tdpCount!==(tdpRows??[]).length)return NextResponse.json({ok:false,error:"Não foi possível verificar as atribuições docentes."},{status:503});

    const professorByDisciplina = new Map<string, string | null>();
    const legacyBySubject=new Map<string,Set<string>>();
    for (const row of tdpRows || []) {
      if (!row?.disciplina_id||!row.professor_id) continue;
      const owners=legacyBySubject.get(row.disciplina_id)??new Set<string>();
      owners.add(row.professor_id);legacyBySubject.set(row.disciplina_id,owners);
    }
    const seenSubjects=new Set<string>();
    const divergentSubjects=new Set<string>();
    for(const row of subjects){
      const id=row.curso_matriz?.disciplina_id;
      if(!id||seenSubjects.has(id))return NextResponse.json({ok:false,code:"SUBJECTS_DIVERGENT",error:"Disciplinas da turma por reconciliar."},{status:409});
      seenSubjects.add(id);
      const legacy=legacyBySubject.get(id);
      if((row.professor_id||legacy?.size)&&(!row.professor_id||legacy?.size!==1||!legacy.has(row.professor_id))){
        divergentSubjects.add(id);professorByDisciplina.set(id,null);continue;
      }
      professorByDisciplina.set(id,row.professor_id??null);
    }

    const professorIds = Array.from(
      new Set(Array.from(professorByDisciplina.values()).filter(Boolean))
    ) as string[];
    const professorProfileMap = new Map<string, string>();
    const professorTurnosMap = new Map<string, string[]>();
    let professorDisponibilidadeMap = buildDisponibilidadeMap([]);

    if (professorIds.length > 0 && !authz.allowed) {
      // Scope the same teacher list to the verified class/year in SQL.
      // Do not fall back to private teachers/profiles rows on a missing RPC.
      const {data: turns,error: turnsError}=await supabase.rpc("klasse_pedagogical_teacher_turns_v1",{
        p_school:escolaIdResolved,p_turma:body.turma_id,p_professors:professorIds
      });
      if(turnsError||!Array.isArray(turns)||turns.length!==professorIds.length
        ||new Set(turns.map((row:any)=>row.professor_id)).size!==professorIds.length
        ||turns.some((row:any)=>!professorIds.includes(row.professor_id)||typeof row.profile_id!=="string"||!Array.isArray(row.turnos_disponiveis)||row.turnos_disponiveis.some((t:unknown)=>typeof t!=="string")))
        return NextResponse.json({ok:false,error:"Não foi possível verificar todos os turnos docentes."},{status:503});
      for(const row of turns){
        professorProfileMap.set(row.professor_id,row.profile_id);
        professorTurnosMap.set(row.profile_id,row.turnos_disponiveis);
      }
    } else if (professorIds.length > 0) {
      const { data: professoresRows,error:professoresError } = await supabase
        .from("professores")
        .select("id, profile_id")
        .eq("escola_id", escolaIdResolved)
        .in("id", professorIds);

      if(professoresError)return NextResponse.json({ok:false,error:"Não foi possível confirmar os docentes."},{status:503});
      for (const row of professoresRows || []) {
        if (row?.id && row?.profile_id) professorProfileMap.set(row.id, row.profile_id);
      }

      const profileIds = Array.from(new Set(Array.from(professorProfileMap.values())));
      if (profileIds.length > 0) {
        const { data: teacherRows,error:teacherError } = await supabase
          .from("teachers")
          .select("profile_id, turnos_disponiveis")
          .eq("escola_id", escolaIdResolved)
          .in("profile_id", profileIds);

        if(teacherError)return NextResponse.json({ok:false,error:"Não foi possível confirmar os turnos docentes."},{status:503});
        for (const row of teacherRows || []) {
          if (!row?.profile_id) continue;
          const turnos = Array.isArray(row.turnos_disponiveis) ? row.turnos_disponiveis : [];
          professorTurnosMap.set(row.profile_id, turnos as string[]);
        }
      }
    }

    if (professorIds.length > 0) {
      const { data: disponibilidadeRows, count: availabilityCount, error: availabilityError } = await supabase
        .from("professor_disponibilidade")
        .select("professor_id, dia_semana, periodo_inicio, periodo_fim, tipo",{count:"exact"})
        .eq("escola_id", escolaIdResolved)
        .in("professor_id", professorIds);

      if(availabilityError||availabilityCount!==(disponibilidadeRows??[]).length)return NextResponse.json({ok:false,error:"Não foi possível verificar toda a disponibilidade docente."},{status:503});
      if (disponibilidadeRows && disponibilidadeRows.length > 0) {
        professorDisponibilidadeMap = buildDisponibilidadeMap(disponibilidadeRows as DisponibilidadeRow[]);
      }
    }

    const professorIdsValidos = new Set(Array.from(professorProfileMap.keys()));

    const disciplinaNeeds: DisciplinaNeed[] = subjects
      .map((row: any) => {
        const disciplinaId = row.curso_matriz?.disciplina_id ?? row.curso_matriz_id;
        const nome = row.curso_matriz?.disciplina?.nome ?? "Disciplina";
        const carga = row.carga_horaria_semanal ?? row.curso_matriz?.carga_horaria_semanal ?? 0;
        const entra = row.entra_no_horario ?? row.curso_matriz?.entra_no_horario ?? true;
        const requiresDouble = carga >= 3;
        const practical = isPracticalDiscipline(nome);
        let professorId = professorByDisciplina.get(disciplinaId) ?? null;
        if (professorId && (!professorIdsValidos.has(professorId)||!professorTurnosMap.has(professorProfileMap.get(professorId)??""))) {
          professorId = null;
        }
        // The school has confirmed this teacher. Declared shift preference
        // is not an authorization or scheduling constraint. Actual time
        // unavailability and overlapping lessons are still enforced.
        return {
          disciplina_id: disciplinaId,
          nome,
          entra_no_horario: entra,
          carga_semanal: carga,
          professor_id: professorId,
          sala_id: roomId,
          requires_double: requiresDouble,
          is_practical: practical,
          is_science: isScienceDiscipline(nome),
          constraints: {
            max_por_dia: requiresDouble || practical ? 2 : 1,
            evitar_ultimo_tempo: false,
            evitar_primeiro_tempo: false,
            dias_bloqueados: [],
          },
        };
      })
      .filter((disc) => disc.entra_no_horario !== false);

    if(body.current_items?.some(item=>!disciplinaNeeds.some(d=>d.disciplina_id===item.disciplina_id)))return NextResponse.json({ok:false,error:"Disciplina inválida na edição actual."},{status:409});
    const result=generateTimetable({turmaId:body.turma_id,slots,allSlots,disciplinaNeeds,quadroRows,overwriteUnlocked:body.overwrite_unlocked,professorDisponibilidadeMap,allowUnassigned:true});
    return NextResponse.json({...result,unmet:result.unmet.map(row=>divergentSubjects.has(row.disciplina_id)&&row.reason==="SEM_PROF"?{...row,reason:"ATRIBUICAO_DIVERGENTE"}:row)});
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
