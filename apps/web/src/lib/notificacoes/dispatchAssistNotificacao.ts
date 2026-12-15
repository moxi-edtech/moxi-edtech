import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { signalCommittedPushNotifications } from "./signalCommittedPushNotifications";

type AssignmentTarget = "financeiro" | "secretaria" | "direcao";
type AssignmentResult = {ok:true;notified:number;target:AssignmentTarget;event_id:string|null};
export async function dispatchAssistNotificacao({supabase,escolaId,code,anoLetivoId}:{
  supabase:SupabaseClient<Database>;escolaId:string;code:string;anoLetivoId:string;
}){
  // Only one database mutation. No service-role client, no arbitrary recipients.
  const {data,error}=await (supabase as any).rpc("assign_school_assist_finding",{
    p_escola_id:escolaId,p_session_id:anoLetivoId,p_code:code,
  });
  if(error)return {ok:false as const,code:String(error.code??"UNAVAILABLE")};
  const r=data as AssignmentResult|null;
  if(!r||r.ok!==true||!Number.isSafeInteger(r.notified)||r.notified<0||
    !["financeiro","secretaria","direcao"].includes(r.target)||
    (r.notified>0?(typeof r.event_id!=="string"||!r.event_id):r.event_id!==null)){
    return {ok:false as const,code:"INVALID_RESULT"};
  }
  // Best-effort existing push fast path, only AFTER the event+rows committed.
  if(r.event_id)await signalCommittedPushNotifications({escolaId,eventoId:r.event_id});
  return {ok:true as const,notified:r.notified,target:r.target};
}
