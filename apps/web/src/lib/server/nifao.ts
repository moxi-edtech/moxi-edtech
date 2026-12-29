/**
 * NIF.AO provider boundary. Server-side only; do not import into client components.
 * No default credential, retries, cache, logging or automatic persistence.
 * Callers MUST enforce privilege and a shared quota before invoking.
 */
export type NifAoResult =
  | { status: "found"; data: { nif: string; name: string; status: string; vatRegime: string | null; source: "agt" | "stored"; checkedAt: string | null } }
  | { status: "invalid" | "not_found" | "not_collective" | "unavailable" | "disabled" | "rate_limited" };

type Options = { enabled: boolean; apiKey?: string; request?: typeof fetch; timeoutMs?: number };

export async function lookupInstitutionNif(input: string, options: Options): Promise<NifAoResult> {
  const nif = input.trim();
  // Same input shape as the existing school provisioning writer.
  if (!/^[0-9]{9,10}$/.test(nif)) return { status: "invalid" };
  if (!options.enabled || !options.apiKey?.trim()) return { status: "disabled" };
  if (typeof window !== "undefined") return { status: "disabled" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(5000, Math.max(1, options.timeoutMs ?? 3500)));
  try {
    const response = await (options.request ?? fetch)(
      "https://api.nif.ao/v1/taxpayers/" + nif,
      {
        method: "GET", cache: "no-store", redirect: "error",
        headers: { Authorization: "Bearer " + options.apiKey, Accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (response.status === 429) return { status: "rate_limited" };
    if (response.status === 404) {
      const problem = await response.json().catch(() => null);
      // Do not treat an intermediary/unrecognised 404 as an authoritative result.
      if (typeof problem?.type === "string" && /(?:^|[/#])taxpayer-not-found$/.test(problem.type)) return { status: "not_found" };
      return { status: "unavailable" };
    }
    if (!response.ok) return { status: "unavailable" };
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return { status: "unavailable" };
    const v = body as Record<string, unknown>;
    if (v.nif !== nif) return { status: "unavailable" };
    if (v.taxpayerType !== "collective") {
      return { status: v.taxpayerType === "singular" ? "not_collective" : "unavailable" };
    }
    if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 255 ||
        typeof v.status !== "string" || !v.status ||
        !(v.vatRegime === null || typeof v.vatRegime === "string") ||
        (v.source !== "agt" && v.source !== "stored") ||
        !(v.checkedAt === null || (typeof v.checkedAt === "string" && Number.isFinite(Date.parse(v.checkedAt))))) {
      return { status: "unavailable" };
    }
    // Expose only deliberately selected institutional fields, never raw provider payload.
    const status = ["active", "ceased", "deceased", "heritage", "annulled", "suspended"].includes(v.status) ? v.status : "other";
    const vatRegime = v.vatRegime === null ? null : ["general", "exclusion", "simplified", "cash"].includes(v.vatRegime) ? v.vatRegime : "other";
    return { status: "found", data: { nif, name: v.name.trim(), status, vatRegime, source: v.source, checkedAt: v.checkedAt } };
  } catch {
    return { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
