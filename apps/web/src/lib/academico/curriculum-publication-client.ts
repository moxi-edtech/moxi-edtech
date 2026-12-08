import { invalidateSetupStateCache } from "../setupStateClient";
export async function publishCurriculum(escolaId:string,body:Record<string,unknown>,idempotencyKey:string) {
  const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":idempotencyKey},body:JSON.stringify(body)});
  const json=await res.json().catch(()=>null);
  if(res.ok&&json?.ok)invalidateSetupStateCache(escolaId);
  return {res,json};
}
