/**
 * Presentation helpers for KLASSE Assist.
 *
 * This module only formats facts that an existing, authorized contract has
 * already returned. It never diagnoses a finding, grants access, persists a
 * preference or decides what operation runs next.
 */

export type AssistImpactChange = {
  label: string;
  before: string;
  after: string;
};

export type AssistImpact = {
  /** Plain-language scope, e.g. "Regra geral da escola" or a class/course. */
  scope?: string;
  changes: readonly AssistImpactChange[];
  /** Classes/courses the existing snapshot says are still pending. */
  pendingLabels?: readonly string[];
  /** Only set when the domain contract guarantees the statement. */
  note?: string;
};

export type AssistEvidenceItem = {
  label: string;
  value: string;
};

export type AssistQueueState = {
  /** 1-based position of the item being shown. */
  position: number;
  total: number;
  /** Items already confirmed as resolved in this presentation session. */
  resolved: number;
};

const TECHNICAL_PATTERNS = [
  /\b(sql|rpc|postgres|supabase|jwt|rls|uuid|stack|exception|undefined|null|nan)\b/i,
  /\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+){2,}\b/,
  /https?:\/\//i,
  /\b\d{3}\b.*\b(error|erro)\b/i,
  /[{}<>]|::|=>/,
];

/**
 * Domain writers already return school-facing messages for the common cases.
 * Keep those; replace anything that looks like an internal error with a calm,
 * actionable sentence instead of showing it to the school.
 */
export function assistErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : "";
  if (!message || message.length > 180) return fallback;
  if (TECHNICAL_PATTERNS.some((pattern) => pattern.test(message))) return fallback;
  return message;
}

export function assistCountLabel(count: number, singular: string, plural: string): string {
  if (!Number.isSafeInteger(count) || count < 0) return "";
  return `${count} ${count === 1 ? singular : plural}`;
}

export function assistQueueLabel(queue: AssistQueueState): string {
  const total = Math.max(1, Math.floor(queue.total) || 1);
  const position = Math.min(total, Math.max(1, Math.floor(queue.position) || 1));
  return `${position} de ${total}`;
}

export function assistQueueProgress(queue: AssistQueueState): number {
  const total = Math.max(1, Math.floor(queue.total) || 1);
  const resolved = Math.min(total, Math.max(0, Math.floor(queue.resolved) || 0));
  return Math.round((resolved / total) * 100);
}

export function assistRemainingLabel(remaining: number): string {
  if (!Number.isSafeInteger(remaining) || remaining <= 0) return "Não resta nenhuma pendência desta lista.";
  return remaining === 1
    ? "Ainda falta resolver 1 pendência desta lista."
    : `Ainda faltam resolver ${remaining} pendências desta lista.`;
}

/**
 * Order a queue so it starts at the finding the person chose, keeping the
 * order the existing contract returned for everything after it. Codes are
 * opaque references here; the host revalidates each one before showing it.
 */
export function assistQueueOrder(codes: readonly string[], startCode?: string): string[] {
  const unique = [...new Set(codes.filter(Boolean))];
  const start = startCode ? unique.indexOf(startCode) : -1;
  return start > 0 ? [...unique.slice(start), ...unique.slice(0, start)] : unique;
}

export function assistMoneyLabel(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "Não definido";
  return `${new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 }).format(value)} Kz`;
}
