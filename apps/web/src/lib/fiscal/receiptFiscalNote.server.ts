import "server-only";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { receiptFiscalNote, type ReceiptFiscalDocument } from "./receiptFiscalNote";

/** Sandbox only. The database authorizes the receipt again; a failed read never blocks the receipt. */
export async function loadReceiptFiscalNote(receiptId: string): Promise<string | null> {
  if (process.env.FISCAL_PORTAL_SANDBOX !== "1") return null;
  const supabase = await supabaseServerTyped();
  const { data, error } = await (supabase as any).rpc("fiscal_receipt_documents_sandbox", { p_receipt: receiptId });
  if (error) return "Não foi possível confirmar o documento fiscal deste pagamento.";
  return receiptFiscalNote(data as ReceiptFiscalDocument[]);
}
