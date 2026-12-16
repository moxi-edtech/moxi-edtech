"use client";

import { parseTuitionDuePolicy } from "./financeiro/tuition-due-policy";
import { parsePriceRuleImpact, parseNewPriceRuleImpact, type NewPriceRuleImpactScope, type PriceRuleImpactScope } from "./financeiro/price-rule-impact";
import { getSetupStateAuthEpoch, getSetupStateAuthScope, getSetupStateRevision, invalidateSetupStateCache, subscribeSetupStateAuthEpoch } from "./setupStateClient";

type TabelaItem = Record<string, unknown>;
type FinanceiroTabelasResponse = {
  ok: boolean;
  items?: TabelaItem[];
  resolved?: unknown;
  error?: string;
};

type FetchFinanceiroTabelasParams = {
  escolaId: string;
  anoLetivo: string | number;
  cursoId?: string;
  classeId?: string;
};

const inFlight = new Map<string, Promise<FinanceiroTabelasResponse>>();
const cache = new Map<string, { expiresAt: number; value: FinanceiroTabelasResponse }>();
const FINANCEIRO_TABELAS_TTL_MS = 8_000;
const MAX_CACHE_ENTRIES=24;
// Existing auth epoch is the only identity lifecycle. Do not retain another
// actor's price rows or allow an invalidated fetch to publish stale data.
subscribeSetupStateAuthEpoch(()=>invalidateFinanceiroTabelasCache());
function remember(key:string,value:FinanceiroTabelasResponse,ttl:number){
  if(getSetupStateAuthScope()==null)return;
  cache.delete(key);
  cache.set(key,{value,expiresAt:Date.now()+ttl});
  while(cache.size>MAX_CACHE_ENTRIES)cache.delete(cache.keys().next().value!);
}

function buildKey(params: FetchFinanceiroTabelasParams) {
  const escolaId = String(params.escolaId ?? "").trim();
  const anoLetivo = String(params.anoLetivo ?? "").trim();
  const cursoId = String(params.cursoId ?? "").trim();
  const classeId = String(params.classeId ?? "").trim();
  return JSON.stringify([getSetupStateAuthEpoch(),escolaId,anoLetivo,cursoId,classeId]);
}

function buildUrl(params: FetchFinanceiroTabelasParams) {
  const query = new URLSearchParams({
    escola_id: params.escolaId,
    ano_letivo: String(params.anoLetivo),
  });
  if (params.cursoId) query.set("curso_id", params.cursoId);
  if (params.classeId) query.set("classe_id", params.classeId);
  return `/api/financeiro/tabelas?${query.toString()}`;
}

export async function fetchFinanceiroTabelas(
  params: FetchFinanceiroTabelasParams
): Promise<FinanceiroTabelasResponse> {
  if(getSetupStateAuthScope()===null)return {ok:false,error:"Sessão alterada."};
  const key = buildKey(params);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const current = inFlight.get(key);
  if (current) return current;

  const requestEpoch = getSetupStateAuthEpoch();
  const request: Promise<FinanceiroTabelasResponse> = fetch(buildUrl(params), { cache: "no-store" })
    .then(async (res) => {
      const json = (await res.json().catch(() => null)) as any;
      if (requestEpoch !== getSetupStateAuthEpoch()) return { ok: false, error: "Sessão alterada." };
      if (inFlight.get(key)!==request) return {ok:false,error:"Os preços foram actualizados. Consulte novamente."};
      if (!res.ok || !json?.ok) {
        const result = { ok: false, error: json?.error ?? "Erro ao carregar preços" } as FinanceiroTabelasResponse;
        remember(key,result,1_000);
        return result;
      }
      const result = {
        ok: true,
        items: Array.isArray(json?.items) ? (json.items as TabelaItem[]) : [],
        resolved: json?.resolved ?? null,
      } as FinanceiroTabelasResponse;
      remember(key,result,FINANCEIRO_TABELAS_TTL_MS);
      return result;
    })
    .finally(() => {
      if (inFlight.get(key) === request) inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}

export function invalidateFinanceiroTabelasCache(escolaId?: string) {
  const key = String(escolaId ?? "").trim();
  if (!key) {
    cache.clear();
    inFlight.clear();
    return;
  }
  for (const cacheKey of [...cache.keys()]) {
    if ((JSON.parse(cacheKey) as [number,string])[1]===key) cache.delete(cacheKey);
  }
  for (const inflightKey of [...inFlight.keys()]) {
    if ((JSON.parse(inflightKey) as [number,string])[1]===key) inFlight.delete(inflightKey);
  }
}

/** Both pricing surfaces persist through the canonical protected API. */
export async function saveFinanceiroPriceRule(
  escolaId: string,
  method: "POST" | "PATCH",
  payload: Record<string, unknown>,
  expectedAuthEpoch=getSetupStateAuthEpoch(),
) {
  if(expectedAuthEpoch!==getSetupStateAuthEpoch()||getSetupStateAuthScope()===null)throw new Error("Sessão alterada. Actualize antes de guardar.");
  const res = await fetch("/api/financeiro/tabelas", {
    method, cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, escola_id: escolaId }),
  });
  const body = await res.json().catch(() => null);
  if (res.ok&&body?.ok) {
    invalidateFinanceiroTabelasCache(escolaId);
    invalidateSetupStateCache(escolaId);
  }
  if(expectedAuthEpoch!==getSetupStateAuthEpoch())throw new Error("Sessão alterada durante a operação. Verifique os valores guardados antes de repetir.");
  if (!res.ok || !body?.ok) throw new Error(body?.error || "Não foi possível guardar os valores.");
  return body;
}


/** Explicit preview only. No polling, extra cache or parallel diagnosis. */
export async function fetchFinanceiroRuleImpact(scope:PriceRuleImpactScope,expectedUpdatedAt:string|null) {
  const epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision();
  if(getSetupStateAuthScope()===null)return null;
  const query=new URLSearchParams({escola_id:scope.escolaId,ano_letivo:String(scope.year),session_id:scope.sessionId,impact_rule_id:scope.ruleId,expected_updated_at:expectedUpdatedAt??""});
  const res=await fetch("/api/financeiro/tabelas?"+query,{cache:"no-store"});
  const body=await res.json().catch(()=>null);
  if(epoch!==getSetupStateAuthEpoch()||revision!==getSetupStateRevision())return null;
  return res.ok?parsePriceRuleImpact(body,scope):null;
}

export async function fetchFinanceiroNewRuleImpact(scope:NewPriceRuleImpactScope){
  const epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision();
  if(getSetupStateAuthScope()===null)return null;
  const query=new URLSearchParams({escola_id:scope.escolaId,ano_letivo:String(scope.year),session_id:scope.sessionId,
    impact_new_rule:"1",curso_id:scope.cursoId??"",classe_id:scope.classeId??""});
  const res=await fetch("/api/financeiro/tabelas?"+query,{cache:"no-store"});
  const body=await res.json().catch(()=>null);
  if(epoch!==getSetupStateAuthEpoch()||revision!==getSetupStateRevision())return null;
  return res.ok?parseNewPriceRuleImpact(body,scope):null;
}

export async function fetchTuitionDuePolicy(school:string,session:string,year:number){
  const epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision();
  if(getSetupStateAuthScope()===null)return null;
  const query=new URLSearchParams({escola_id:school,session_id:session,ano_letivo:String(year),collection_policy:"1"});
  const response=await fetch("/api/financeiro/tabelas?"+query,{cache:"no-store"});
  const body=await response.json().catch(()=>null);
  return response.ok&&epoch===getSetupStateAuthEpoch()&&revision===getSetupStateRevision()?parseTuitionDuePolicy(body,school,session,year):null;
}

/** Complete annual catalogue for a CAS operation. Bind every page to the
 * initiating actor and revision; incomplete or repeated pages fail closed. */
export async function fetchCompleteFinanceiroPriceRows<T extends {id:string;ano_letivo:number}>(school:string,year:number):Promise<T[]>{
  const epoch=getSetupStateAuthEpoch(),revision=getSetupStateRevision();
  const rows:T[]=[];const seen=new Set<string>();
  let page:number|null=0;
  while(page!==null){
    if(page>1000||epoch!==getSetupStateAuthEpoch()||revision!==getSetupStateRevision()||getSetupStateAuthScope()===null)throw new Error("O preçário mudou. Actualize antes de continuar.");
    const query=new URLSearchParams({escola_id:school,ano_letivo:String(year),page:String(page)});
    const response=await fetch("/api/financeiro/tabelas?"+query,{cache:"no-store"});
    const result=await response.json().catch(()=>null);
    if(epoch!==getSetupStateAuthEpoch()||revision!==getSetupStateRevision()||!response.ok||result?.ok!==true||!Array.isArray(result.items)||result.items.length>50||
       (result.next_page!==null&&(result.next_page!==page+1||result.items.length!==50)))throw new Error("Não foi possível consultar o preçário completo.");
    for(const row of result.items){
      if(!row||typeof row.id!=="string"||row.escola_id!==school||row.ano_letivo!==year||seen.has(row.id))throw new Error("O preçário mudou. Actualize antes de continuar.");
      seen.add(row.id);rows.push(row as T);
    }
    page=result.next_page;
  }
  return rows;
}
