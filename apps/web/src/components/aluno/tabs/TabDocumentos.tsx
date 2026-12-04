'use client';
import { PortalPullToRefresh } from "@/components/portal/ui/PortalPullToRefresh";


import { usePortalDrawerGuard, PortalFrameActiveContext, usePortalResourceRevalidation, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { useContext, useState, useEffect, useCallback, useRef } from "react";
import { usePortalLatestRead } from "@/components/portal/ui/usePortalLatestRead";
import { FileText, Download, Loader2, Clock, Upload, ChevronRight, History } from "lucide-react";
import { PortalSurface } from "@/components/portal/ui/PortalSurface";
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
    case "pending": return doc.pagamento_estado === "confirmed" ? { title: "Pagamento confirmado", message: "O pagamento foi confirmado. Aguarda a disponibilização do documento." } : doc.pagamento_estado === "processing" ? { title: "Pagamento em processamento", message: "Aguarda a confirmação do pagamento." } : { title: "Comprovativo recebido", message: "A aguardar validação da escola." };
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

  const [loading, setLoading] = useState<string | null>(null);
  const [docs, setDocs] = useState<DocumentoCatalogo[]>([]);
  const [history, setHistory] = useState<DocumentRequestHistoryItem[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLimit,setHistoryLimit] = useState(10);
  const [progressId,setProgressId]=useState<string|null>(null);
  const progressDoc=docs.find(doc=>doc.id===progressId);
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
  const visibleDocs = docs.filter((doc) =>
    (!serviceCode || doc.codigo === serviceCode)
  ).sort((a, b) => documentGroup(a.status) - documentGroup(b.status));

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
    setDocs([]);
    setHistory([]); setHistoryOpen(false); setHistoryLimit(10); setProgressId(null);
    setSelectedDoc(null);
    setShowDrawer(false);
    void fetchCatalogo(false, false);
    return () => { catalogSequence.current += 1; cancel(); };
  }, [fetchCatalogo, cancel]);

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
    setLoading(doc.codigo);
    try {
      const res = await fetch(`/api/aluno/documentos/solicitar${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: doc.codigo, ...(studentId ? { studentId } : {}), ...(academicYearId ? { ano_letivo_id: academicYearId } : {}) })
      });
      
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Falha ao solicitar documento');
      navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas");
      
      if (json.pagamento_id) {
        setSelectedDoc({ ...doc, pagamento_intent_id: json.pagamento_id });
        setShowDrawer(true);
      } else if (json.status === 'granted') {
        success("Documento gratuito disponível", "O documento foi emitido e já pode ser descarregado.");
      } else if (json.status === 'blocked') {
        success("Solicitação realizada", "Aguardando aprovação pela secretaria.");
      } else {
        success("Solicitação realizada", "O pedido foi recebido. Acompanha o estado nesta página.");
      }
      
      void fetchCatalogo(true);
    } catch (err: unknown) {
      error("Erro na solicitação", err instanceof Error ? err.message : "Não foi possível processar o pedido.");
    } finally {
      setLoading(null);
    }
  };

  const handleDownload = async (doc: DocumentoCatalogo) => {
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
        if (json.url) window.open(json.url, '_blank', 'noopener,noreferrer');
      }
    } catch (err: unknown) {
      error("Erro no download", err instanceof Error ? err.message : "Não conseguimos obter o documento.");
      void fetchCatalogo(true);
    } finally {
      setLoading(null);
    }
  };

  if (fetching) return <PortalLoadingState label="A carregar documentos" rows={3} className="pb-4" />;

  return (
    <PortalPullToRefresh onRefresh={() => catalogPending.current ? undefined : fetchCatalogo(true)} busy={fetching} disabled={!active || showDrawer || loading !== null} className="min-w-0 space-y-5">
      {/* Cabeçalho */}
      {!embedded && <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Secretaria Digital</h1>
      </header>}

      {catalogError ? (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground" role="alert">
          <p className="font-semibold">Não foi possível carregar os documentos.</p>
          <p className="mt-1 text-xs">{catalogError}</p>
          <PortalAction onClick={() => void fetchCatalogo()} variant="outline" className="mt-2">Tentar novamente</PortalAction>
        </div>
      ) : null}

      {!catalogError && (visibleDocs.length === 0 ? (
        <PortalEmptyState
           icon={<FileText className="h-5 w-5" />}
           title={serviceCode ? "Serviço indisponível" : "Sem documentos disponíveis"}
           description={serviceCode ? "Consulta outros serviços ou contacta a secretaria." : "A secretaria ainda não publicou serviços de documentação."}
         />
      ) : (
        <div className="space-y-3">
          {visibleDocs.map((doc, index) => (
             <div key={doc.id} className="space-y-2">
             {(index === 0 || documentGroup(visibleDocs[index - 1].status) !== documentGroup(doc.status)) && <h2 className="pt-2 text-sm font-semibold text-primary">{["Pedidos em andamento", "Serviços disponíveis", "Documentos disponíveis", "Pedidos cancelados"][documentGroup(doc.status)]}</h2>}
             <PortalSurface key={doc.id} as="article" className="min-w-0 space-y-2 rounded-xl">
               <div className="flex min-w-0 items-start gap-3">
                 <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                   doc.status === "granted" ? "bg-emerald/10 text-emerald dark:text-emerald-300" :
                   doc.status === "pending_payment" ? "bg-amber/15 text-amber-700 dark:text-amber-300" :
                   doc.status === "pending" || doc.status === "blocked" ? "bg-amber/15 text-amber-700 dark:text-amber-300" :
                   doc.status === "rejected" ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" :
                   "bg-muted text-muted-foreground"
                 }`}>
                   <FileText aria-hidden="true" className="h-4 w-4" />
                 </div>
                 <div className="min-w-0 flex-1 space-y-1.5">
                   <div className="flex flex-wrap items-start gap-2">
                     <h3 className="min-w-0 break-words text-sm font-semibold leading-6 text-foreground sm:text-base">{doc.nome}</h3>
                     <span className="inline-flex max-w-full shrink-0 items-center rounded-full border border-border bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                       {doc.pagamento_configurado === false ? "Indisponível" : doc.valor > 0 ? formatKwanza(doc.valor) : "Gratuito"}
                     </span>
                   </div>
                   {doc.descricao && (
                     <p className="line-clamp-2 break-words text-sm leading-5 text-muted-foreground">{doc.descricao}</p>
                   )}
                   <div className="flex flex-wrap items-center gap-2">
                     {doc.pagamento_configurado !== false && <StatusBadge status={doc.status} pagamento={doc.pagamento_estado} />}
                     {doc.pagamento_estado === "confirmed" && <PortalStatus tone="success">Pagamento confirmado</PortalStatus>}
                     {doc.codigo === BOLETIM_SERVICE_CODE && doc.status === "granted" && (
                       onOpenNotas ? (
                         <button type="button" onClick={onOpenNotas} className="inline-flex min-h-11 items-center rounded-md px-1 text-sm font-semibold text-primary underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Ver notas</button>
                       ) : (
                         <Link href={buildPortalHref(escolaSlug, `/aluno/academico${studentId || academicYearId ? `?${new URLSearchParams({ ...(studentId ? { aluno: studentId } : {}), ...(academicYearId ? { ano_letivo_id: academicYearId } : {}) })}` : ""}`)} className="text-xs font-semibold text-primary underline">
                           Ver notas
                         </Link>
                       )
                     )}
                   </div>
                   {doc.pedido_id&& !["pending","blocked"].includes(doc.status)&&<button type="button" onClick={()=>setProgressId(doc.id)} className="min-h-11 text-sm font-semibold text-primary underline">Ver acompanhamento</button>}
                 </div>
               </div>
               <div className="flex min-w-0 items-center justify-start border-t border-border pt-2 sm:justify-end">
                 {loading === doc.codigo ? (
                   <span role="status" className="inline-flex h-11 items-center gap-2 text-sm text-muted-foreground">
                     <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> A processar
                   </span>
                 ) : doc.pagamento_configurado === false ? (
                   <p className="text-xs font-medium leading-5 text-amber-800">{doc.indisponivel_motivo ?? "Taxa ainda não disponível."}</p>
                 ) : doc.status === "canceled" ? <p className="text-xs text-muted-foreground">Pedido encerrado.</p> : (
                   <PortalAction onClick={() => void handleAction(doc)}
                      variant={["pending", "blocked"].includes(doc.status) ? "outline" : "primary"}
                      className="w-full sm:w-auto"
                      ariaLabel={`${doc.status === "granted" ? "Ver documento" : doc.status === "pending" ? "Acompanhar" : doc.status === "rejected" && doc.pagamento_intent_id ? "Reenviar comprovativo" : doc.status === "pending_payment" ? "Pagar" : "Solicitar"}: ${doc.nome}`}>
                      <ActionButton status={doc.status} codigo={doc.codigo} gratuito={doc.valor <= 0} />
                    </PortalAction>
                 )}
               </div>

              {doc.pagamento_configurado !== false && doc.status !== "available" && (
                <p className="text-xs leading-5 text-muted-foreground" role="status">
                  {documentNotice(doc).message}
                  {doc.pagamento_confirmado_em && <> · Confirmado em {new Date(doc.pagamento_confirmado_em).toLocaleDateString("pt-AO",{timeZone:"Africa/Luanda"})}</>}
                </p>
              )}
            </PortalSurface>
            </div>
          ))}
        </div>
      ))}

      {!catalogError && history.some(item=>!serviceCode || item.codigo===serviceCode) && <section className="rounded-xl border border-border bg-card">
        <button type="button" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(v=>!v)} className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-sm font-semibold text-foreground"><span className="inline-flex items-center gap-2"><History aria-hidden className="h-4 w-4"/>Histórico dos pedidos</span><span className="text-xs text-muted-foreground">{historyOpen?"Fechar":"Ver histórico"}</span></button>
        {historyOpen && <div className="border-t border-border p-3"><ul className="divide-y divide-border" aria-label="Pedidos registados">
          {history.filter(item=>!serviceCode || item.codigo===serviceCode).slice(0,historyLimit).map(item=><li key={item.id} className="space-y-1 py-3 text-sm"><p className="break-words font-semibold">{item.nome}</p><p className="text-xs text-muted-foreground">Solicitado em {new Date(item.solicitado_em).toLocaleDateString("pt-AO",{timeZone:"Africa/Luanda"})} · Protocolo {item.id.slice(0,8).toUpperCase()}</p><p className="text-xs text-muted-foreground">{documentRequestLabel(item.estado)}{item.pagamento!=="none" && " · "+documentPaymentLabel(item.pagamento)}</p></li>)}
        </ul>{history.filter(item=>!serviceCode || item.codigo===serviceCode).length>historyLimit && <button type="button" onClick={()=>setHistoryLimit(v=>v+10)} className="min-h-11 text-sm font-semibold text-primary underline">Ver mais pedidos</button>}</div>}
      </section>}
      <PortalSheet open={Boolean(progressDoc)&&!showDrawer} onClose={()=>setProgressId(null)} inline={Boolean(navigation)} title={progressDoc?.nome??"Acompanhamento"} description="Estado do pedido" size="expanded">
        {progressDoc && <><DocumentProgressTimeline input={{requestId:progressDoc.pedido_id,requestStatus:progressDoc.status,paymentRequired:progressDoc.valor>0||progressDoc.exige_pagamento_antes_de_liberar,paymentStatus:progressDoc.pagamento_estado??"none",requestedAt:progressDoc.solicitado_em,proofSubmittedAt:progressDoc.comprovativo_enviado_em,confirmedAt:progressDoc.pagamento_confirmado_em,canIssue:progressDoc.pode_emitir===true&&DIGITAL_DOCUMENT_CODES.has(progressDoc.codigo)}}/>
        {progressDoc.pedido_id && <StudentProofHistory studentId={studentId} kind="service" obligationId={progressDoc.pedido_id}/>}
        {progressDoc.reject_reason&&progressDoc.status==="rejected"&&<p className="text-sm text-destructive">{progressDoc.reject_reason}</p>}
        <PortalAction onClick={()=>{setProgressId(null);if(["granted","rejected","pending_payment"].includes(progressDoc.status))void handleAction(progressDoc);}} variant="outline">{progressDoc.status==="granted"?"Descarregar":progressDoc.status==="rejected"?"Reenviar comprovativo":"Voltar"}</PortalAction>
        </>}
      </PortalSheet>
      <ServicePaymentDrawer
        onPaid={() => { navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas"); success("Pagamento confirmado", "O pagamento foi registado. Vamos atualizar o estado do pedido."); void fetchCatalogo(true); }}
        open={showDrawer}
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
