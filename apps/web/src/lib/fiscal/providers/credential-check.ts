import type { FiscalCredentialResult, FiscalProvider } from "./types";

const TIMEOUT_MS = 10_000;

/** A key only ever travels to a host its own adapter declares, whatever address was saved. */
export function credentialHostAllowed(provider: FiscalProvider | null, baseUrl: string): boolean {
  try { return !!provider?.credentials?.hosts.includes(new URL(baseUrl).hostname); } catch { return false; }
}

/** Asks the provider whether the key works. Issues nothing; an answer that did not arrive proves nothing. */
export async function checkFiscalCredentials(provider: FiscalProvider, input: { baseUrl: string; companyReference: string; apiKey: string },
  timeoutMs = TIMEOUT_MS): Promise<FiscalCredentialResult> {
  if (!provider.credentials || !credentialHostAllowed(provider, input.baseUrl)) return "unavailable";
  const signal = AbortSignal.timeout(timeoutMs);
  const expired = new Promise<"unavailable">(resolve => signal.addEventListener("abort", () => resolve("unavailable"), { once: true }));
  return Promise.race([provider.credentials.verify(input, signal).catch(() => "unavailable" as const), expired]);
}
