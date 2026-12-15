export type TuitionDuePolicy={commonDay:number|null;active:boolean};
export function validDueDay(value:unknown):value is number {
  return typeof value==="number"&&Number.isInteger(value)&&value>=1&&value<=28;
}
export function parseTuitionDuePolicy(value:unknown,school:string,session:string,year:number):TuitionDuePolicy|null {
  if(!value||typeof value!=="object")return null;
  const row=value as Record<string,unknown>;
  if(row.ok!==true||row.escola_id!==school||row.session_id!==session||row.ano_letivo!==year||
     typeof row.active!=="boolean"||(row.common_day!==null&&!validDueDay(row.common_day)))return null;
  return {commonDay:row.common_day as number|null,active:row.active};
}
export function uniformDueDay(rows:readonly {dia_vencimento:number|null}[]):number|null {
  if(!rows.length||!validDueDay(rows[0].dia_vencimento))return null;
  const day=rows[0].dia_vencimento;
  return rows.every(row=>row.dia_vencimento===day)?day:null;
}
export type ExplicitPriceScope={mode:"school"|"course"|"class";curso:string;classe:string};
export function priceScopeComplete(scope:ExplicitPriceScope):boolean {
  return scope.mode==="school"?!scope.curso&&!scope.classe:scope.mode==="course"?!!scope.curso&&!scope.classe:!!scope.classe;
}
