import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";
import { choosePrice,indexPriceScopes } from "@/lib/financeiro/price-scope";
// apps/web/src/app/api/secretaria/admissoes/vagas/route.ts
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { z } from 'zod'
import { parseCohortChoices, validEffectiveCohort, type CohortGroup, type CohortChoices } from '@/lib/admission/curricular-cohort';

import { requireRoleInSchool } from '@/lib/authz';
import { applyKf2ListInvariants } from '@/lib/kf2';
import { resolvePublicAdmissionCycle } from '@/lib/admissoes/reserva';

export const dynamic = 'force-dynamic';

const searchParamsSchema = z.object({
  escolaId: z.string().uuid(),
  cursoId: z.string().uuid().optional(),
  classeId: z.string().uuid().optional(),
  ano: z.coerce.number().optional(),
  curricular: z.literal('1').optional(),
})

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const validation = searchParamsSchema.safeParse(Object.fromEntries(searchParams))

  if (!validation.success) {
    return NextResponse.json({ error: validation.error.format() }, { status: 400 })
  }

  const { escolaId, cursoId, classeId, ano, curricular } = validation.data
  const supabase = await createClient()

  const { error: authError } = await requireRoleInSchool({ 
    supabase, 
    escolaId, 
    roles: ['secretaria', 'secretaria_financeiro', 'admin_financeiro', 'admin', 'admin_escola', 'staff_admin'] 
  });
  if (authError) return authError;

  try {
    const [{ data: activeAno }, { data: escola }] = await Promise.all([
      supabase
        .from('anos_letivos')
        .select('ano')
        .eq('escola_id', escolaId)
        .eq('ativo', true)
        .maybeSingle(),
      supabase
        .from('escolas')
        .select('config_portal_admissao')
        .eq('id', escolaId)
        .maybeSingle(),
    ]);

    const activeAnoNumber = Number(activeAno?.ano);
    const configuredAno = resolvePublicAdmissionCycle(
      escola?.config_portal_admissao,
      Number.isInteger(activeAnoNumber) && activeAnoNumber > 0 ? activeAnoNumber : null,
    ).year;
    // Sem ano explícito, respeitar o ano configurado para admissões; o ano ativo
    // fica apenas como fallback para escolas em modo automático.
    const effectiveAno = ano ?? configuredAno;

    let query = supabase
      .from('vw_turmas_para_matricula')
      .select('id, turma_nome, turma_codigo, turno, capacidade_maxima, ocupacao_atual, curso_id, classe_id, curso_nome, classe_nome, ano_letivo')
      .eq('escola_id', escolaId)

    if (cursoId) query = query.eq('curso_id', cursoId)
    if (classeId) query = query.eq('classe_id', classeId)
    if (effectiveAno) query = query.eq('ano_letivo', effectiveAno)

    query = applyKf2ListInvariants(query, {
      defaultLimit: 50,
      order: [{ column: 'turma_nome', ascending: true }, { column: 'id', ascending: true }],
    })

    const { data: turmas, error } = await query

    if (error) {
      throw error
    }

    const turmaRows = turmas || [];
    // Opt-in read projection for the existing wizard. Other consumers retain
    // their established response during the coordinated schema cutover.
    let grupos: CohortGroup[] = [];
    const opcoesPorTurma = new Map<string, CohortChoices>();
    if (curricular && cursoId && classeId) {
      if (!effectiveAno) return NextResponse.json({ error: 'Ano letivo indisponível.' }, { status: 409 });
      const db = supabase as any;
      const groupMatrixById = new Map<string, { grupo_opcao_turma: string; disciplina_id: string }>();
      const { data: year, error: yearError } = await db.from('anos_letivos')
        .select('id').eq('escola_id', escolaId).eq('ano', effectiveAno).single();
      if (yearError || !year?.id) throw yearError ?? new Error('Ano letivo indisponível');
      const { data: curricula, error: curriculaError } = await db.from('curso_curriculos')
        .select('id').eq('escola_id', escolaId).eq('curso_id', cursoId)
        .eq('ano_letivo_id', year.id).eq('status', 'published')
        .or('classe_id.eq.' + classeId + ',classe_id.is.null');
      if (curriculaError) throw curriculaError;
      const curriculumIds = (curricula ?? []).map((row: { id: string }) => row.id);
      if (!curriculumIds.length && turmaRows.length) throw new Error('Currículo publicado indisponível');
      if (curriculumIds.length) {
        const { data: matrix, error: matrixError } = await db.from('curso_matriz')
          .select('id,grupo_opcao_turma,disciplina_id').eq('escola_id', escolaId)
          .eq('curso_id', cursoId).eq('classe_id', classeId).eq('ativo', true)
          .in('curso_curriculo_id', curriculumIds).not('grupo_opcao_turma', 'is', null)
          .order('grupo_opcao_turma').order('disciplina_id').limit(257);
        if (matrixError) throw matrixError;
        if ((matrix ?? []).length > 256) throw new Error('Opções curriculares excedem o limite');
        const rows = (matrix ?? []) as { id: string; grupo_opcao_turma: string; disciplina_id: string }[];
        for (const row of rows) groupMatrixById.set(row.id, row);
        const ids = [...new Set(rows.map(row => row.disciplina_id))];
        if (ids.length) {
          const { data: disciplines, error: disciplineError } = await db.from('disciplinas_catalogo')
            .select('id,nome').eq('escola_id', escolaId).in('id', ids);
          if (disciplineError) throw disciplineError;
          const names = new Map<string, string>((disciplines ?? []).map((row: { id: string; nome: string }) => [row.id, row.nome]));
          const byGroup = new Map<string, CohortGroup>();
          for (const row of rows) {
            const nome = names.get(row.disciplina_id);
            if (!nome) throw new Error('Disciplina curricular indisponível');
            const group = byGroup.get(row.grupo_opcao_turma) ?? { key: row.grupo_opcao_turma, options: [] };
            if (group.options.some(option => option.id === row.disciplina_id)) throw new Error('Opção curricular ambígua');
            group.options.push({ id: row.disciplina_id, nome });
            byGroup.set(group.key, group);
          }
          grupos = [...byGroup.values()].map(group => ({
            ...group, options: group.options.sort((a, b) => a.nome.localeCompare(b.nome, 'pt')),
          }));
        }
      }
      const turmaIds = turmaRows.map(row => row.id).filter(Boolean);
      if (turmaIds.length) {
        const { data: cohortRows, error: cohortError } = await db.from('turmas')
          .select('id,opcoes_curriculares_turma').eq('escola_id', escolaId)
          .eq('curso_id', cursoId).eq('classe_id', classeId).eq('ano_letivo_id', year.id)
          .in('id', turmaIds);
        if (cohortError) throw cohortError;
        const actualOffers = new Map<string, { key: string; id: string }[]>();
        if (groupMatrixById.size) {
          const { data: offers, error: offersError, count } = await db.from('turma_disciplinas')
            .select('turma_id,curso_matriz_id', { count: 'exact' }).eq('escola_id', escolaId)
            .in('turma_id', turmaIds).in('curso_matriz_id', [...groupMatrixById.keys()]);
          if (offersError) throw offersError;
          if (count !== (offers ?? []).length) throw new Error('Oferta curricular incompleta');
          for (const offer of offers ?? []) {
            const matrix = groupMatrixById.get(offer.curso_matriz_id);
            if (!matrix) continue;
            const list = actualOffers.get(offer.turma_id) ?? [];
            list.push({ key: matrix.grupo_opcao_turma, id: matrix.disciplina_id });
            actualOffers.set(offer.turma_id, list);
          }
        }
        for (const row of cohortRows ?? []) {
          const choices = parseCohortChoices(row.opcoes_curriculares_turma);
          const offers = actualOffers.get(row.id) ?? [];
          if (choices && validEffectiveCohort(grupos, choices, offers)) {
            opcoesPorTurma.set(row.id, choices);
          }
        }
      }
    }

    // One paginated school/year catalogue, including general and class-only rules.
    // No N+1 calls and no fallback from another year.
    const { recurringTuition } = deriveSchoolFinanceCapabilities(await resolveSchoolOperatingProfile(supabase as any, escolaId));
    const tabelaRows: {curso_id:string|null;classe_id:string|null;valor_matricula:number|null;ano_letivo:number}[]=[];
    if(!effectiveAno)return NextResponse.json({ok:false,error:"Ano lectivo de admissões indisponível."},{status:409});
    for(let page=0;;page++){
      const {data,error}=await supabase.from("financeiro_tabelas")
       .select("curso_id,classe_id,valor_matricula,ano_letivo")
       .eq("escola_id",escolaId).eq("ano_letivo",effectiveAno)
       .order("id",{ascending:true}).range(page*100,page*100+99);
      if(error)throw error;
      if(!data)throw new Error("Preçário indisponível.");
      tabelaRows.push(...data);
      if(data.length<100)break;
    }
    const priceIndex=indexPriceScopes(tabelaRows);
    const findTabela=(curso:string|null,classe:string|null)=>choosePrice(priceIndex,curso,classe);
 
    // Only a school with monthly fees needs a price before enrolling.
    const podeMatricular = (curso: string | null, classe: string | null) => {
      const valor = Number(findTabela(curso, classe)?.valor_matricula ?? 0);
      return !recurringTuition || (Number.isFinite(valor) && valor > 0);
    };

    const turmasComVagas = turmaRows
      .filter((turma) => {
        if (curricular && cursoId && classeId && (!turma.id || !opcoesPorTurma.has(turma.id))) return false;
        return podeMatricular(turma.curso_id, turma.classe_id);
      })
      .map((turma) => {
        const capacidade = turma.capacidade_maxima ?? 0;
        const ocupacao = turma.ocupacao_atual ?? 0;
        const vagas_disponiveis = Math.max(0, capacidade - ocupacao);

        return {
          id: turma.id,
          nome: turma.turma_nome,
          turma_codigo: turma.turma_codigo,
          turno: turma.turno,
          vagas_disponiveis,
          ocupacao_atual: ocupacao,
          capacidade_maxima: capacidade,
          curso_id: turma.curso_id,
          classe_id: turma.classe_id,
          curso_nome: turma.curso_nome,
          classe_nome: turma.classe_nome,
          ano_letivo: turma.ano_letivo,
          ...(curricular && cursoId && classeId ? { opcoes_curriculares_turma: opcoesPorTurma.get(turma.id ?? "") } : {}),
        };
      });

    const classesComPreco = Array.from(
      new Set(
        turmaRows
          .filter((turma) => podeMatricular(turma.curso_id, turma.classe_id))
          .map((turma) => turma.classe_id)
          .filter(Boolean)
      )
    ) as string[];

    return NextResponse.json({
      ok: true,
      items: turmasComVagas,
      meta: {
        classesComPreco,
        ano_consultado: effectiveAno,
        ...(curricular && cursoId && classeId ? { grupos_curriculares: grupos } : {}),
      },
    })
  } catch (error) {
    console.error('Error fetching vagas data:', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
