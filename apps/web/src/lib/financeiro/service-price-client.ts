"use client";
import { getSetupStateAuthEpoch, invalidateSetupStateCache } from "@/lib/setupStateClient";
import { isServicePrice } from "./service-price";
export type ServicePriceTarget = { id: string; codigo: string; ativo: boolean; valor_base: number | null };
export function servicePricePayload(item: ServicePriceTarget, value: number) {
  if (!isServicePrice(value)) throw new Error("Preço inválido.");
  return { action: "update_price", id: item.id, codigo: item.codigo, ativo: item.ativo, expected_valor_base: item.valor_base, valor_base: value };
}
/** Both catalog and Radar use the same scoped price-only operation. */
export async function saveServicePrice<T extends ServicePriceTarget>(school: string, item: T, value: number): Promise<T> {
  const epoch = getSetupStateAuthEpoch();
  const res = await fetch(`/api/escola/${encodeURIComponent(school)}/admin/servicos`, {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(servicePricePayload(item,value))
  });
  const body = await res.json().catch(()=>null);
  if (epoch !== getSetupStateAuthEpoch()) throw new Error("Sessão alterada.");
  if (!res.ok || !body?.ok || body.item?.id !== item.id || body.item?.codigo !== item.codigo || body.item?.ativo !== item.ativo || Number(body.item?.valor_base) !== value) throw new Error(body?.error || "Não foi possível guardar o preço.");
  invalidateSetupStateCache(school);
  return body.item as T;
}
export async function readActiveServicePrice(school: string, code: string, expected: number | null): Promise<ServicePriceTarget> {
  const epoch = getSetupStateAuthEpoch();
  const res = await fetch(`/api/escola/${encodeURIComponent(school)}/admin/servicos?codigo=${encodeURIComponent(code)}`,{cache:"no-store"});
  const body = await res.json().catch(()=>null);
  if (epoch !== getSetupStateAuthEpoch()) throw new Error("Sessão alterada.");
  if (!res.ok || !body?.ok || !Array.isArray(body.items) || body.items.length !== 1) throw new Error("Serviço indisponível. Actualize o Radar.");
  const item = body.items[0];
  const current = item.valor_base == null ? null : Number(item.valor_base);
  if (item.codigo !== code || item.ativo !== true || typeof item.id !== "string" || current !== expected) throw new Error("O serviço mudou. Actualize o Radar antes de guardar.");
  return {id:item.id,codigo:code,ativo:true,valor_base:current};
}
