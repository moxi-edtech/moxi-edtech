import { z } from "zod";

export const PlanSchema = z.object({
  id: z.string().uuid().optional(),
  expected_updated_at: z.string().datetime({offset:true}).optional(),
  turma_id: z.string().uuid("Selecione uma turma válida."),
  disciplina_id: z.string().uuid("Selecione uma disciplina válida."),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe uma data válida."),
  aula_id: z.string().uuid().nullable().optional(),
  status: z.enum(["rascunho", "enviado"]).default("rascunho"),
  tema: z.string().trim().min(2, "Informe um tema com pelo menos 2 caracteres.").max(300, "O tema deve ter até 300 caracteres."),
  subtema: z.string().trim().max(500, "Este campo deve ter até 500 caracteres.").nullable().optional(),
  objetivos: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  competencias: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  conteudos: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  metodologia: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  recursos: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  atividades: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  avaliacao: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  tarefa_casa: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  anotacoes_alunos_avaliados: z.string().trim().max(10000, "Este campo deve ter até 10000 caracteres.").nullable().optional(),
  observacoes: z.string().trim().max(5000, "Este campo deve ter até 5000 caracteres.").nullable().optional(),
  // A blank optional link is absent, not an invalid URL. Non-string values still fail.
  arquivo_url: z.preprocess(
    (value) => typeof value === "string" && value.trim() === "" ? null : value,
    z.string().trim().url("Informe um link válido.").max(2000, "O link deve ter até 2000 caracteres.").nullable().optional(),
  ),
});
