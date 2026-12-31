// The existing staging workflow compiles public environment variables into the
// browser bundle before deployment; changing a Worker binding can't enable a
// compiled-out screen. Default only on the exact existing QA build target.
// The runtime API flag and per-school sandbox entitlement remain independent.
export function qaFiscalAcquirerBuildDefault(env: Record<string, string | undefined>): string | undefined {
  if (env.NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX !== undefined) return env.NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX;
  if (env.KLASSE_CF_TARGET === "homologacao" &&
      env.NEXT_PUBLIC_SUPABASE_URL === "https://hjmcxqchhqrjxdwrootk.supabase.co") return "1";
  return undefined;
}
