import "server-only";
import { createClient } from "@supabase/supabase-js";
import { parsePautaVerification, parsePublicPautaSummary, type PublicPautaSummary } from "./pauta-validation";

export type PublicPautaResult = { status: "valid"; pauta: PublicPautaSummary } | { status: "invalid" | "unavailable" };

export async function verifyPublicPauta(publicId: string, proof: string | null | undefined): Promise<PublicPautaResult> {
  const parsed = parsePautaVerification(publicId, proof);
  if (!parsed) return { status: "invalid" };
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { status: "unavailable" };
  try {
    // Anon client only. The narrowly scoped SECURITY DEFINER returns no
    // storage path, pupils, grades, IDs, signed URLs or operation payload.
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
    });
    const { data, error } = await db.rpc("pauta_validacao_publica_v1", {
      p_kind: parsed.kind, p_public_id: parsed.id, p_proof: parsed.proof,
    }).abortSignal(AbortSignal.timeout(6000));
    if (error) return { status: "unavailable" };
    if (!data) return { status: "invalid" };
    const result = parsePublicPautaSummary(data, parsed.kind);
    if (!result) return { status: "unavailable" };
    return { status: "valid", pauta: result };
  } catch { return { status: "unavailable" }; }
}
