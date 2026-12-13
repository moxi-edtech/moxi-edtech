import { readInstitutionalAuthority, canUseCurriculumWriter } from "@/lib/institutional-access/authority.server";
import { canUsePedagogicalCourseInstall } from "@/lib/institutional-access/course-install-release.server";
import { confirmPedagogicalCourseInstall, officialCoursePresetKey, officialCoursePreviewSchema, pedagogicalCourseInstallSchema } from "@/lib/academico/pedagogical-course-install";
import { authorizeCurriculumOperation } from "@/lib/escola/disciplinas";
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { supabaseServerTyped } from '@/lib/supabaseServer';
import { emitirEvento } from '@/lib/eventos/emitirEvento';
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser';
import { type CurriculumKey } from '@/lib/academico/curriculum-apply';
import { CURRICULUM_PRESETS_META } from '@/lib/academico/curriculum-presets';
import { buildInstallPresetSkippedAppliedPayload, ensureCurriculumCourseOffering } from '@/lib/academico/curriculo-operacao';
import type { Database } from '~types/supabase';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const bodySchema = z.object({
  presetKey: z.string().min(1),
  ano_letivo_id: z.string().uuid().optional(),
  customData: z
    .object({
      label: z.string().min(1),
      associatedPreset: z.string().min(1),
      classes: z.array(z.string()).optional(),
      subjects: z.array(z.string()).optional(),
    })
    .optional(),
  advancedConfig: z
    .object({
      classes: z.array(z.string()),
      subjects: z.array(z.string()),
      matrix: z.record(z.boolean()),
      turnos: z.object({ manha: z.boolean(), tarde: z.boolean(), noite: z.boolean() }),
      cargaByClass: z.record(z.number()).optional(),
      subjectOptionsByPresetId: z.record(z.object({
        classification: z.enum(['core', 'complementar', 'optativa']),
        group: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).nullable().optional(),
      }).strict()).optional(),
    })
    .optional(),
  options: z
    .object({
      autoPublish: z.boolean().default(false),
      generateTurmas: z.boolean().default(true),
    })
    .optional()
    .default({ autoPublish: false, generateTurmas: true }),
});

function isMissingOrchestratorFunction(err: { message?: string | null; code?: string | null } | null): boolean {
  if (!err) return false;
  const code = String(err.code ?? '');
  const message = String(err.message ?? '').toLowerCase();
  return (
    code === '42883' ||
    message.includes('curriculo_install_orchestrated') ||
    (message.includes('curriculo_publish') && message.includes('is not unique'))
  );
}

const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:{"Cache-Control":"no-store"}});
type InstallClient=Awaited<ReturnType<typeof supabaseServerTyped<Database>>>;

async function executePedagogicalInstall(db:InstallClient,school:string,body:unknown){
  const parsed=pedagogicalCourseInstallSchema.safeParse(body);
  if(!parsed.success)return reply({ok:false,error:"Seleccione o modelo, ano lectivo e classes válidas."},400);
  const input=parsed.data;
  const {data,error}=await db.rpc("klasse_pedagogical_course_install_v1" as never,{
    p_school:school,p_preset:input.presetKey,p_year:input.ano_letivo_id,p_classes:input.classes,
  } as never);
  if(error){
    if(error.code==="42501")return reply({ok:false,error:"Sem permissão para instalar a oferta formativa."},403);
    if(error.code==="PT409"||error.code==="23505"||error.code==="40001")return reply({ok:false,error:"Curso já existente ou configuração alterada. Actualize a listagem."},409);
    if(error.code==="22023"||error.code==="23514")return reply({ok:false,error:"Modelo ou classes incompatíveis com a instalação."},400);
    if(error.code==="P0001"&&/^OFFICIAL_CALENDAR_PROFILE_NOT_UNIQUE|^CURRICULUM_CALENDAR_MAPPING_REQUIRED|^ACADEMIC_YEAR_NOT_CONFIGURED/.test(error.message??""))
      return reply({ok:false,error:"O calendário MED do ano lectivo não está disponível ou é ambíguo. Nenhum curso foi instalado."},409);
    return reply({ok:false,error:"Não foi possível confirmar a instalação."},503);
  }
  const confirmed=confirmPedagogicalCourseInstall(data,input);
  if(!confirmed)return reply({ok:false,error:"Instalação não confirmada. Actualize a lista de cursos."},503);
  // Offering is committed inside the same RPC: never call the legacy associator here.
  return reply(confirmed);
}

// Preview exact active grade labels and school overrides from the same catalogue
// used by the SQL installer. No fallback to compiled presets or service role.
export async function GET(req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const {id}=await params;
    const db=await supabaseServerTyped<Database>();
    const {data:auth,error:authError}=await db.auth.getUser();
    if(authError||!auth?.user)return reply({ok:false,error:"Sessão expirada."},401);
    const school=await resolveEscolaIdForUser(db as any,auth.user.id,id);
    if(!school||school!==id)return reply({ok:false,error:"Sem permissão."},403);
    const authority=await readInstitutionalAuthority(db as any,school,auth.user.id);
    if(!canUsePedagogicalCourseInstall(authority)||!await canUseCurriculumWriter(db as any,school))
      return reply({ok:false,error:"Instalação indisponível."},403);
    const query=new URL(req.url).searchParams;
    const presetKey=officialCoursePresetKey.safeParse(query.get("presetKey"));
    const year=z.string().uuid().safeParse(query.get("ano_letivo_id"));
    if(!presetKey.success||!year.success)return reply({ok:false,error:"Modelo ou ano lectivo inválido."},400);
    const catalogue=db as any;
    const [years,preset,subjects]=await Promise.all([
      catalogue.from("anos_letivos").select("id,ano").eq("escola_id",school).eq("ativo",true).is("arquivado_em",null).limit(2),
      catalogue.from("curriculum_presets").select("id,name,course_code").eq("id",presetKey.data).maybeSingle(),
      catalogue.from("curriculum_preset_subjects").select("id,name,grade_level,weekly_hours",{count:"exact"}).eq("preset_id",presetKey.data).eq("is_active",true).order("id").limit(501),
    ]);
    if(years.error||preset.error||subjects.error)return reply({ok:false,error:"Não foi possível consultar o catálogo."},503);
    if(years.data?.length!==1||years.data[0].id!==year.data||years.data[0].ano<2026)return reply({ok:false,error:"Actualize o ano lectivo activo."},409);
    if(!preset.data?.course_code||!preset.data?.name)return reply({ok:false,error:"Modelo oficial indisponível."},404);
    if(!Array.isArray(subjects.data)||subjects.count!==subjects.data.length||subjects.data.length>500)
      return reply({ok:false,error:"Catálogo incompleto. Instalação indisponível."},503);
    type Subject={id:string;name:string;grade_level:string;weekly_hours:number};
    type Override={preset_subject_id:string;custom_name:string|null;custom_weekly_hours:number|null;is_active:boolean|null};
    const rows=subjects.data as Subject[];
    const overrides=new Map<string,Override>();
    // Bound each IN query to avoid long REST URLs.
    for(let offset=0;offset<rows.length;offset+=50){
      const ids=rows.slice(offset,offset+50).map(r=>r.id);
      const result=await catalogue.from("school_subjects").select("preset_subject_id,custom_name,custom_weekly_hours,is_active",{count:"exact"}).eq("escola_id",school).in("preset_subject_id",ids);
      if(result.error||!Array.isArray(result.data)||result.count!==result.data.length)return reply({ok:false,error:"Não foi possível consultar o currículo escolar."},503);
      for(const row of result.data as Override[]){
        if(!ids.includes(row.preset_subject_id)||overrides.has(row.preset_subject_id))return reply({ok:false,error:"Catálogo escolar inconsistente."},409);
        overrides.set(row.preset_subject_id,row);
      }
    }
    const active=rows.flatMap(row=>{
      const override=overrides.get(row.id);
      if(override?.is_active===false)return [];
      return [{id:row.id,name:(override?.custom_name||row.name||"").trim(),grade:row.grade_level.trim(),hours:override?.custom_weekly_hours??row.weekly_hours??0}];
    });
    const classes=[...new Set(active.map(r=>r.grade))].sort((a,b)=>a.localeCompare(b,"pt",{numeric:true}));
    const preview=officialCoursePreviewSchema.safeParse({presetKey:presetKey.data,label:preset.data.name,yearId:year.data,classes,subjects:active});
    if(!preview.success)return reply({ok:false,error:"O modelo não tem classes e disciplinas activas válidas."},409);
    return reply({ok:true,data:preview.data});
  }catch{return reply({ok:false,error:"Não foi possível consultar o catálogo."},503);}
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: requestedEscolaId } = await params;
    const supabase = await supabaseServerTyped<Database>();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 });
    }

    const resolvedEscolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId);
    if (!resolvedEscolaId) {
      return NextResponse.json({ ok: false, error: 'Acesso negado a esta escola.' }, { status: 403 });
    }

    const authority=await readInstitutionalAuthority(supabase as any,resolvedEscolaId,user.id);
    if(authority?.membershipRole==="diretor_pedagogico"){
      if(resolvedEscolaId!==requestedEscolaId||!canUsePedagogicalCourseInstall(authority)||!await canUseCurriculumWriter(supabase as any,resolvedEscolaId))
        return reply({ok:false,error:"Instalação indisponível."},403);
      return executePedagogicalInstall(supabase,resolvedEscolaId,await req.json().catch(()=>null));
    }

    const authz = await authorizeCurriculumOperation(supabase as any, resolvedEscolaId, user.id, "install");
    if (!authz.allowed) return NextResponse.json({ ok: false, error: "Sem permissão para esta operação curricular." }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    // An explicit restricted intent must never be coerced into the legacy shape.
    if(body?.mode==="pedagogical_draft")return reply({ok:false,error:"Sem permissão."},403);
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
    }

    const { presetKey, ano_letivo_id, customData, advancedConfig, options } = parsed.data;
    const effectiveAnoLetivoId = ano_letivo_id ?? null;
    const { data: anoLetivo, error: anoError } = await (effectiveAnoLetivoId
      ? supabase
          .from('anos_letivos')
          .select('id, ano, ativo')
          .eq('escola_id', resolvedEscolaId)
          .eq('id', effectiveAnoLetivoId)
          .maybeSingle()
      : supabase
          .from('anos_letivos')
          .select('id, ano, ativo')
          .eq('escola_id', resolvedEscolaId)
          .order('ativo', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle());

    if (anoError || !anoLetivo?.id) {
      return NextResponse.json({ ok: false, error: 'Ano letivo não encontrado.', message: 'Ano letivo não encontrado.' }, { status: 400 });
    }

    const { data: presetCatalog } = await (supabase as any)
      .from('curriculum_presets')
      .select('course_code')
      .eq('id', presetKey)
      .maybeSingle();

    const presetMeta = CURRICULUM_PRESETS_META[presetKey as CurriculumKey];
    const courseCode = presetCatalog?.course_code ?? presetMeta?.course_code;
    if (!courseCode) {
      return NextResponse.json({ ok: false, error: 'Preset inválido.', message: 'Preset inválido.' }, { status: 400 });
    }

    // The installer holds its transaction-scoped lock inside the RPC.
    // A separate REST request cannot retain that lock.
    const orchestratorIdempotencyKey = req.headers.get('Idempotency-Key') ?? randomUUID();
    const { data: orchestratedDataRaw, error: orchestratedError } = await (supabase as any).rpc(
      'curriculo_install_orchestrated',
      {
        p_escola_id: resolvedEscolaId,
        p_preset_key: presetKey,
        p_ano_letivo_id: anoLetivo.id,
        p_auto_publish: options.autoPublish,
        p_generate_turmas: options.generateTurmas,
        p_custom_data: customData ?? null,
        p_advanced_config: advancedConfig ?? null,
        p_idempotency_key: orchestratorIdempotencyKey,
      },
    );

    if (orchestratedError && !isMissingOrchestratorFunction(orchestratedError)) {
      const message = orchestratedError.message || 'Falha na operação transacional.';
      return NextResponse.json({
        ok: false,
        error: message,
        message,
        step: 'orchestrator',
      }, { status: 409 });
    }

    if (!orchestratedError) {
      const orchestrated = Array.isArray(orchestratedDataRaw) ? orchestratedDataRaw[0] : orchestratedDataRaw;
      if (orchestrated?.ok === false && orchestrated?.step === 'already_configured') {
        return NextResponse.json({ ...orchestrated, recommended_action: { type: 'review_publish_flow', label: 'Abrir currículo escolar', path: `/escola/${resolvedEscolaId}/admin/configuracoes/turmas` } }, { status: 409 });
      }
      if (orchestrated?.ok === false && orchestrated?.step === 'already_published') {
        const cursoId = orchestrated?.applied?.curso_id;
        if (cursoId) {
          const offering = await ensureCurriculumCourseOffering(
            supabase,
            resolvedEscolaId,
            cursoId,
            presetKey,
          );
          if (offering.error || !offering.offeringId) {
            return NextResponse.json({
              ...orchestrated,
              ok: false,
              code: 'COURSE_OFFERING_NOT_CONFIRMED',
              error: 'Curso existente, mas a associação ao calendário não foi confirmada.',
              step: 'calendar_setup',
              offering_pending: true,
            }, { status: 409 });
          }
        }

        const appliedPayload = buildInstallPresetSkippedAppliedPayload(resolvedEscolaId);
        emitirEvento(supabase, {
          escola_id: resolvedEscolaId,
          tipo: 'curriculo.install_preset_skipped',
          payload: {
            preset_key: presetKey,
            curso_id: orchestrated?.applied?.curso_id ?? null,
            ano_letivo_id: anoLetivo.id,
            reason: (appliedPayload as any).reason,
            reason_code: (appliedPayload as any).reason_code,
          },
          actor_id: user.id,
          actor_role: 'admin',
          entidade_tipo: 'curriculo',
          entidade_id: null,
        }).catch(() => null);

        return NextResponse.json({
          ...orchestrated,
          applied: appliedPayload,
        }, { status: 409 });
      }

      if (orchestrated?.ok !== true) {
        return NextResponse.json({ ...orchestrated, ok: false, error: orchestrated?.error ?? orchestrated?.message ?? 'Instalação não confirmada.' }, { status: 409 });
      }
      const cursoId = orchestrated?.applied?.curso_id;
      if (!cursoId) {
        return NextResponse.json({
          ...orchestrated,
          ok: false,
          partial_failed: true,
          installation_committed: true,
          offering_pending: true,
          code: 'COURSE_OFFERING_NOT_CONFIRMED',
          error: 'Instalação concluída sem curso resolvido para associar a oferta educativa. Consulte o currículo antes de repetir.',
          step: 'calendar_setup',
        }, { status: 409 });
      }

      const offering = await ensureCurriculumCourseOffering(
        supabase,
        resolvedEscolaId,
        cursoId,
        presetKey,
      );
      if (offering.error || !offering.offeringId) {
        return NextResponse.json({
          ...orchestrated,
          ok: false,
          partial_failed: true,
          installation_committed: true,
          offering_pending: true,
          code: 'COURSE_OFFERING_NOT_CONFIRMED',
          error: 'Curso instalado, mas a associação ao calendário não foi confirmada. Consulte o currículo antes de repetir.',
          step: 'calendar_setup',
        }, { status: 409 });
      }

      return NextResponse.json({
        ...orchestrated,
        offering_id: offering.offeringId,
      });
    }

    if (orchestratedError && isMissingOrchestratorFunction(orchestratedError)) {
      console.error('[curriculo.install-preset] RPC curriculo_install_orchestrated indisponível; instalação bloqueada para preservar o fluxo único.');
      return NextResponse.json({
        ok: false,
        code: 'CURRICULUM_ORCHESTRATOR_UNAVAILABLE',
        step: 'orchestrator',
        error: 'A instalação do currículo está temporariamente indisponível. A escola precisa aplicar as migrations académicas antes de tentar novamente.',
        message: 'A instalação do currículo está temporariamente indisponível. Tente novamente após a atualização do sistema.',
      }, { status: 503 });
    }

    return NextResponse.json({ ok: false, code: 'CURRICULUM_ORCHESTRATOR_UNAVAILABLE', error: 'Resultado da instalação não confirmado.' }, { status: 503 });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
