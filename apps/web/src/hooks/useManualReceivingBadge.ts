"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabaseClient";
import { getManualReceivingCount } from "@/features/financeiro/actions";

export function useManualReceivingBadge(school: string | null, user: string | null, enabled: boolean) {
  const scope=enabled&&school&&user?user+":"+school:null;
  const [state,setState]=useState<{scope:string;count:number;schoolId:string}|null>(null);
  useEffect(()=>{
    if(!scope||!school)return;
    let live=false,lastRefresh=0,disposed=false, running=false, pending=false, canonicalId:string|null=null, lastCount:number|null=null, failures=0, retryAfter=0;
    let client:ReturnType<typeof createClient>|null=null;
    let channel:ReturnType<ReturnType<typeof createClient>["channel"]>|null=null;
    let timer:ReturnType<typeof setTimeout>|null=null;
    const signal=()=>{if(canonicalId)window.dispatchEvent(new CustomEvent("klasse:manual-receivings-signal",{detail:canonicalId}));};
    const schedule=()=>{if(disposed)return;if(timer)clearTimeout(timer);timer=setTimeout(()=>void refresh(),500);};
    function markUnavailable(){
      failures++;
      retryAfter=Date.now()+Math.min(300000,60000*2**Math.min(failures-1,3));
      lastCount=null;
      if(!disposed)setState(null);
    }
    async function refresh(){
      if(disposed||document.visibilityState!=="visible"||!navigator.onLine||Date.now()<retryAfter)return;
      if(running){pending=true;return;}
      running=true;
      try{
        const result=await getManualReceivingCount(school!);
        if(disposed)return;
        if(result.count===null){markUnavailable();return;}
        failures=0;retryAfter=0;
        if(lastCount!==null&&lastCount!==result.count)signal();
        lastCount=result.count;lastRefresh=Date.now();
        setState({scope:scope!,count:result.count,schoolId:result.schoolId});
        if(!canonicalId){
          canonicalId=result.schoolId;
          if(process.env.NEXT_PUBLIC_SUPABASE_REALTIME_ENABLED!=="false"){
            try{
              client=createClient();
              channel=client.channel("manual-receivings-"+canonicalId).on("postgres_changes",{event:"INSERT",schema:"public",table:"admin_activity_events",filter:"escola_id=eq."+canonicalId},payload=>{
                if(disposed)return;
                const event=payload.new as {event_type?:string};
                if(event.event_type==="COMPROVATIVO_RECEBIDO"||event.event_type==="COMPROVATIVO_PROCESSADO"){signal();schedule();}
              }).subscribe(status=>{live=status==="SUBSCRIBED";});
            }catch{ /* bounded polling remains active */ }
          }
        }
      }catch{if(!disposed)markUnavailable();}
      finally{running=false;if(pending&&!disposed){pending=false;schedule();}}
    }
    const local=(event:Event)=>{if((event as CustomEvent<string>).detail===canonicalId)schedule();};
    const focus=()=>void refresh();
    window.addEventListener("klasse:manual-receivings",local);
    window.addEventListener("focus",focus);
    document.addEventListener("visibilitychange",focus);
    const interval=window.setInterval(()=>{if(!live||Date.now()-lastRefresh>=180000)focus();},60000);
    void refresh();
    return()=>{disposed=true;window.clearInterval(interval);if(timer)clearTimeout(timer);window.removeEventListener("klasse:manual-receivings",local);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);if(client&&channel)void client.removeChannel(channel);};
  },[scope,school]);
  return scope&&state?.scope===scope?state:null;
}
