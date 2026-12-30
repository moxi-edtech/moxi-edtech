import "server-only"

// O resolvedor canónico vive junto à fonte canónica de atribuições
// (read-teacher-assignments); este módulo preserva o caminho de importação
// server-only dos consumidores existentes.
export {
  resolveProfessorAcademicContext,
  type ProfessorAcademicContext,
} from "./read-teacher-assignments"
