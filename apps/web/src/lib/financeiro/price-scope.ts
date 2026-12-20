// Same precedence as financeiro_resolver_preco_v1, used by bulk read-only views
// that already hold a complete, school/year-scoped list. Never fill missing
// fields from a less specific rule or pick arbitrarily among duplicates.
export type PriceScope={curso_id:string|null;classe_id:string|null};
export const priceScopeKey=(curso:string|null|undefined,classe:string|null|undefined)=>(curso??"")+"::"+(classe??"");
export function indexPriceScopes<T extends PriceScope>(rows:readonly T[]){
 const result=new Map<string,T>();
 for(const row of rows){
  const key=priceScopeKey(row.curso_id,row.classe_id);
  if(result.has(key))throw new Error("Existem regras de preço duplicadas neste ano lectivo.");
  result.set(key,row);
 }
 return result;
}
export function inheritedPrice<T>(index:ReadonlyMap<string,T>,curso:string|null|undefined,classe:string|null|undefined){
 return (classe?index.get(priceScopeKey(null,classe)):undefined)??(curso?index.get(priceScopeKey(curso,null)):undefined)??index.get(priceScopeKey(null,null));
}
export function choosePrice<T>(index:ReadonlyMap<string,T>,curso:string|null|undefined,classe:string|null|undefined){
 return index.get(priceScopeKey(curso,classe))??inheritedPrice(index,curso,classe);
}
