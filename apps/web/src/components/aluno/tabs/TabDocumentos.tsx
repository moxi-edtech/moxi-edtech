'use client';
import { PortalPullToRefresh } from "@/components/portal/ui/PortalPullToRefresh";


import { usePortalDrawerGuard, PortalFrameActiveContext, usePortalResourceRevalidation, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { useContext, useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { usePortalLatestRead } from "@/components/portal/ui/usePortalLatestRead";
import { FileText, Download, Clock, Upload, ChevronRight, History, Plus } from "lucide-react";
import { PortalEmptyState } from "@/components/portal/ui/PortalEmptyState";
import { PortalLoadingState } from "@/components/portal/ui/PortalLoadingState";
import { PortalStatus } from "@/components/portal/ui/PortalStatus";
import { PortalAction } from "@/components/portal/ui/PortalAction";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { BOLETIM_SERVICE_CODE } from "@/lib/aluno/boletimAccess";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { formatKwanza } from "@/lib/formatters";
import { documentPaymentLabel, documentRequestLabel, type DocumentPaymentState, type DocumentRequestHistoryItem } from "@/lib/aluno/document-lifecycle";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";
import { DocumentProgressTimeline } from "@/components/aluno/documentos/DocumentProgressTimeline";
import { StudentProofHistory } from "@/components/aluno/financeiro-portal/StudentProofHistory";
import { ServicePaymentDrawer } from "../layout/ServicePaymentDrawer";

type DocumentoStatus = 'available' | 'pending_payment' | 'pending' | 'blocked' | 'granted' | 'canceled' | 'rejected';
function documentNotice(doc: { status: DocumentoStatus; reject_reason?: string | null; pagamento_intent_id?: string | null; pagamento_estado?: DocumentPaymentState; valor: number; codigo: string }) {
  switch (doc.status) {
    case "available": return { title: "Disponível para solicitar", message: doc.valor > 0 ? "Solicita o documento e envia o comprovativo para continuar." : "Podes solicitar este documento gratuitamente." };
    case "pending_payment": return { title: "Solicitação realizada", message: "O pedido foi criado. Envia o comprovativo para a secretaria validar o pagamento." };
    case "pending": return doc.pagamento_estado === "confirmed" ? { title: "Pagamento confirmado", message: "O pagamento foi confirmado. Aguarda a disponibilização do documento." } : doc.pagamento_estado === "processing" ? { title: "Pagamento em processamento", message: "Aguarda a confirmação do pagamento." } : doc.pagamento_estado === "proof_review" ? { title: "Comprovativo recebido", message: "A aguardar validação da escola." } : {title:"Pedido em análise",message:"A aguardar resposta da secretaria."};
    case "blocked": return { title: "Solicitação recebida", message: "Aguardando análise pela secretaria. Consulta aqui as atualizações do pedido." };
    case "rejected": return { title: "Pedido rejeitado", message: doc.reject_reason?.trim() || (doc.pagamento_intent_id ? "Reenvia o comprovativo." : "Volta a solicitar o documento.") };
    case "granted": return { title: "Documento disponível", message: DIGITAL_DOCUMENT_CODES.has(doc.codigo) ? "Disponível para descarregar ou imprimir." : "Consulta as orientações da secretaria para receber o documento." };
    case "canceled": return { title: "Solicitação cancelada", message: "Este pedido foi cancelado. Contacta a secretaria se precisares de ajuda." };
    default: return { title: "Estado por confirmar", message: "Consulta novamente o estado do pedido." };
  }
}


interface DocumentoCatalogo {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  valor: number;
  status: DocumentoStatus;
  pedido_id: string | null;
  pagamento_intent_id?: string | null;
  pagamento_estado?: DocumentPaymentState;
  pagamento_confirmado_em?: string | null;
  solicitado_em?: string | null;
  comprovativo_enviado_em?: string | null;
  pode_emitir?: boolean;
  exige_pagamento_antes_de_liberar: boolean;
  reject_reason?: string | null;
  pagamento_configurado?: boolean;
  indisponivel_motivo?: string | null;
}

const DIGITAL_DOCUMENT_CODES = new Set([
  'DOC_DECLARACAO_FREQUENCIA',
  'DOC_DECLARACAO_NOTAS',
  BOLETIM_SERVICE_CODE,
  'DOC_COMPROVANTE_MATRICULA',
  'DOC_CARTAO_ESTUDANTE',
  'DOC_FICHA_INSCRICAO',
  'DOC_HISTORICO_ESCOLAR',
  'DOC_CERTIFICADO_HABILITACOES',
]);

export function TabDocumentos({ embedded = false, active = true, focusServiceCode = null, onOpenNotas, onOpenNotices }: { embedded?: boolean; active?: boolean; focusServiceCode?: string | null; onOpenNotas?: () => void; onOpenNotices?: () => void } = {}) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const escolaSlug = getEscolaParamFromPath(pathname);
  const { error, success } = useToast();
  const studentId = searchParams?.get("aluno") ?? null;
  const rawServiceCode = searchParams?.get("servico") ?? null;
  // Deep links legados continuam a abrir o único boletim, sem iniciar nova cobrança antiga.
  const requestedService = focusServiceCode ?? rawServiceCode;
  const serviceCode = requestedService;
  const academicYearId = searchParams?.get("ano_letivo_id") ?? null;
  const queryParams = new URLSearchParams();
  if (studentId) queryParams.set("studentId", studentId);
  if (academicYearId) queryParams.set("ano_letivo_id", academicYearId);
  const query = queryParams.toString() ? `?${queryParams.toString()}` : "";

  const [issuedLink,setIssuedLink]=useState<{scope:string;url:string;name:string}|null>(null);
  const operationLock=useRef(false);
  const currentScope=useRef(query);
  useLayoutEffect(()=>{currentScope.current=query},[query]);
  const [loading, setLoading] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocumentoCatalogo[]>([]);
  const [history, setHistory] = useState<DocumentRequestHistoryItem[]>([]);
  const [section,setSection]=useState<"requests"|"services">(serviceCode?"services":"requests");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLimit,setHistoryLimit] = useState(10);
  const [progressId,setProgressId]=useState<string|null>(null);
  const [loadedScope,setLoadedScope]=useState<string|null>(null);
  const progressDoc=loadedScope===query?docs.find(doc=>doc.id===progressId):undefined;
  const [dadosPagamento, setDadosPagamento] = useState<{ iban?: string; banco?: string; titular_conta?: string; kwik_chave?: string } | null>(null);
  const [fetching, setFetching] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  
  // Modal state
  const [selectedDoc, setSelectedDoc] = useState<DocumentoCatalogo | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const frameActive = useContext(PortalFrameActiveContext);
  const navigation = usePortalDrawerNavigation();
  const read = navigation?.read;
  const catalogSequence = useRef(0);
  const { begin, cancel, isCurrent, finish } = usePortalLatestRead();
  const [catalogReading, setCatalogReading] = useState(false);
  usePortalDrawerGuard(false, loading !== null);
  const documentGroup = (status: DocumentoStatus) =>
    ["pending_payment", "pending", "blocked", "rejected"].includes(status) ? 0 : status === "granted" ? 2 : status === "canceled" ? 3 : 1;
  const visibleDocs = (loadedScope===query?docs:[]).slice().sort((a, b) => documentGroup(a.status) - documentGroup(b.status));

  const catalogPending = useRef(0);
  const fetchCatalogo = useCallback(async (quiet = false, fresh = true) => {
    const controller = begin();
    if (!controller) return false;
    setCatalogReading(true);
    catalogPending.current += 1;
    const sequence = ++catalogSequence.current;
    setCatalogError(null);
    if (!quiet) setFetching(true);
    try {
      const res = await (read ? read(`/api/aluno/documentos/catalogo${query}`, { fresh, signal: controller.signal }) : fetch(`/api/aluno/documentos/catalogo${query}`, { cache: "no-store", signal: controller.signal }));
      const json = await res.json();
      if (sequence !== catalogSequence.current || !isCurrent(controller)) return false;
      if (!res.ok || !json.ok) throw new Error(json.error || "Não foi possível carregar a Secretaria Digital.");
      setDocs(json.documentos ?? []);
      setLoadedScope(query);
      setHistory(json.historico ?? []);
      setDadosPagamento(json.dados_pagamento ?? null);
      return true;
    } catch (err) {
      if (sequence !== catalogSequence.current || !isCurrent(controller)) return false;
      if (!quiet) { setDocs([]); setHistory([]); }
      setCatalogError(err instanceof Error ? err.message : "Não foi possível carregar os serviços.");
      return false;
    } finally {
      catalogPending.current -= 1;
      if (sequence === catalogSequence.current && finish(controller)) { setFetching(false); setCatalogReading(false); }
    }
  }, [query, read, begin, isCurrent, finish]);

  useEffect(() => {
    setDocs([]); setLoadedScope(null); setIssuedLink(null);
    setHistory([]); setHistoryOpen(false); setHistoryLimit(10); setProgressId(null);
    setSelectedDoc(null);
    setShowDrawer(false);
    void fetchCatalogo(false, false);
    return () => { catalogSequence.current += 1; cancel(); };
  }, [fetchCatalogo, cancel]);

  useEffect(()=>{setSection(serviceCode?"services":"requests");setProgressId(null);},[query,serviceCode]);
  const focusedKey=useRef<string|null>(null);
  useEffect(()=>{
    if(!serviceCode){focusedKey.current=null;return;}
    if(!active||loadedScope!==query||catalogError)return;
    const key=JSON.stringify([query,serviceCode]);
    if(focusedKey.current===key)return;
    focusedKey.current=key;
    const doc=docs.find(item=>item.codigo===serviceCode);
    if(doc){setSection(doc.status==="available"?"services":"requests");setProgressId(doc.id);}
  },[active,serviceCode,query,loadedScope,catalogError,docs]);

  usePortalResourceRevalidation("/api/aluno/documentos/catalogo", () => { void fetchCatalogo(true, false); }, catalogReading || loading !== null || !active || showDrawer);

  const hasPending = docs.some((item) => item.status === "pending" || item.status === "blocked" || item.status === "pending_payment");
  useEffect(() => {
    if (!hasPending || !frameActive || !active || showDrawer || loading !== null) return;
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const schedule = () => {
      if (stopped || document.hidden) return;
      timer = setTimeout(() => { timer = undefined; void refresh(); },
        Math.min(30_000 * 2 ** failures, 300_000));
    };
    const refresh = async () => {
      if (stopped || document.hidden || inFlight) return;
      if (catalogPending.current > 0) { schedule(); return; }
      inFlight = true;
      try {
        const succeeded = await fetchCatalogo(true);
        failures = succeeded ? 0 : Math.min(failures + 1, 4);
      } catch {
        failures = Math.min(failures + 1, 4);
      } finally {
        inFlight = false;
        schedule();
      }
    };
    const onVisible = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    schedule();
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [active, frameActive, hasPending, fetchCatalogo, showDrawer, loading]);

  const handleAction = async (doc: DocumentoCatalogo) => {
    if(loadedScope!==query || catalogError || loading!==null || operationLock.current)return;
    if (navigation && (showDrawer || loading !== null)) return;
    if (doc.pagamento_configurado === false) {
      error("Documento indisponível", doc.indisponivel_motivo ?? "A secretaria precisa definir o valor antes de o aluno fazer o pagamento.");
      return;
    }
    if (doc.status === 'granted') {
      if (DIGITAL_DOCUMENT_CODES.has(doc.codigo)) handleDownload(doc);
      else {
         if (onOpenNotices) { onOpenNotices(); return; }
         const nav = new URLSearchParams();
         if (studentId) nav.set("aluno", studentId);
         if (academicYearId) nav.set("ano_letivo_id", academicYearId);
         router.push(buildPortalHref(escolaSlug, `/aluno/avisos${nav.size ? `?${nav.toString()}` : ""}`));
       }
    } else if (doc.status === 'rejected' && doc.pagamento_intent_id) {
      if (!doc.pagamento_intent_id) {
        error("Comprovativo não localizado", "Contacte a secretaria. Não solicite outro boletim nem pague novamente.");
        return;
      }
      setSelectedDoc(doc);
      setShowDrawer(true);
    } else if (doc.status === 'available' || doc.status === 'rejected') {
      handleRequest(doc);
    } else if (doc.status === 'pending_payment') {
      if (!doc.pagamento_intent_id) {
        error("Pagamento não localizado", "Actualize o estado do pedido ou contacte a secretaria. Não faça outro pagamento.");
        return;
      }
      setSelectedDoc(doc);
      setShowDrawer(true);
    } else if (doc.status === 'pending' || doc.status === 'blocked') {
      setProgressId(doc.id);
      void fetchCatalogo(true);
    }
  };

  const handleRequest = async (doc: DocumentoCatalogo) => {
    if(operationLock.current)return;
    operationLock.current=true;
    setLoading(doc.codigo);
    try {
      const res = await fetch(`/api/aluno/documentos/solicitar${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: doc.codigo, ...(studentId ? { studentId } : {}), ...(academicYearId ? { ano_letivo_id: academicYearId } : {}) })
      });
      
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Falha ao solicitar documento');
      if(currentScope.current!==query)return;
      navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas");
      
      if (json.pagamento_id) {
        setSelectedDoc({ ...doc, pagamento_intent_id: json.pagamento_id });
        setShowDrawer(true);
      } else if (json.status === 'granted') {
        success("Documento disponível", "Já podes consultar o documento.");
      } else if (json.status === 'blocked') {
        success("Solicitação realizada", "Aguardando aprovação pela secretaria.");
      } else {
        success("Solicitação realizada", "O pedido foi recebido. Acompanha o estado nesta página.");
      }
      
      setSection("requests");
      void fetchCatalogo(true);
    } catch (err: unknown) {
      error("Erro na solicitação", err instanceof Error ? err.message : "Não foi possível processar o pedido.");
    } finally {
      operationLock.current=false;
      setLoading(null);
    }
  };

  const handleDownload = async (doc: DocumentoCatalogo) => {
    if(operationLock.current)return;
    operationLock.current=true;
    setLoading(doc.codigo);
    try {
      const isBoletim = doc.codigo === BOLETIM_SERVICE_CODE;
      if (isBoletim) {
        const res = await fetch(`/api/aluno/boletim/pdf${query}`, { cache: "no-store" });
        if (!res.ok) {
          const json = await res.json().catch(() => null) as { error?: string } | null;
          throw new Error(json?.error || "Não foi possível descarregar o boletim.");
        }
        const blob = await res.blob();
        if(currentScope.current!==query)return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "boletim_de_notas.pdf";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 3000);
      } else {
        const type = doc.codigo === 'DOC_CARTAO_ESTUDANTE' ? 'cartao' : doc.codigo === 'DOC_FICHA_INSCRICAO' ? 'ficha' : doc.codigo === 'DOC_HISTORICO_ESCOLAR' ? 'historico' : doc.codigo === 'DOC_CERTIFICADO_HABILITACOES' ? 'certificado' : 'declaracao';
        const res = await fetch(`/api/aluno/documentos/emitir${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type, serviceCode: doc.codigo, ...(studentId ? { studentId } : {}), ...(academicYearId ? { ano_letivo_id: academicYearId } : {}) })
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Falha ao emitir documento');
        if(currentScope.current!==query)return;
        if (typeof json.url !== "string") throw new Error("Documento indisponível.");
        const destination=new URL(json.url,window.location.origin);
        if(destination.origin!==window.location.origin)throw new Error("Endereço de documento inválido.");
        setIssuedLink({scope:query,url:destination.href,name:doc.nome});
      }
    } catch (err: unknown) {
      error("Erro no download", err instanceof Error ? err.message : "Não conseguimos obter o documento.");
      void fetchCatalogo(true);
    } finally {
      operationLock.current=false;
      setLoading(null);
    }
  };

  if (fetching || (loadedScope!==query && !catalogError)) return <PortalLoadingState label="A carregar documentos" rows={3} className="pb-4" />;

  return (
    <PortalPullToRefresh onRefresh={() => catalogPending.current ? undefined : fetchCatalogo(true)} busy={fetching} disabled={!active || showDrawer || Boolean(progressDoc) || loading !== null} className="min-w-0 space-y-4">
      <div hidden={Boolean(navigation&&(progressDoc||showDrawer))} className="space-y-4">
      {/* Cabeçalho */}
      {!embedded && <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Secretaria Digital</h1>
      </header>}

      {issuedLink?.scope===query&&<div className="rounded-xl border border-border bg-card p-3"><p className="text-sm font-semibold">{issuedLink.name}</p><a href={issuedLink.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline"><Download aria-hidden="true" className="h-4 w-4"/>Abrir documento</a></div>}
      {catalogError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground" role="alert">
          <p className="font-semibold">Não foi possível carregar os documentos.</p>
          <p className="mt-1 text-xs">{catalogError}</p>
          <PortalAction onClick={() => void fetchCatalogo()} variant="outline" className="mt-2">Tentar novamente</PortalAction>
        </div>
      ) : null}

      {!catalogError && <>
        <div role="group" aria-label="Secretaria Digital" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          <button type="button" aria-pressed={section==="requests"} onClick={()=>setSection("requests")} className={`min-h-11 rounded-xl text-sm font-semibold ${section==="requests"?"bg-card text-primary shadow-sm":"text-muted-foreground"}`}>Meus pedidos</button>
          <button type="button" aria-pressed={section==="services"} onClick={()=>setSection("services")} className={`min-h-11 rounded-xl text-sm font-semibold ${section==="services"?"bg-card text-primary shadow-sm":"text-muted-foreground"}`}>Serviços</button>
        </div>
        {section==="requests" ? <>
          {[
            {id:"active",label:"Em andamento",items:visibleDocs.filter(doc=>documentGroup(doc.status)===0)},
            {id:"ready",label:"Disponíveis",items:visibleDocs.filter(doc=>doc.status==="granted")},
            {id:"closed",label:"Encerrados",items:visibleDocs.filter(doc=>doc.status==="canceled")}
          ].map(group=>group.items.length>0&&<section key={group.id} className="space-y-2"><h2 className="text-xs font-semibold text-muted-foreground">{group.label}</h2><ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{group.items.map(doc=><li key={doc.id}><button type="button" aria-haspopup="dialog" disabled={loading!==null||showDrawer} onClick={()=>setProgressId(doc.id)} className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-primary"><FileText aria-hidden="true" className="h-4 w-4"/></span><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{doc.nome}</span><span className="mt-1 block"><StatusBadge status={doc.status} pagamento={doc.pagamento_estado}/></span></span><ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground"/></button></li>)}</ul></section>)}
          {!visibleDocs.some(doc=>doc.status!=="available")&&<PortalEmptyState icon={<FileText className="h-5 w-5"/>} title="Ainda não tens pedidos" description="Escolhe um serviço para solicitar um documento."/>}
          {history.length>0&&<section className="rounded-xl border border-border bg-card">
            <button type="button" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(v=>!v)} className="flex min-h-12 w-full items-center justify-between px-3 text-sm font-semibold"><span className="inline-flex items-center gap-2"><History aria-hidden="true" className="h-4 w-4"/>Histórico dos pedidos</span><ChevronRight aria-hidden="true" className={`h-4 w-4 text-muted-foreground ${historyOpen?"rotate-90":""}`}/></button>
            {historyOpen&&<div className="border-t border-border p-3"><ul className="divide-y divide-border" aria-label="Pedidos registados">{history.slice(0,historyLimit).map(item=><li key={item.id} className="py-3 text-sm"><p className="break-words font-semibold">{item.nome}</p><p className="text-xs text-muted-foreground">{new Date(item.solicitado_em).toLocaleDateString("pt-AO",{timeZone:"Africa/Luanda"})} · Protocolo {item.id.slice(0,8).toUpperCase()} · {documentRequestLabel(item.estado)}{item.pagamento!=="none"&&" · "+documentPaymentLabel(item.pagamento)}</p></li>)}</ul>{history.length>historyLimit&&<button type="button" onClick={()=>setHistoryLimit(v=>v+10)} className="min-h-11 text-sm font-semibold text-primary underline">Ver mais pedidos</button>}</div>}
          </section>}
          <PortalAction onClick={()=>setSection("services")} variant="primary" className="w-full"><Plus aria-hidden="true" className="h-4 w-4"/>Solicitar documento</PortalAction>
        </>:<>
          {visibleDocs.length===0?<PortalEmptyState icon={<FileText className="h-5 w-5"/>} title={serviceCode?"Serviço indisponível":"Sem documentos disponíveis"} description="Consulta outros serviços ou contacta a secretaria."/>:<ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{visibleDocs.map(doc=><li key={doc.id}><button type="button" aria-haspopup="dialog" disabled={loading!==null||showDrawer} onClick={()=>setProgressId(doc.id)} className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"><FileText aria-hidden="true" className="h-5 w-5 shrink-0 text-primary"/><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{doc.nome}</span><span className="text-xs text-muted-foreground">{doc.pagamento_configurado===false?"Indisponível":doc.status!=="available"?documentRequestLabel(doc.status):doc.valor>0?formatKwanza(doc.valor):"Gratuito"}</span></span><ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground"/></button></li>)}</ul>}
        </>}
      </>}
      </div>
      <PortalSheet open={Boolean(progressDoc)&&!showDrawer} onClose={()=>{if(loading===null)setProgressId(null)}} busy={loading!==null} inline={Boolean(navigation)} title={progressDoc?.nome??"Documento"} description={progressDoc?.status==="available"?"Serviço":"Estado do pedido"} size="expanded">
        {progressDoc && <div className="space-y-3">
          <div className="rounded-xl border border-border bg-card p-3 space-y-2"><StatusBadge status={progressDoc.status} pagamento={progressDoc.pagamento_estado}/>{progressDoc.descricao&&<p className="text-sm text-muted-foreground">{progressDoc.descricao}</p>}<p className="text-sm font-semibold">{progressDoc.pagamento_configurado===false?"Taxa indisponível":progressDoc.valor>0?formatKwanza(progressDoc.valor):"Gratuito"}</p><p className="text-sm text-muted-foreground">{progressDoc.pagamento_configurado===false?progressDoc.indisponivel_motivo??"Taxa ainda não disponível.":documentNotice(progressDoc).message}</p></div>
          {progressDoc.status!=="available"&&<DocumentProgressTimeline input={{requestId:progressDoc.pedido_id,requestStatus:progressDoc.status,paymentRequired:progressDoc.valor>0||progressDoc.exige_pagamento_antes_de_liberar,paymentStatus:progressDoc.pagamento_estado??"none",requestedAt:progressDoc.solicitado_em,proofSubmittedAt:progressDoc.comprovativo_enviado_em,confirmedAt:progressDoc.pagamento_confirmado_em,canIssue:progressDoc.pode_emitir===true&&DIGITAL_DOCUMENT_CODES.has(progressDoc.codigo)}}/>}
          {progressDoc.pedido_id&&<StudentProofHistory studentId={studentId} kind="service" obligationId={progressDoc.pedido_id}/>}
          {progressDoc.codigo===BOLETIM_SERVICE_CODE&&progressDoc.status==="granted"&&(onOpenNotas?<button type="button" onClick={()=>{setProgressId(null);onOpenNotas()}} className="min-h-11 text-sm font-semibold text-primary underline">Ver notas</button>:<Link href={buildPortalHref(escolaSlug, `/aluno/academico${studentId||academicYearId?`?${new URLSearchParams({...(studentId?{aluno:studentId}:{}),...(academicYearId?{ano_letivo_id:academicYearId}:{})})}`:""}`)} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline">Ver notas</Link>)}
          {progressDoc.pagamento_configurado!==false&&!["canceled","pending","blocked"].includes(progressDoc.status)&&<PortalAction disabled={loading!==null} onClick={()=>{const doc=progressDoc;setProgressId(null);void handleAction(doc)}} variant="primary" className="w-full" ariaLabel={`${progressDoc.status==="granted"?"Ver documento":progressDoc.status==="pending_payment"?"Pagar":progressDoc.status==="rejected"&&progressDoc.pagamento_intent_id?"Reenviar comprovativo":"Solicitar"}: ${progressDoc.nome}`}><ActionButton status={progressDoc.status} codigo={progressDoc.codigo} gratuito={progressDoc.valor<=0}/></PortalAction>}
        </div>}
      </PortalSheet>
      <ServicePaymentDrawer
        onPaid={() => { navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas"); success("Pagamento confirmado", "O pagamento foi registado. Vamos atualizar o estado do pedido."); void fetchCatalogo(true); }}
        open={showDrawer && loadedScope===query}
        onClose={() => setShowDrawer(false)}
        onSuccess={() => {
          navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas");
          success("Comprovativo enviado", "A aguardar validação da escola.");
          void fetchCatalogo(true);
        }}
        studentId={studentId}
        academicYearId={academicYearId}
        dadosPagamento={dadosPagamento}
        documento={selectedDoc ? {
          codigo: selectedDoc.codigo,
          nome: selectedDoc.nome,
          valor: selectedDoc.valor,
          intentId: selectedDoc.pagamento_intent_id,
          retry: selectedDoc.status === "rejected",
          rejectReason: selectedDoc.reject_reason
        } : null}
      />
    </PortalPullToRefresh>
  );
}

function StatusBadge({ status, pagamento }: { status: DocumentoStatus; pagamento?: DocumentPaymentState }) {
  const states: Record<DocumentoStatus, { label: string; tone: "neutral" | "pending" | "success" | "danger" }> = {
    available: { label: "Por solicitar", tone: "neutral" },
    pending_payment: { label: "Pagamento pendente", tone: "pending" },
    pending: { label: pagamento === "confirmed" ? "Em preparação" : pagamento === "proof_review" ? "Em verificação" : "Em análise", tone: "pending" },
    blocked: { label: "Em análise", tone: "pending" },
    granted: { label: "Documento disponível", tone: "success" },
    canceled: { label: "Cancelado", tone: "neutral" },
    rejected: { label: "Rejeitado", tone: "danger" },
  };
  const entry = states[status];
  return <PortalStatus tone={entry.tone}>{entry.label}</PortalStatus>;
}

function ActionButton({ status, codigo, gratuito }: { status: DocumentoStatus; codigo: string; gratuito: boolean }) {
  switch (status) {
    case "granted":
      return DIGITAL_DOCUMENT_CODES.has(codigo)
        ? <><Download aria-hidden="true" className="h-4 w-4" /> Descarregar</>
        : <>Ver instruções</>;
    case "pending_payment":
      return <><Upload aria-hidden="true" className="h-4 w-4" /> Pagar</>;
    case "pending":
      return <><Clock aria-hidden="true" className="h-4 w-4" /> Acompanhar</>;
    case "blocked":
      return <><Clock aria-hidden="true" className="h-4 w-4" /> Acompanhar</>;
    case "rejected":
      return <><Upload aria-hidden="true" className="h-4 w-4" /> Reenviar</>;
    default:
      return <>{gratuito ? "Solicitar grátis" : "Solicitar"} <ChevronRight aria-hidden="true" className="h-4 w-4" /></>;
  }
}
