import { NextResponse } from "next/server";

// A fresh, read-only PostgREST call on every affected mutation. No cached
// readiness, environment override, user input or legacy writer fallback.
export async function academicFinanceReleaseReady(db: unknown): Promise<boolean> {
  try {
    const { data, error } = await (db as { rpc(name: string): PromiseLike<{data: unknown; error: unknown}> }).rpc("klasse_academic_finance_release_v1");
    return !error && data === "assist-academic-finance-v1";
  } catch {
    return false;
  }
}

export function academicFinanceReleaseUnavailable() {
  return NextResponse.json({ok:false,code:"ACADEMIC_CONFIGURATION_TEMPORARILY_UNAVAILABLE",
    error:"A configuração académica e financeira está temporariamente indisponível. Tente novamente."},
    {status:503,headers:{"Cache-Control":"no-store","Retry-After":"30"}});
}
