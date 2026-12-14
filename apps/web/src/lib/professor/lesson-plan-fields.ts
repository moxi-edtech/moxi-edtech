// Canonical field labels and order: preserve the existing teacher form contract.
// Database names are historical and must not be interpreted as display labels.
export const LESSON_PLAN_FIELDS = [
  ["objetivos", "Sumário"],
  ["competencias", "Objetivo"],
  ["conteudos", "Conteúdo e palavras-chave"],
  ["metodologia", "Objetivo (metodologia)"],
  ["recursos", "Procedimento"],
  ["atividades", "Meio de ensino"],
  ["avaliacao", "Motivação"],
  ["tarefa_casa", "Conteúdo e palavras-chave (tarefa para casa)"],
  ["anotacoes_alunos_avaliados", "Anotações de alunos avaliados"],
] as const;
export const LESSON_PLAN_DOCUMENT_FIELDS = [
  ["subtema", "Subtema"],
  ...LESSON_PLAN_FIELDS,
  ["observacoes", "Observações"],
] as const;
