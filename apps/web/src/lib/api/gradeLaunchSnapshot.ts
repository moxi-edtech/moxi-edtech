import { readVerifiedAcademicTrimesters } from "@/lib/academico/read-verified-academic-trimesters";
import {
  aggregateTeacherGradeProgress, parseGradeProgressPage,
  GRADE_PROGRESS_PAGE_SIZE, GRADE_PROGRESS_TEACHER_MAX_TOTAL, GRADE_PROGRESS_TEACHER_PAGE_BATCH,
  type GradeProgressPage,
} from "@/lib/academico/grade-progress-teachers";
import type { SetupGradeLaunchSnapshot } from "@/lib/setupStateContract";

export const luandaToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

/**
 * Projecção de contagens do leitor canónico school_grade_progress_v1 para o
 * snapshot do Assist. Caller já autorizou grades.read nesta escola/ano.
 * Summary vem da primeira página; contagens de professores só do agregado
 * exacto (todas as páginas, tecto declarado da #810) — acima do tecto ou
 * com divergência ficam null, nunca parciais apresentados como exactos.
 * Qualquer falha devolve null: sem facto canónico, sem finding inventado.
 */
export async function readGradeLaunchSnapshot(
  db: any, escolaId: string, anoLetivoId: string, ano: number,
): Promise<SetupGradeLaunchSnapshot | null> {
  try {
    const periods = await readVerifiedAcademicTrimesters(db, { escolaId, anoLetivoId, yearBase: ano });
    const today = luandaToday();
    const period = [...periods].reverse().find(p => p.data_inicio !== null && p.data_inicio <= today) ?? periods[0];
    if (!period) return null;
    const readPage = async (offset: number) => db.rpc("school_grade_progress_v1", {
      p_school: escolaId, p_year: anoLetivoId, p_period: period.id, p_q: "", p_state: "todos", p_offset: offset,
    });
    const first = await readPage(0);
    if (first.error) return null;
    const firstPage = parseGradeProgressPage(first.data);
    if (!firstPage || firstPage.trimestre !== period.numero || firstPage.ano !== ano) return null;
    const s = firstPage.summary;
    let terminaram: number | null = null, faltam: number | null = null, semProfessor: number | null = null;
    const pending = s.por_concluir + s.notas_pendentes;
    if (pending > 0 && firstPage.total <= GRADE_PROGRESS_TEACHER_MAX_TOTAL) {
      const pages: GradeProgressPage[] = [firstPage];
      const pageCount = Math.max(1, Math.ceil(firstPage.total / GRADE_PROGRESS_PAGE_SIZE));
      let consistent = true;
      for (let start = 1; start < pageCount && consistent; start += GRADE_PROGRESS_TEACHER_PAGE_BATCH) {
        const offsets = Array.from({ length: Math.min(GRADE_PROGRESS_TEACHER_PAGE_BATCH, pageCount - start) },
          (_, i) => (start + i) * GRADE_PROGRESS_PAGE_SIZE);
        for (const { data, error } of await Promise.all(offsets.map(readPage))) {
          const page = error ? null : parseGradeProgressPage(data);
          if (!page) { consistent = false; break; }
          pages.push(page);
        }
      }
      if (consistent) {
        const result = aggregateTeacherGradeProgress(pages, { trimestre: period.numero, ano });
        if (result.ok) {
          terminaram = result.aggregate.terminaram.length;
          faltam = result.aggregate.faltam.length;
          semProfessor = result.aggregate.sem_professor ? 1 : 0;
        }
      }
    } else if (pending === 0) {
      // Sem pautas pendentes não se paga o agregado exacto só para contar.
      terminaram = null; faltam = 0; semProfessor = null;
    }
    return {
      periodo_id: period.id, trimestre: period.numero, ano,
      prazo_efectivo_em: period.prazo_efectivo_em ?? null,
      total: firstPage.total, concluidas: s.concluida, por_concluir: s.por_concluir,
      notas_pendentes: s.notas_pendentes, sem_alunos: s.sem_alunos, indisponivel: s.indisponivel,
      professores_terminaram: terminaram, professores_faltam: faltam, sem_professor: semProfessor,
    };
  } catch {
    return null;
  }
}
