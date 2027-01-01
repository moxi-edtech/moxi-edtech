"use client";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { buildContextualPortalHref } from "@/lib/navigation";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import PropinasPrecosClient from "@/components/financeiro/PropinasPrecosClient";
import DescontosAtrasosClient from "@/components/financeiro/DescontosAtrasosClient";
import CatalogoTaxasClient from "@/components/financeiro/CatalogoTaxasClient";
import { GerarMensalidadesModal } from "@/components/financeiro/GerarMensalidadesModal";

type Vista = "precos" | "catalogo" | "descontos";

export default function MensalidadesPrecosWorkspace({ escolaId, initialView = "mensalidades", initialCollectionTab = false, canManageCatalog = false, resolutionFocus, soGratuitas = false, initialSessionId, closeGuardRef }: { closeGuardRef?: MutableRefObject<(() => "busy" | "draft" | null) | null>; initialSessionId?: string | null; initialCollectionTab?: boolean; escolaId: string | null; initialView?: "mensalidades" | "precos" | "catalogo" | "descontos"; canManageCatalog?: boolean; soGratuitas?: boolean; resolutionFocus?: "inicio" | "gratuidade" }) {
  const params=useParams<{id:string}>();
  const pathname=usePathname();
  const returnHref=buildContextualPortalHref(params?.id ?? escolaId,"/admin/configuracoes/sistema",pathname);
  const [view,setView]=useState<Vista>(canManageCatalog&&(initialView==="catalogo"||initialView==="descontos")?initialView:"precos");
  const [visited,setVisited]=useState({precos:view==="precos",catalogo:view==="catalogo",descontos:view==="descontos"});
  const changeView=(next:Vista)=>{setVisited(old=>({...old,[next]:true}));setView(next);};
  const guardaCatalogo=useRef<(() => "busy" | "draft" | null) | null>(null);
  const guardaDescontos=useRef<(() => "busy" | "draft" | null) | null>(null);
  useEffect(()=>{
    if(!closeGuardRef)return;
    closeGuardRef.current=()=>{
      const estados=[guardaCatalogo.current?.(),guardaDescontos.current?.()];
      return estados.includes("busy")?"busy":estados.includes("draft")?"draft":null;
    };
    return()=>{closeGuardRef.current=null;};
  },[closeGuardRef]);
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      {resolutionFocus && <div className="space-y-2"><Link href={returnHref} onClick={()=>{invalidateSetupStateCache(escolaId ?? undefined);invalidateSetupStateCache(params?.id)}} className="text-sm font-medium text-muted-foreground underline">Voltar ao estado da escola</Link><p className="text-sm text-foreground">{resolutionFocus==="inicio"?"Seleccione uma classe, abra Actualizar propinas e indique o mês de início das cobranças. Reveja o impacto antes de confirmar.":"Confirme a gratuidade apenas nas ofertas efectivamente gratuitas."}</p></div>}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold text-klasse-green dark:text-foreground md:text-3xl">Taxas e propinas</h1>
        <p className="mt-1 text-sm text-muted-foreground">Defina os valores e as condições de cobrança da escola.</p></div>
        {escolaId&&view==="precos"&&initialSessionId==null&&<GerarMensalidadesModal escolaId={escolaId}/>}
      </header>
      {canManageCatalog&&<nav aria-label="Taxas e propinas" className="flex flex-wrap gap-2 border-b border-border pb-3">
        {([{id:"precos",label:"Propinas e matrículas"},{id:"catalogo",label:"Serviços e documentos"},{id:"descontos",label:"Descontos e atrasos"}] as const).map(t=><button key={t.id} type="button" aria-pressed={view===t.id} onClick={()=>changeView(t.id)} className={`rounded-xl border px-4 py-2 text-sm font-medium ${view===t.id?"border-klasse-gold/40 bg-klasse-gold/10 text-foreground":"border-border bg-card text-muted-foreground"}`}>{t.label}</button>)}
      </nav>}
      {!escolaId ? <p role="alert">Não foi possível identificar a escola.</p> : <>
        <div hidden={view!=="precos"}>{visited.precos&&<PropinasPrecosClient key={JSON.stringify([escolaId,initialSessionId])} escolaId={escolaId} canManagePrices={canManageCatalog} initialSessionId={initialSessionId} initialTab={resolutionFocus?"propinas":initialCollectionTab?"cobranca":initialView==="precos"?"matriculas":"propinas"} initialOnlyFreeReview={soGratuitas||resolutionFocus==="gratuidade"}/>}</div>
        {canManageCatalog&&visited.catalogo&&<div hidden={view!=="catalogo"}><CatalogoTaxasClient key={escolaId} escolaId={escolaId} closeGuardRef={guardaCatalogo}/></div>}
        {canManageCatalog&&visited.descontos&&<div hidden={view!=="descontos"}><DescontosAtrasosClient key={escolaId} escolaId={escolaId} closeGuardRef={guardaDescontos}/></div>}
      </>}
    </div>
  );
}
