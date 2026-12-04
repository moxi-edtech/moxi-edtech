export const documentCategories = [
  { id: "alunos", label: "Lista de alunos e turmas" },
  { id: "bolseiros", label: "Lista de bolseiros" },
  { id: "estrutura", label: "Disciplinas por classe" },
  { id: "horarios", label: "Horários" },
  { id: "outros", label: "Outros documentos" },
] as const;
export type DocumentCategory = typeof documentCategories[number]["id"];
export type HistoricalDocumentCategory = DocumentCategory | "pagamentos";
export type SchoolUpload = {
  id: string; step_code: string; status: string; created_at: string;
  intake_category?: string | null; original_name?: string | null; file_path?: string;
  rejection_reason?: string | null; created_by?: string;
};
export type SchoolStep = { id: string; step_code: string; title: string; status: string; owner_type: string };
const categories = new Set<string>([...documentCategories.map(c => c.id), "pagamentos"]);
export function uploadCategory(upload: SchoolUpload): HistoricalDocumentCategory | null {
  if (upload.step_code !== "planilhas") return null;
  if (upload.intake_category && categories.has(upload.intake_category)) return upload.intake_category as HistoricalDocumentCategory;
  // Compatibility with the previous token projection: only recognize canonical generated names.
  const match = upload.file_path?.split("/").pop()?.match(/^(alunos|bolseiros|pagamentos|estrutura|horarios|outros)_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.[a-z0-9]+$/i);
  return match ? match[1].toLowerCase() as HistoricalDocumentCategory : null;
}
export function documentState(upload?: SchoolUpload) {
  if (!upload) return "missing";
  if (upload.status === "aprovado") return "approved";
  if (["pendencia_cliente","rejeitado"].includes(upload.status)) return "correction";
  return "received";
}
export function latestByCategory(uploads: SchoolUpload[], category: HistoricalDocumentCategory) {
  return uploads.filter(u => u.created_by !== "parceiro" && uploadCategory(u) === category)
    .sort((a,b) => Date.parse(b.created_at)-Date.parse(a.created_at) || b.id.localeCompare(a.id))[0];
}
export function uploadableSteps(status: string, steps: SchoolStep[]) {
  return ["pendente","em_configuracao"].includes(status)
    ? steps.filter(s => ["planilhas","docs_legais"].includes(s.step_code) && s.owner_type === "escola") : [];
}
export function stepLabel(stepCode: string) {
  const labels: Record<string,string> = { diagnostico:"Informações iniciais", planilhas:"Documentos da escola", docs_legais:"Documentação legal", validacao:"Conferência dos dados", config:"Preparação da plataforma", treinamento:"Formação da equipa", live:"Activação da escola" };
  return labels[stepCode] ?? "Preparação da escola";
}
export function schoolProgress(status: string, steps: SchoolStep[], operational: boolean) {
  const total=steps.length, completed=steps.filter(s=>s.status==="concluido").length;
  const percent=total ? Math.round(completed/total*100):0;
  const title=status==="cancelado"?"Pedido encerrado":status==="activo"?(operational?"Escola pronta para começar":"Acesso à escola preparado"):status==="pendente"?"Pedido recebido":"A preparar a sua escola";
  return {total,completed,percent,title};
}
