/** Decode only the aggregate from the existing canonical annual rule reader.
 * Zero enrolments is a fact only when the scoped response is complete. */
export type PriceRuleImpactScope={escolaId:string;sessionId:string;year:number;ruleId:string};
export type PriceRuleImpact={coveredPairs:number;coveredClasses:number;activeEnrollments:number};
export function parsePriceRuleImpact(value:unknown,scope:PriceRuleImpactScope):PriceRuleImpact|null {
  if(!value||typeof value!=="object")return null;
  const v=value as Record<string,unknown>;
  if(v.ok!==true||v.escola_id!==scope.escolaId||v.session_id!==scope.sessionId||
      v.ano_letivo!==scope.year||v.rule_id!==scope.ruleId)return null;
  const [pairs,classes,enrollments]=[v.covered_pairs,v.covered_classes,v.active_enrollments];
  if(typeof pairs!=="number"||typeof classes!=="number"||typeof enrollments!=="number"||
      !Number.isSafeInteger(pairs)||!Number.isSafeInteger(classes)||!Number.isSafeInteger(enrollments)||
      pairs<1||classes<1||classes>pairs||enrollments<0)return null;
  return {coveredPairs:pairs,coveredClasses:classes,activeEnrollments:enrollments};
}

export type NewPriceRuleImpactScope={escolaId:string;sessionId:string;year:number;cursoId:string|null;classeId:string|null};
export function parseNewPriceRuleImpact(value:unknown,scope:NewPriceRuleImpactScope):PriceRuleImpact|null{
  if(!value||typeof value!=="object")return null;
  const v=value as Record<string,unknown>;
  if(v.ok!==true||v.escola_id!==scope.escolaId||v.session_id!==scope.sessionId||v.ano_letivo!==scope.year||
    v.curso_id!==scope.cursoId||v.classe_id!==scope.classeId)return null;
  const [pairs,classes,enrollments]=[v.covered_pairs,v.covered_classes,v.active_enrollments];
  if(typeof pairs!=="number"||typeof classes!=="number"||typeof enrollments!=="number"||
    ![pairs,classes,enrollments].every(Number.isSafeInteger)||pairs<0||classes<0||classes>pairs||enrollments<0||
    (pairs===0&&(classes!==0||enrollments!==0))||(pairs>0&&classes===0))return null;
  return {coveredPairs:pairs,coveredClasses:classes,activeEnrollments:enrollments};
}
