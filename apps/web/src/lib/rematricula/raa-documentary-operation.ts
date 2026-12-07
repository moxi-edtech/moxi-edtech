import { z } from "zod";

const uuid = z.string().uuid();
const motivo = z.string().trim().min(15).max(1000);
const document = { candidatura_id: uuid, historico_id: uuid, disciplina_id: uuid };
const base = { matricula_id: uuid };
const dependency = { ...base, dependencia_id: uuid, motivo };
export const documentaryBalcaoOperation = z.discriminatedUnion("acao", [
  z.object({ ...base, ...document, acao: z.literal("conferir_documento_dependencia") }).strict(),
  z.object({ ...base, ...document, acao: z.literal("ratificar_dependencia_documental"),
    expected_sha256: z.string().regex(/^[a-f0-9]{64}$/), escola_origem: z.string().trim().min(3).max(200),
    referencia_documental: z.string().trim().min(8).max(200), motivo }).strict(),
  z.object({ ...dependency, acao: z.literal("abrir_exame_dependencia"),
    modalidade: z.enum(["simples", "escrita_oral", "oral_pratica"]),
    data_inicio: z.string().date(), data_fim: z.string().date(),
    componentes: z.array(z.object({ codigo: z.enum(["escrita", "oral", "pratica"]), peso: z.number().finite().positive().max(100) }).strict()).min(1).max(2) }).strict(),
  z.object({ ...dependency, acao: z.literal("lancar_exame_dependencia"),
    sessao_id: uuid, componente_id: uuid, nota: z.number().finite().min(0).max(20) }).strict(),
  z.object({ ...dependency, acao: z.literal("validar_exame_dependencia"), sessao_id: uuid, resultado_id: uuid }).strict(),
  z.object({ ...dependency, acao: z.literal("publicar_exame_dependencia"), sessao_id: uuid }).strict(),
  z.object({ ...dependency, acao: z.literal("cancelar_exame_dependencia"), sessao_id: uuid }).strict(),
  z.object({ ...dependency, acao: z.literal("revogar_dependencia_documental") }).strict(),
]);
export type DocumentaryBalcaoOperation = z.infer<typeof documentaryBalcaoOperation>;
export function isDocumentaryBalcaoRole(role: unknown) {
  return ["diretor", "admin", "admin_escola", "staff_admin", "admin_secretaria"].some(allowed => allowed === role);
}
