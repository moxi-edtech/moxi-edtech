import { isActionCount } from "./academic";

export const APPROVAL_KINDS = ["recebimentos", "documentos", "reabertura", "planos", "provas", "fechos"] as const;
export type ApprovalKind = typeof APPROVAL_KINDS[number];
export const APPROVAL_PAGE_SIZE = 10;
export type ApprovalItem = {
  kind: ApprovalKind;
  id: string;
  title: string;
  subtitle: string;
  requestedAt: string;
  date?: string;
  page?: number;
};
export type ApprovalPage = {
  kind: ApprovalKind;
  items: ApprovalItem[];
  total: number;
  page: number;
};
export const APPROVAL_LABELS: Record<ApprovalKind, string> = {
  recebimentos: "Comprovativos",
  documentos: "Documentos",
  reabertura: "Reabertura de notas",
  planos: "Planos de aula",
  provas: "Provas",
  fechos: "Fechos de caixa",
};

export function isApprovalKind(value: unknown): value is ApprovalKind {
  return typeof value === "string" && APPROVAL_KINDS.includes(value as ApprovalKind);
}

export function approvalTotal(counts: Partial<Record<ApprovalKind, number | null>>) {
  return APPROVAL_KINDS.reduce((total, kind) => {
    const count = counts[kind];
    return total + (isActionCount(count) ? count : 0);
  }, 0);
}

export function mergeApprovalPages(pages: readonly ApprovalPage[]): ApprovalItem[] {
  const unique = new Map<string, ApprovalItem>();
  for (const page of pages) for (const item of page.items) unique.set(item.kind + ":" + item.id, item);
  const timestamp = (item: ApprovalItem) => Number.isFinite(Date.parse(item.requestedAt)) ? Date.parse(item.requestedAt) : Number.MAX_SAFE_INTEGER;
  return [...unique.values()].sort((a,b) => timestamp(a) - timestamp(b) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}
