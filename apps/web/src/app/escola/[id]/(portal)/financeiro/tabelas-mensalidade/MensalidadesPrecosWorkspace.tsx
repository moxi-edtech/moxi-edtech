"use client";
import { useState } from "react";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import PropinasPrecosClient from "@/components/financeiro/PropinasPrecosClient";
import CatalogoTaxasClient from "@/components/financeiro/CatalogoTaxasClient";
import { GerarMensalidadesModal } from "@/components/financeiro/GerarMensalidadesModal";

export default function MensalidadesPrecosWorkspace({ escolaId, initialView = "mensalidades", canManageCatalog = false }: { escolaId: string | null; initialView?: "mensalidades" | "precos" | "catalogo"; canManageCatalog?: boolean }) {
  const [view,setView]=useState(initialView==="catalogo"&&canManageCatalog?"catalogo":"precos");
  const [visited,setVisited]=useState({precos:view==="precos",catalogo:view==="catalogo"});
  const changeView=(next:"precos"|"catalogo")=>{setVisited(old=>({...old,[next]:true}));setView(next);};
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold text-klasse-green dark:text-foreground md:text-3xl">Taxas e propinas</h1>
        <p className="mt-1 text-sm text-muted-foreground">Defina os valores e as condições de cobrança da escola.</p></div>
        {escolaId&&view==="precos"&&<GerarMensalidadesModal escolaId={escolaId}/>}
      </header>
      {canManageCatalog&&<nav aria-label="Taxas e propinas" className="flex flex-wrap gap-2 border-b border-border pb-3">
        {([{id:"precos",label:"Propinas e matrículas"},{id:"catalogo",label:"Serviços e documentos"}] as const).map(t=><button key={t.id} type="button" aria-pressed={view===t.id} onClick={()=>changeView(t.id)} className={`rounded-xl border px-4 py-2 text-sm font-medium ${view===t.id?"border-klasse-gold/40 bg-klasse-gold/10 text-foreground":"border-border bg-card text-muted-foreground"}`}>{t.label}</button>)}
      </nav>}
      {!escolaId ? <p role="alert">Não foi possível identificar a escola.</p> : <>
        <div hidden={view!=="precos"}>{visited.precos&&<PropinasPrecosClient key={escolaId} escolaId={escolaId} initialTab={initialView==="precos"?"matriculas":"propinas"}/>}</div>
        {canManageCatalog&&visited.catalogo&&<div hidden={view!=="catalogo"}><CatalogoTaxasClient key={escolaId} escolaId={escolaId}/></div>}
      </>}
    </div>
  );
}
