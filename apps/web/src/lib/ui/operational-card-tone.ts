/** Shared visual semantics for compact operational cards; no business logic or fetches. */
export function operationalCardTone({
  unavailable = false,
  needsAttention = false,
}: {
  unavailable?: boolean;
  needsAttention?: boolean;
} = {}) {
  if (unavailable) return "neutral";
  return needsAttention ? "attention" : "normal";
}

export const operationalCardIconClasses = {
  normal: "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300",
  attention: "bg-klasse-gold/15 text-klasse-gold-700 dark:text-klasse-gold-300",
  critical: "bg-destructive/5 text-destructive",
  neutral: "bg-muted text-muted-foreground",
} as const;
