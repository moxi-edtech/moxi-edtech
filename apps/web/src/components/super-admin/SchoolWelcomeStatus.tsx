"use client";
import { useCallback,useEffect,useMemo,useState } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Card,CardHeader,CardTitle,CardContent } from "@/components/ui/Card";
import { createClient } from "@/lib/supabaseClient";

type Item={id:string;status:string;recipient:string;attempts:number;created_at:string;processed_at:string|null;next_attempt_at:string|null;retryable:boolean;needs_review:boolean};
const labels:Record<string,string>={pending:"Aguardando envio",processing:"A enviar",sent:"Aceite pelo serviço de e-mail",failed:"Falha · nova tentativa prevista",dead:"Revisão necessária"};
export default function SchoolWelcomeStatus({schoolId}:{schoolId:string}){
 const supabase=useMemo(()=>createClient(),[]);
 const [rows,setRows]=useState<Item[]|null>(null);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState(false);
 const refresh=useCallback(async()=>{
   setLoading(true);setError(false);
   try{const r=await (supabase as any).rpc("school_welcome_status",{p_school:schoolId});if(r.error||!Array.isArray(r.data))throw Error("status");setRows(r.data);}
   catch{setRows(null);setError(true);}finally{setLoading(false);}
 },[schoolId,supabase]);
 useEffect(()=>{void refresh();},[refresh]);
 async function retry(id:string){
   if(busy)return;
   setBusy(id);
   try{const r=await (supabase as any).rpc("school_welcome_retry",{p_school:schoolId,p_event:id});if(r.error||r.data!==true)throw Error("retry");toast.success("E-mail colocado novamente na fila.");await refresh();}
   catch{toast.error("Não foi possível repetir o envio em segurança. Actualize e consulte o estado.");await refresh();}
   finally{setBusy(null);}
 }
 const date=(value:string|null)=>value?new Date(value).toLocaleString("pt-AO",{timeZone:"Africa/Luanda"}):"—";
 return <Card className="rounded-xl border-border shadow-sm"><CardHeader className="flex flex-row items-center justify-between gap-2"><CardTitle className="flex items-center gap-2 text-base"><Mail className="h-5 w-5 text-klasse-green"/> E-mail de boas-vindas</CardTitle><Button size="sm" variant="outline" disabled={loading||!!busy} onClick={refresh}><RefreshCw className="h-4 w-4 mr-1"/> Actualizar</Button></CardHeader><CardContent className="space-y-3 text-sm">
 {loading&&!rows?<p role="status" className="text-muted-foreground">A carregar…</p>:error?<p role="alert">Não foi possível consultar o envio.</p>:rows?.length===0?<p className="text-muted-foreground">Nenhum envio registado no novo fluxo. Os acessos existentes não serão reenviados automaticamente.</p>:rows?.map(r=><div key={r.id} className="rounded-xl border border-border p-3 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><p className="break-all font-medium">{r.recipient}</p><span className="rounded-full bg-muted px-3 py-1 text-xs">{r.needs_review?"Revisão necessária":labels[r.status]??"Por confirmar"}</span></div><p className="text-xs text-muted-foreground">{r.attempts} tentativa(s) · Registado {date(r.created_at)}{r.processed_at?" · Aceite "+date(r.processed_at):""}</p>{r.status==="sent"&&<p className="text-xs text-muted-foreground">Aceitação pelo fornecedor não confirma leitura ou entrega na caixa de entrada.</p>}{r.needs_review&&<p className="text-xs text-muted-foreground">Confirme o destinatário e o histórico no fornecedor antes de repetir. O envio automático está bloqueado.</p>}{r.retryable&&<Button size="sm" tone="gold" disabled={!!busy||loading} onClick={()=>retry(r.id)}>Reenviar e-mail</Button>}</div>)}
 <p className="text-xs text-muted-foreground">O administrador define a sua senha através da recuperação de acesso. Nenhuma senha é guardada na fila.</p></CardContent></Card>;
}
