"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { parseTurmaCode, buildTurmaCode, resolveCourseCode } from "@/lib/turma";
import { authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { parseAcademicClassNumber } from "@/lib/academico/class-level";
import { validarCurriculoParaTurma } from "@/lib/academico/turma-gate";
import { parseCohortChoices, type CohortChoices } from "@/lib/admission/curricular-cohort";

// Tipos do Payload que vem do Formulário
interface ValidateTurmaPayload {
  id?: string; // ID da turma rascunho
  escola_id: string;
  curso_id: string; // ID do Curso (Selecionado ou Auto-preenchido)
  curso_codigo?: string | null;
  curso_nome?: string | null;
  curriculum_key?: string | null;
  classe_id?: string; // ID da Classe (Se já existir)
  classe_nome?: string; // Nome da Classe (Caso precisemos criar. Ex: "10ª Classe")
  classe_num?: number | null;
  
  nome_turma?: string; // Existing name on edit; generated on creation.
  letra: string;      // "A"
  turno: string;      // "M", "T", "N"
  sala?: string;
  capacidade: number;
  ano_letivo: string;
  ano_letivo_id?: string;
  opcoes_curriculares_turma?: CohortChoices;

  turma_codigo?: string; // Existing code on edit; generated on creation.
  is_classe_exame?: boolean;

  janela_cobranca?: {
    data_inicio: string;
    data_fim: string;
  };

  migracao_financeira?: {
    skip_matricula: boolean;
    mes_inicio: number;
  };
}

const normalizeNome = (nome: string): string =>
  nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

const makeCursoCodigo = (nome: string, escolaId: string): string => {
  const prefix = escolaId.replace(/-/g, "").slice(0, 8) || "escola";
  const slug = normalizeNome(nome || "curso");
  return `${prefix}_${slug || "curso"}`;
};

const deriveTipoFromCurriculum = (curriculumKey?: string | null): string | null => {
  if (!curriculumKey) return null;
  if (curriculumKey.includes("tecnico") || curriculumKey.includes("saude")) return "tecnico";
  return "core";
};

export async function saveAndValidateTurma(payload: ValidateTurmaPayload) {
  const supabase = await createClient();
  let finalClasseId = payload.classe_id;
  let finalCursoId = payload.curso_id;
  let finalTurmaId = payload.id;
  let turmaCodigo = payload.turma_codigo ?? "";
  let nomeTurma = payload.nome_turma ?? "";
  const parsed = parseTurmaCode(turmaCodigo);

  const cursoCodigoHint = (payload.curso_codigo || parsed.siglaCurso || turmaCodigo.split("-")[0] || "").trim();
  const cursoNomeHint = payload.curso_nome || parsed.cursoSugeridoNome || null;
  const curriculumKeyHint = payload.curriculum_key || parsed.curriculumKey || null;

  const classeNomeNormalizada =
    payload.classe_nome ||
    (payload.classe_num ? `${payload.classe_num}ª Classe` : undefined) ||
    (parsed.classeNum ? `${parsed.classeNum}ª Classe` : undefined);

  let classeNumeroNormalizado =
    payload.classe_num ??
    (parsed.classeNum ? Number(parsed.classeNum) || null : null) ??
    (classeNomeNormalizada ? Number(String(classeNomeNormalizada).replace(/\D/g, "")) || null : null);
  const letraNormalizada = String(payload.letra ?? "").trim().toUpperCase();

  try {
    const { data: { user } } = await supabase.auth.getUser();
    const schoolId = user ? await resolveEscolaIdForUser(supabase as any, user.id, payload.escola_id) : null;
    if (!user || !schoolId || schoolId !== payload.escola_id || !(await authorizeTurmasManage(supabase as any, schoolId, user.id)).allowed) {
      throw new Error("Sem permissão para gerir turmas.");
    }
    if (!["M", "T", "N"].includes(payload.turno)) throw new Error("Seleccione um turno válido.");
    if (!Number.isInteger(payload.capacidade) || payload.capacidade < 1) throw new Error("Informe uma capacidade válida.");
    if (!payload.id && !/^[A-Z]$/.test(letraNormalizada)) throw new Error("Seleccione a letra da turma.");
    let classIdentity: { nome: string; numero: number | null } | null = null;
    // Creation and ordinary edits both require an existing class.
    if (!finalClasseId) {
      throw new Error("Seleccione uma classe existente.");
    }
    if (finalClasseId) {
      const { data: classe, error: classeError } = await supabase
        .from("classes")
        .select("id, curso_id, ano_letivo_id, nome, numero")
        .eq("escola_id", payload.escola_id)
        .eq("id", finalClasseId)
        .maybeSingle();
      if (classeError) throw classeError;
      if (!classe?.curso_id || (finalCursoId && finalCursoId !== classe.curso_id) ||
          (payload.ano_letivo_id && classe.ano_letivo_id && classe.ano_letivo_id !== payload.ano_letivo_id)) {
        throw new Error("Seleccione uma classe válida para este curso e ano letivo.");
      }
      finalCursoId = classe.curso_id;
      classIdentity = { nome: classe.nome ?? "", numero: classe.numero };
    }
    if (payload.id) {
      const { data: existing, error } = await supabase.from("turmas")
        .select("id, status_validacao, curso_id, classe_id, ano_letivo")
        .eq("escola_id", payload.escola_id).eq("id", payload.id).maybeSingle();
      if (error) throw error;
      if (!existing || existing.status_validacao !== 'ativo' || existing.curso_id !== finalCursoId || existing.classe_id !== finalClasseId || existing.ano_letivo !== Number(payload.ano_letivo)) {
        throw new Error("Seleccione uma turma activa da estrutura académica existente.");
      }
    }
    let newAcademicYearId: string | undefined;
    if (!payload.id) {
      if (!payload.ano_letivo_id || !finalCursoId || !finalClasseId) {
        throw new Error("Seleccione a classe e o ano letivo.");
      }
      const { data: year, error: yearError } = await supabase
        .from("anos_letivos")
        .select("id")
        .eq("escola_id", payload.escola_id)
        .eq("id", payload.ano_letivo_id)
        .eq("ano", Number(payload.ano_letivo))
        .eq("ativo", true)
        .maybeSingle();
      if (yearError) throw yearError;
      if (!year) throw new Error("Seleccione um ano letivo activo.");
      newAcademicYearId = year.id;
      await resolveAcademicYearScope(supabase as any, { escolaId: payload.escola_id, requestedAcademicYearId: year.id, operation: "WRITE" });
      const gate = await validarCurriculoParaTurma(supabase as any, {
        escola_id: payload.escola_id,
        curso_id: finalCursoId,
        classe_id: finalClasseId,
        ano_letivo: payload.ano_letivo,
      });
      if (!gate.ok) throw new Error(gate.error);
      if (parseCohortChoices(payload.opcoes_curriculares_turma ?? {}) === null) {
        throw new Error("Escolha as disciplinas da turma.");
      }
      const { data: course, error: courseError } = await supabase.from("cursos")
        .select("id, nome, course_code, codigo").eq("escola_id", payload.escola_id).eq("id", finalCursoId).maybeSingle();
      if (courseError) throw courseError;
      if (!course || !classIdentity?.nome) throw new Error("Seleccione uma classe válida.");
      classeNumeroNormalizado = classIdentity.numero ?? parseAcademicClassNumber(classIdentity.nome);
      const courseCode = resolveCourseCode(course.course_code || course.codigo || (course.nome ?? "").slice(0, 3));
      if (!courseCode) throw new Error("O curso precisa de estar configurado antes de criar turmas.");
      // The existing generator also supports non-numeric class names (e.g. Pré-Escolar).
      const classToken = classIdentity.nome.toUpperCase().replace(/\s+/g, "").replace(/[^\p{L}\p{N}-]/gu, "");
      if (!classToken) throw new Error("A classe precisa de estar configurada antes de criar turmas.");
      turmaCodigo = classeNumeroNormalizado !== null && classeNumeroNormalizado >= 1 && classeNumeroNormalizado <= 13
        ? buildTurmaCode({ courseCode, classNum: classeNumeroNormalizado, shift: payload.turno, section: letraNormalizada })
        : `${courseCode}-${classToken}-${payload.turno}-${letraNormalizada}`;
      nomeTurma = `${classIdentity.nome} — Turma ${letraNormalizada}`;
      const { data: existingSections, error: duplicateError } = await supabase.from("turmas")
        .select("id").eq("escola_id", payload.escola_id).eq("ano_letivo", Number(payload.ano_letivo))
        .eq("curso_id", finalCursoId).eq("classe_id", finalClasseId).eq("turno", payload.turno)
        .or(`letra.eq.${letraNormalizada},turma_codigo.eq.${turmaCodigo},nome.eq.${turmaCodigo}`).limit(1);
      if (duplicateError) throw duplicateError;
      if (existingSections?.length) throw new Error("Já existe uma turma com esta letra neste curso, classe e turno.");
    }
    if (!finalCursoId && !cursoCodigoHint && !cursoNomeHint) {
      throw new Error("Informe ou sugira um curso para a turma (curso_id é obrigatório).");
    }

    // 0. Resolver Curso (ou criar sob demanda)
    if (!finalCursoId) {
      const { data: cursosExistentes } = await supabase
        .from("cursos")
        .select("id, nome, codigo, course_code, curriculum_key")
        .eq("escola_id", payload.escola_id);

      const normaliza = (str: string | null | undefined) => (str || "").trim().toLowerCase();
      const alvoCode = normaliza(cursoCodigoHint);
      const alvoNome = normaliza(cursoNomeHint);
      const alvoCurriculum = normaliza(curriculumKeyHint);

      const match = (cursosExistentes || []).find((c) => {
        const codeA = normaliza((c as any).course_code);
        const codeB = normaliza((c as any).codigo);
        const nome = normaliza((c as any).nome);
        const curriculumDb = normaliza((c as any).curriculum_key);

        const matchCurriculum = alvoCurriculum && (curriculumDb === alvoCurriculum || codeB === alvoCurriculum || codeA === alvoCurriculum);
        const matchCode = alvoCode && (codeA === alvoCode || codeB === alvoCode);
        const matchNome = alvoNome && nome && nome.includes(alvoNome);

        return matchCurriculum || matchCode || matchNome;
      });

      if (match) {
        finalCursoId = (match as any).id as string;
      } else {
        const nomeCurso = cursoNomeHint || cursoCodigoHint || "Curso Auto";
        const baseCodigo = cursoCodigoHint || nomeCurso || turmaCodigo;
        let codigoGerado = makeCursoCodigo(baseCodigo, payload.escola_id);

        const cursoPayload: any = {
          escola_id: payload.escola_id,
          nome: nomeCurso,
          codigo: codigoGerado,
          course_code: cursoCodigoHint || null,
          curriculum_key: curriculumKeyHint || null,
        };

        const tipoInferido = deriveTipoFromCurriculum(curriculumKeyHint);
        if (tipoInferido) cursoPayload.tipo = tipoInferido;

        const { data: created, error: createCourseError } = await supabase
          .from("cursos")
          .insert(cursoPayload)
          .select("id")
          .single();

        if (createCourseError) {
          if (createCourseError.code === "23505") {
            // Tenta uma vez com sufixo aleatório
            codigoGerado = `${codigoGerado}_${Math.floor(Math.random() * 90 + 10)}`;
            const retry = await supabase
              .from("cursos")
              .insert({ ...cursoPayload, codigo: codigoGerado })
              .select("id")
              .single();
            if (retry.error) throw new Error(`Erro ao criar curso: ${retry.error.message}`);
            finalCursoId = retry.data?.id as string;
          } else {
            throw new Error(`Erro ao criar curso: ${createCourseError.message}`);
          }
        } else {
          finalCursoId = created?.id as string;
        }
      }
    }

    if (!finalCursoId) {
      throw new Error("Não foi possível identificar ou criar o Curso para esta turma (curso_id obrigatório).");
    }

    // 1. SCAFFOLDING AUTOMÁTICO (A Mágica)
    // Se o Admin selecionou um curso, mas a "Classe" (grade) ainda não existe no banco,
    // nós criamos ela AGORA. Não vamos travar o Admin por isso.
    
    if (!finalClasseId && (classeNomeNormalizada || classeNumeroNormalizado)) {
       // Verifica se existe pelo nome (Ex: busca "10" dentro do nome no banco para esse curso)
       // Isso evita duplicar "10ª Classe" se ela já existir mas o frontend não pegou o ID
       const targetNumber = classeNumeroNormalizado;

       const { data: classesExistentes } = await supabase
         .from("classes")
         .select("id, nome, numero")
         .eq("escola_id", payload.escola_id)
         .eq("curso_id", finalCursoId);

       const matchClasse = (classesExistentes || []).find((cls) => {
         const numero = ((cls as any).numero ?? Number(String((cls as any).nome).replace(/\D/g, ""))) || null;
         const nomeNorm = String((cls as any).nome || "").replace(/\s+/g, "").toLowerCase();
         const alvoNome = (classeNomeNormalizada || "").replace(/\s+/g, "").toLowerCase();
         return (targetNumber && numero === targetNumber) || (alvoNome && nomeNorm.includes(alvoNome));
       });

       if (matchClasse) {
         finalClasseId = (matchClasse as any).id;
       } else {
         // CRIA A CLASSE NA HORA
         const classeNomeFinal =
           classeNomeNormalizada || (targetNumber ? `${targetNumber}ª Classe` : null);

         if (!classeNomeFinal) {
           throw new Error("Nome da classe inválido para criação automática.");
         }

         const { data: newClass, error: createClassError } = await supabase
           .from("classes")
           .insert({
             escola_id: payload.escola_id,
             curso_id: finalCursoId,
             nome: classeNomeFinal, // Ex: "10ª Classe"
             numero: targetNumber,
             ordem: targetNumber || null,
           })
           .select("id")
           .single();

         if (createClassError) throw new Error(`Erro ao criar classe automática: ${createClassError.message}`);
         finalClasseId = newClass.id;
       }
    }

    if (!finalClasseId) {
      throw new Error("Impossível identificar ou criar a Classe (Ano) para esta turma.");
    }

    // 2. PREPARAR DADOS DA TURMA
  const turmaData = {
    escola_id: payload.escola_id,
    curso_id: finalCursoId,
    classe_id: finalClasseId,
    nome: nomeTurma,
    letra: letraNormalizada,
    classe_num: classeNumeroNormalizado,
    turno: payload.turno, // Já deve vir M, T ou N
    sala: payload.sala || null,
    capacidade_maxima: payload.capacidade,
    is_classe_exame: payload.is_classe_exame ?? false,
    ano_letivo: Number(payload.ano_letivo),
    ...(newAcademicYearId ? { ano_letivo_id: newAcademicYearId, session_id: newAcademicYearId, opcoes_curriculares_turma: payload.opcoes_curriculares_turma ?? {} } : {}),
    turma_codigo: turmaCodigo,
    status_validacao: 'ativo', // APROVAÇÃO!
    updated_at: new Date().toISOString()
  };

    // 3. UPDATE (Se for validação de rascunho) ou INSERT (Se for nova)
    let result;
    if (payload.id) {
      // Update na turma rascunho existente
      result = await supabase
        .from("turmas")
        .update(turmaData)
        .eq("id", payload.id)
        .eq("escola_id", payload.escola_id)
        .select()
        .single();
    } else {
      // Insert nova turma
      result = await supabase
        .from("turmas")
        .insert(turmaData)
        .select()
        .single();
    }

    if (result.error?.code === "23505") throw new Error("Já existe uma turma com esta letra neste curso, classe e turno.");
    if (result.error) throw result.error;
    finalTurmaId = (result.data as any)?.id || finalTurmaId;

    // 3b. Notificar financeiro apenas quando a turma estiver ativa
    if (payload.escola_id && finalCursoId && turmaData.status_validacao === 'ativo') {
      try {
        const { data: curso } = await supabase
          .from("cursos")
          .select("nome")
          .eq("id", finalCursoId)
          .maybeSingle();

        const titulo = `Novo curso ativo: ${curso?.nome || "Curso"}`;
        const mensagem = `A turma ${nomeTurma} foi aprovada. Verifique preços ou configure isenções.`;

        await supabase.from("notifications").insert({
          escola_id: payload.escola_id,
          target_role: "financeiro",
          tipo: "setup_pendente",
          titulo,
          mensagem,
          link_acao: "/financeiro/configuracoes/precos",
        });
      } catch (notifyError) {
        console.error("Erro ao notificar financeiro:", notifyError);
      }
    }

    if (
      payload.id && payload.migracao_financeira &&
      turmaData.status_validacao === 'ativo' &&
      finalTurmaId
    ) {
      try {
        await aplicarContextoFinanceiroAprovacao({
          supabase,
          escolaId: payload.escola_id,
          turmaId: finalTurmaId,
          anoLetivo: turmaData.ano_letivo,
          skipMatricula: payload.migracao_financeira.skip_matricula,
          startMonth: payload.migracao_financeira.mes_inicio,
        });
      } catch (financeError) {
        console.error("Erro ao aplicar contexto financeiro na aprovação:", financeError);
      }
    }

    if (payload.janela_cobranca && finalTurmaId && payload.is_classe_exame) {
      const { data: anoLetivoRow, error: anoLetivoError } = await supabase
        .from("anos_letivos")
        .select("id, data_inicio, data_fim")
        .eq("escola_id", payload.escola_id)
        .eq("ano", Number(turmaData.ano_letivo))
        .order("ativo", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (anoLetivoError) throw anoLetivoError;
      if (!anoLetivoRow?.id || !anoLetivoRow.data_inicio || !anoLetivoRow.data_fim) {
        throw new Error("Configure as datas do ano letivo antes de definir a janela de cobrança da classe de exame.");
      }
      if (payload.janela_cobranca.data_inicio < anoLetivoRow.data_inicio) {
        throw new Error("A janela de cobrança não pode começar antes do ano letivo.");
      }
      if (payload.janela_cobranca.data_fim < anoLetivoRow.data_fim) {
        throw new Error("A janela de cobrança de exame só pode terminar no fim do ano letivo ou depois dele.");
      }
      if (payload.janela_cobranca.data_fim < payload.janela_cobranca.data_inicio) {
        throw new Error("A data final da janela de cobrança deve ser posterior à data inicial.");
      }

      const { error: janelaError } = await supabase
        .from("turma_janelas_cobranca" as never)
        .upsert({
          escola_id: payload.escola_id,
          turma_id: finalTurmaId,
          ano_letivo_id: anoLetivoRow.id,
          data_inicio: payload.janela_cobranca.data_inicio,
          data_fim: payload.janela_cobranca.data_fim,
          motivo: "exame",
          updated_at: new Date().toISOString(),
        } as never, { onConflict: "escola_id,turma_id,ano_letivo_id" });
      if (janelaError) throw janelaError;
    }

    // 4. Revalidar Cache (Para a lista atualizar imediatamente)
    revalidatePath("/dashboard/turmas");
    
    return { success: true, data: result.data };

  } catch (error: any) {
    console.error("Erro ao validar turma:", error);
    throw new Error(error.message || "Erro ao processar a turma.");
  }
}

async function aplicarContextoFinanceiroAprovacao(params: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  escolaId: string;
  turmaId: string;
  anoLetivo: number | string;
  skipMatricula: boolean;
  startMonth: number;
}) {
  const { supabase, escolaId, turmaId, anoLetivo, skipMatricula, startMonth } = params;

  const { data: matriculas } = await supabase
    .from("matriculas")
    .select("id, aluno_id")
    .eq("escola_id", escolaId)
    .eq("turma_id", turmaId);

  if (!matriculas || matriculas.length === 0) return;

  const alunoIds = matriculas.map((m: any) => m.aluno_id).filter(Boolean);
  const matriculaIds = matriculas.map((m: any) => m.id).filter(Boolean);
  const clampedMonth = Math.min(Math.max(startMonth || 1, 1), 12);
  const anoLetivoNum = Number(anoLetivo) || new Date().getFullYear();

  if (skipMatricula && matriculaIds.length > 0) {
    await supabase
      .from("financeiro_lancamentos")
      .update({
        status: "pago" as any,
        valor_original: 0,
        valor_multa: 0,
        valor_desconto: 0,
        data_pagamento: new Date().toISOString(),
      })
      .eq("escola_id", escolaId)
      .eq("origem", "matricula")
      .in("matricula_id", matriculaIds);
  }

  if (clampedMonth > 1 && alunoIds.length > 0) {
    await supabase
      .from("mensalidades")
      .update({
        status: "isento" as any,
        valor_previsto: 0,
        valor: 0,
        valor_pago_total: 0,
      })
      .eq("escola_id", escolaId)
      .eq("ano_referencia", anoLetivoNum)
      .lt("mes_referencia", clampedMonth)
      .in("aluno_id", alunoIds);

    await supabase
      .from("financeiro_lancamentos")
      .update({
        status: "pago" as any,
        valor_original: 0,
        valor_multa: 0,
        valor_desconto: 0,
        data_pagamento: new Date().toISOString(),
      })
      .eq("escola_id", escolaId)
      .eq("origem", "mensalidade")
      .eq("ano_referencia", anoLetivoNum)
      .lt("mes_referencia", clampedMonth)
      .in("aluno_id", alunoIds);
  }
}
