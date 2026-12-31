import { z } from "zod";
import { normalizeAcquirerDeclaration } from "./acquirer-selection";
const role = z.enum(["self", "responsible_person", "sponsor"]);
export const fiscalCheckoutSchema = z.object({
  checkoutKey: z.string().uuid(),
  selection: z.discriminatedUnion("source", [
    z.object({ source: z.literal("existing"), acquirerId: z.string().uuid(), role, saveDefault: z.boolean() }).strict(),
    z.object({ source: z.literal("manual"), declaration: z.object({
      kind: z.enum(["person", "organization"]), role, name: z.string().max(200), nif: z.string().max(32),
    }).strict(), saveDefault: z.boolean() }).strict(),
  ]),
}).strict();
export type FiscalCheckout = z.infer<typeof fiscalCheckoutSchema>;
export function fiscalCheckoutRpc(value: FiscalCheckout) {
  const selection = value.selection;
  if (selection.source === "existing") return {
    p_checkout: value.checkoutKey, p_selection: { existing_id: selection.acquirerId, role: selection.role, save_default: selection.saveDefault },
  };
  const declaration = normalizeAcquirerDeclaration(selection.declaration);
  return declaration ? { p_checkout: value.checkoutKey, p_selection: { ...declaration, save_default: selection.saveDefault } } : null;
}
export function fiscalCheckoutErrorStatus(error: { code?: string; message?: string }) {
  if (!error.message?.startsWith("FISCAL_")) return null;
  return error.code === "23505" ? 409 : error.code === "42501" ? 403 : 400;
}
