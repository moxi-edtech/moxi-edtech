import { z } from "zod";

const count = z.number().int().nonnegative().safe();
const amount = z.number().nonnegative().finite().max(Number.MAX_SAFE_INTEGER);
export const billingReportSchema = z.object({ mrr: amount.nullable(), schools: count, conflicts: count, received: amount.nullable(),
  receiptConflicts: count, activeContracts: count, pendingContracts: count, overdueContracts: count.nullable(),
  invalidActiveContracts: count, duplicateActiveSchools: count,
});
const academic = z.object({
  total: count,
  items: z.array(z.object({ id: z.string().uuid(), school: z.string(), oldest: z.string().datetime({ offset: true }), reconciliation: count, legacy: count })).max(25),
});
const usage = z.object({
  visits: count, people: count, periodDays: z.union([z.literal(1),z.literal(7),z.literal(30)]), firstReportAt: z.string().datetime({ offset: true }).nullable(),
  ranking: z.array(z.object({ portal: z.string(), entity: z.string(), views: count, people: count })).max(25),
  desk: z.object({ started: count, closed: count, cancelled: count, open: count }),
});
const infra = z.object({ dbBytes: count, blocksRead: count, bufferHits: count, connections: count, resetAt: z.string().nullable(), readMs: amount.nullable() });

export const sections = z.enum(["billing", "academic", "usage", "infra"]);
export type ReportSection = z.infer<typeof sections>;
export const reportSchema = z.discriminatedUnion("section", [
  z.object({ section: z.literal("billing"), data: billingReportSchema }),
  z.object({ section: z.literal("academic"), data: academic }),
  z.object({ section: z.literal("usage"), data: usage }),
  z.object({ section: z.literal("infra"), data: infra }),
]);
export type OperationalSnapshot = z.infer<typeof reportSchema>;
