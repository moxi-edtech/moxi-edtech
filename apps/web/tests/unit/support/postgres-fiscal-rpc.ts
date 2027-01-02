import type postgres from "postgres";
import type { FiscalRpc } from "../../../src/lib/fiscal/providers/rpc-work-store";

const SETS = new Set(["fiscal_provider_claim_sandbox"]);
/** What PostgREST does with a service_role call, against a disposable database. */
export function postgresFiscalRpc(sql: postgres.Sql): FiscalRpc {
  return async (name, args) => {
    if (!/^fiscal_[a-z_]+$/.test(name) || !Object.keys(args).every(key => /^p_[a-z_]+$/.test(key))) throw new Error("unexpected function");
    const call = `public.${name}(${Object.keys(args).map((key, i) => `${key} => $${i + 1}`).join(",")})`;
    try {
      const [row] = await sql.unsafe(SETS.has(name) ? `select coalesce(jsonb_agg(to_jsonb(x)),'[]') as data from ${call} x` : `select to_jsonb(${call}) as data`, Object.values(args) as never[]);
      return { data: row.data, error: null };
    } catch (error) { return { data: null, error }; }
  };
}
