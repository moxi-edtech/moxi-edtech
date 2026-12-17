"use client";
import { PortalPullToRefresh } from "@/components/portal/ui/PortalPullToRefresh";


import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { buildPortalHref, getEscolaParamFromPath } from "@/lib/navigation";
import { ArrowRight, FileText, Loader2 } from "lucide-react";
import Link from "next/link";
import { PortalFrameActiveContext, usePortalResourceRevalidation, usePortalDrawerGuard, usePortalDrawerNavigation } from "@/components/portal/ui/PortalDrawerNavigator";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";
import { AcademicCarryoversCard } from "@/components/aluno/academico/AcademicCarryoversCard";
import { BoletimGradeGrid } from "@/components/aluno/academico/BoletimGradeGrid";
import { ServicePaymentDrawer } from "@/components/aluno/layout/ServicePaymentDrawer";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BOLETIM_SERVICE_CODE } from "@/lib/aluno/boletimAccess";
import { accessPresentation } from "@/lib/aluno/gradesPresentation";
import type { DocumentPaymentState } from "@/lib/aluno/document-lifecycle";

type Disciplina = {
  id: string;
  nome: string;
  avaliacoes: Array<{ nome: string; tipo: string; trimestre: number; nota: number }>;
  periodosAtivos?: number[] | null;
  classificacoes?: Array<{ trimestre: number; nota: number | null; status: "disponivel" | "pendente" }>;
};

type BoletimResponse = {
  ok: boolean;
  is_liberado: boolean;
  nome_aluno?: string | null;
  matricula_encontrada?: boolean;
  error?: string;
  disciplinas: Disciplina[];
  context?: { anoLetivoLabel?: string | null; mode?: "CURRENT" | "HISTORICAL_READ" } | null;
};

type BoletimServico = { codigo: string; nome?: string; valor: number; status: string; pagamento_estado?: DocumentPaymentState; pagamento_configurado?: boolean; reject_reason?: string | null; pedido_id?: string | null; pagamento_intent_id?: string | null };

type MelhoriaSessao = { id: string; data_inicio: string; data_fim: string; estado: string; observacoes?: string | null };


function AcademicRequestPanel({ inline, title, description, busy, onClose, onRestoreFocus, children }: {
  inline: boolean; title: string; description: string; busy: boolean; onClose: () => void; onRestoreFocus: (event: Event) => void; children: ReactNode;
}) {
  if (inline) return <PortalSheet inline open title={title} description={description} busy={busy} onClose={onClose}>{children}</PortalSheet>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent closeButton={false} onCloseAutoFocus={onRestoreFocus} className="max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-xl bg-background p-5 text-foreground">
      <DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription>{children}
    </DialogContent>
  </Dialog>;
}

export function TabNotas({ embedded = false, onOpenDocuments }: { embedded?: boolean; onOpenDocuments?: (serviceCode?: string | null) => void } = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const escolaSlug = getEscolaParamFromPath(usePathname());
  const studentId = useMemo(() => searchParams?.get("aluno") ?? null, [searchParams]);
  const academicYearId = searchParams?.get("ano_letivo_id") ?? null;
  const bulletinParams = new URLSearchParams();
  if (studentId) bulletinParams.set("studentId", studentId);
  if (academicYearId) bulletinParams.set("ano_letivo_id", academicYearId);
  const bulletinQuery = bulletinParams.toString() ? `?${bulletinParams.toString()}` : "";
  const [academicStatusScope, setAcademicStatusScope] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isLiberado, setIsLiberado] = useState(false);
  const [catalogPaid, setBoletimPago] = useState(false);
  const [catalogScope, setCatalogScope] = useState<string | null>(null);
  const paymentRequest = useRef<AbortController | null>(null);
  const boletimPago = catalogScope === bulletinQuery && catalogPaid;
  const [matriculaEncontrada, setMatriculaEncontrada] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [boletimServico, setBoletimServico] = useState<BoletimServico | null>(null);
  const [paymentDetails, setPaymentDetails] = useState<{ iban?: string; banco?: string; titular_conta?: string; kwik_chave?: string } | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [curriculumRefresh, setCurriculumRefresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [disciplinas, setDisciplinas] = useState<Disciplina[]>([]);
  const [academicYear, setAcademicYear] = useState<string | null>(null);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [historicalRead, setHistoricalRead] = useState(false);
  // Curriculum is independently authorized by the existing /disciplinas API.
  // It NEVER includes protected grades and remains visible while the bulletin is locked.
  const [curriculum, setCurriculum] = useState<Disciplina[]>([]);
  const [curriculumScope, setCurriculumScope] = useState<string | null>(null);
  const [curriculumYear, setCurriculumYear] = useState<string | null>(null);
  const [curriculumLoading, setCurriculumLoading] = useState(true);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);
  const dialogOpener = useRef<HTMLElement | null>(null);
  const restoreDialogFocus = (event: Event) => { event.preventDefault(); dialogOpener.current?.focus(); };
  const [reapreciacaoDisc, setReapreciacaoDisc] = useState<Disciplina | null>(null);
  const [reapreciacaoMotivo, setReapreciacaoMotivo] = useState("");
  const [reapreciacaoSaving, setReapreciacaoSaving] = useState(false);
  const [reapreciacaoMessage, setReapreciacaoMessage] = useState<string | null>(null);
  const [melhoriaDisc, setMelhoriaDisc] = useState<Disciplina | null>(null);
  const [melhoriaSessoes, setMelhoriaSessoes] = useState<MelhoriaSessao[]>([]);
  const [melhoriaSessaoId, setMelhoriaSessaoId] = useState("");
  const [melhoriaMotivo, setMelhoriaMotivo] = useState("");
  const [melhoriaLoading, setMelhoriaLoading] = useState(false);
  const [melhoriaSaving, setMelhoriaSaving] = useState(false);
  const [melhoriaMessage, setMelhoriaMessage] = useState<string | null>(null);
  const navigation = usePortalDrawerNavigation();
  const frameActive = useContext(PortalFrameActiveContext);
  const read = navigation?.read;
  usePortalResourceRevalidation("/api/aluno/minhas-notas", () => setRefreshVersion(v => v + 1), paymentOpen || paymentBusy || reapreciacaoSaving || melhoriaSaving);
  usePortalDrawerGuard(Boolean((reapreciacaoDisc && reapreciacaoMotivo.trim()) || (melhoriaDisc && melhoriaMotivo.trim())), paymentBusy || reapreciacaoSaving || melhoriaSaving);
  const closeReapreciacao = () => { if (reapreciacaoSaving || (reapreciacaoMotivo.trim() && !window.confirm("Descartar o pedido não enviado?"))) return; setReapreciacaoDisc(null); setReapreciacaoMotivo(""); };
  const closeMelhoria = () => { if (melhoriaSaving || (melhoriaMotivo.trim() && !window.confirm("Descartar o pedido não enviado?"))) return; setMelhoriaDisc(null); setMelhoriaMotivo(""); };


  const solicitarReapreciacao = async () => {
    if (!reapreciacaoDisc || reapreciacaoMotivo.trim().length < 10) {
      setReapreciacaoMessage("Explique o pedido com pelo menos 10 caracteres.");
      return;
    }
    setReapreciacaoSaving(true);
    setReapreciacaoMessage(null);
    try {
      const response = await fetch("/api/aluno/raa/reapreciacao", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ disciplina_id: reapreciacaoDisc.id, motivo: reapreciacaoMotivo.trim(), idempotency_key: `aluno-raa-${reapreciacaoDisc.id}` }) });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível enviar o pedido.");
      navigation?.notifyChanged("/api/aluno/raa", "/api/aluno/home/raa-status");
      setReapreciacaoMessage(`Pedido ${json.item?.protocolo_publico ?? "registado"}. Prazo: ${json.item?.prazo_em ? new Date(json.item.prazo_em).toLocaleString("pt-PT") : "48 horas"}.`);
      setReapreciacaoMotivo("");
    } catch (error) {
      setReapreciacaoMessage(error instanceof Error ? error.message : "Falha ao enviar o pedido.");
    } finally {
      setReapreciacaoSaving(false);
    }
  };

  const abrirMelhoria = async (disc: Disciplina) => {
    setMelhoriaDisc(disc);
    setMelhoriaSessaoId("");
    setMelhoriaMessage(null);
    setMelhoriaLoading(true);
    try {
      const response = await fetch("/api/aluno/raa/melhoria", { cache: "no-store" });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível carregar as sessões.");
      const sessoes = Array.isArray(json.sessoes) ? json.sessoes as MelhoriaSessao[] : [];
      setMelhoriaSessoes(sessoes);
      if (sessoes[0]?.id) setMelhoriaSessaoId(sessoes[0].id);
      if (sessoes.length === 0) setMelhoriaMessage("Não há sessões de recurso abertas para esta turma neste momento.");
    } catch (error) {
      setMelhoriaMessage(error instanceof Error ? error.message : "Falha ao carregar sessões.");
    } finally {
      setMelhoriaLoading(false);
    }
  };

  const solicitarMelhoria = async () => {
    if (!melhoriaDisc || !melhoriaSessaoId || melhoriaMotivo.trim().length < 10) {
      setMelhoriaMessage("Selecione uma sessão e explique o pedido com pelo menos 10 caracteres.");
      return;
    }
    setMelhoriaSaving(true);
    setMelhoriaMessage(null);
    try {
      const response = await fetch("/api/aluno/raa/melhoria", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ exame_sessao_id: melhoriaSessaoId, disciplina_id: melhoriaDisc.id, motivo: melhoriaMotivo.trim() }) });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível enviar o pedido.");
      navigation?.notifyChanged("/api/aluno/raa", "/api/aluno/home/raa-status");
      setMelhoriaMessage("Pedido de melhoria registado. A secretaria fará a análise.");
      setMelhoriaMotivo("");
    } catch (error) {
      setMelhoriaMessage(error instanceof Error ? error.message : "Falha ao enviar o pedido.");
    } finally {
      setMelhoriaSaving(false);
    }
  };

  const descarregarBoletim = async () => {
    if (!boletimPago || !safeIsLiberado || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const response = await fetch(`/api/aluno/boletim/pdf${bulletinQuery}`, { cache: "no-store" });
      if (!response.ok) {
        const json = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(json?.error || "Não foi possível gerar o boletim.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "boletim_de_notas.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (error: unknown) {
      setDownloadError(error instanceof Error ? error.message : "Falha ao descarregar o boletim.");
      setRefreshVersion((version) => version + 1);
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setIsLiberado(false);
    setBoletimPago(false);
    setCatalogScope(null);
    setPaymentBusy(false);
    setDisciplinas([]);
    setAcademicYear(null);
    setLoadedScope(null);
    setHistoricalRead(false);
    setReapreciacaoDisc(null);
    setMelhoriaDisc(null);
    setBoletimServico(null);
    setPaymentDetails(null);
    setPaymentIntentId(null);
    setPaymentOpen(false);
    setPaymentError(null);
    setAccessError(null);
    return () => { paymentRequest.current?.abort(); paymentRequest.current = null; };
  }, [studentId, bulletinQuery]);

  // Pausa a aba oculta e limita consultas; após desbloqueio reduz o ritmo.
  useEffect(() => {
    if (!frameActive) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (disposed || document.hidden) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (document.hidden || disposed) return;
        setRefreshVersion((current) => current + 1);
        schedule();
      }, isLiberado ? 120_000 : accessError ? 120_000 : 30_000);
    };
    const onVisible = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (!document.hidden) {
        setRefreshVersion((current) => current + 1);
        schedule();
      }
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    schedule();
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isLiberado, studentId, accessError, frameActive]);

  useEffect(() => {
    const ctrl = new AbortController();
    let active = true;
    if (refreshVersion === 0) setLoading(true);
    else setRefreshing(true);
    setAccessError(null);
    const load = async () => {
      try {
        const res = await fetch(`/api/aluno/minhas-notas${bulletinQuery}`, { cache: "no-store", signal: ctrl.signal });
        const json = await res.json() as BoletimResponse;
        if (!res.ok || !json.ok) throw new Error(json.error || "Não foi possível consultar as notas publicadas.");
        if (!active) return;
        setMatriculaEncontrada(json.matricula_encontrada !== false);
        setIsLiberado(json.is_liberado);
        setLoadedScope(bulletinQuery);
        setHistoricalRead(json.context?.mode === "HISTORICAL_READ");
        const published = json.is_liberado ? json.disciplinas ?? [] : [];
        setDisciplinas(published);
        const label = json.context?.anoLetivoLabel?.trim() || null;
        setAcademicYear(label);
        if (json.matricula_encontrada !== false) {
          try {
          const catalogResponse = await (read ? read(`/api/aluno/documentos/catalogo${bulletinQuery}`, { signal: ctrl.signal, fresh: refreshVersion > 0 }) : fetch(`/api/aluno/documentos/catalogo${bulletinQuery}`, { cache: "no-store", signal: ctrl.signal }));
          const catalog = await catalogResponse.json() as { ok?: boolean; error?: string; boletim_pago?: boolean; documentos?: BoletimServico[]; dados_pagamento?: { iban?: string; banco?: string; titular_conta?: string; kwik_chave?: string } };
          if (!catalogResponse.ok || !catalog.ok) throw new Error(catalog.error || "Não foi possível consultar a taxa do boletim.");
          if (!active) return;
          const servicos = catalog.documentos ?? [];
          // Um único serviço pode iniciar um novo pagamento. A declaração de notas
          // antiga só é aceite como pagamento já concluído (na API), nunca cobrada de novo.
          const servico = servicos.find((item) => item.codigo === BOLETIM_SERVICE_CODE);
          setBoletimServico(servico ?? null);
          setPaymentDetails(catalog.dados_pagamento ?? null);
          setPaymentIntentId(servico?.pagamento_intent_id ?? null);
          setBoletimPago(catalog.boletim_pago === true);
          setCatalogScope(bulletinQuery);
          } catch {
            if (!active) return;
            // A autorização de consulta vem do servidor, não do catálogo.
            // Sem confirmação do catálogo, manter o PDF indisponível.
            setBoletimPago(false);
            setCatalogScope(null);
            setBoletimServico(null);
            setPaymentIntentId(null);
            setPaymentDetails(null);
          }
        }
      } catch (error: unknown) {
        if (active && !(error instanceof DOMException && error.name === "AbortError")) {
          setAccessError(error instanceof Error ? error.message : "Não foi possível carregar o boletim.");
          setIsLiberado(false);
          setLoadedScope(null);
          setHistoricalRead(false);
          setDisciplinas([]);
        }
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };
    void load();
    return () => { active = false; ctrl.abort(); };
  }, [studentId, bulletinQuery, refreshVersion, read]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setCurriculumLoading(true);
    setCurriculum([]);
    setCurriculumScope(null);
    setCurriculumYear(null);
    setCurriculumError(null);
    void (async () => {
      try {
        const url = `/api/aluno/disciplinas${bulletinQuery}`;
        const response = await (read ? read(url, { signal: controller.signal, fresh: curriculumRefresh > 0 }) : fetch(url, { cache: "no-store", signal: controller.signal }));
        const json = await response.json() as {
          ok?: boolean; error?: string; disciplinas?: Array<{ id: string; nome: string; periodos_ativos?: number[] | null }>;
          context?: { anoLetivoLabel?: string | null };
        };
        if (!response.ok || !json.ok) throw new Error(json.error || "Não foi possível consultar as disciplinas.");
        if (!active) return;
        const subjects = Array.isArray(json.disciplinas) ? json.disciplinas : [];
        // Defensive whitelist: no assessment field is ever copied from this API.
        const permitted = subjects.filter((d) => typeof d.id === "string" && typeof d.nome === "string")
          .map((d) => ({
            id: d.id, nome: d.nome, avaliacoes: [],
            periodosAtivos: Array.isArray(d.periodos_ativos)
              ? d.periodos_ativos.filter((p) => Number.isInteger(p) && p >= 1 && p <= 3) : null,
            classificacoes: [],
          }));
        setCurriculum(permitted);
        setCurriculumYear(json.context?.anoLetivoLabel ?? null);
        setCurriculumScope(bulletinQuery);
      } catch (e) {
        if (active && !controller.signal.aborted) {
          setCurriculumError(e instanceof Error ? e.message : "Não foi possível consultar as disciplinas.");
        }
      } finally {
        if (active) setCurriculumLoading(false);
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [bulletinQuery, curriculumRefresh, read]);

  // Fail closed synchronously on student/year change, before effects clear prior state.
  const safeIsLiberado = loadedScope === bulletinQuery && isLiberado;
  const safeDisciplinas = safeIsLiberado ? disciplinas : [];
  const visibleLoading = loading || (loadedScope !== bulletinQuery && !accessError);
  const safeCurriculum = curriculumScope === bulletinQuery ? curriculum : [];
  // Grades may have no assessments yet. Keep curriculum rows visible while
  // merging only the grade API's explicitly authorized scores.
  const byId = new Map(safeDisciplinas.map((disc) => [disc.id, disc]));
  const curriculumIds = new Set(safeCurriculum.map((disc) => disc.id));
  const gridSubjects = safeIsLiberado
    ? [...safeCurriculum.map((disc) => ({
        ...disc,
        ...(byId.get(disc.id) ?? {}),
        // Only the authorized curriculum decides whether a subject is taught.
        periodosAtivos: disc.periodosAtivos,
      })),
      ...safeDisciplinas.filter((disc) => !curriculumIds.has(disc.id))]
    : safeCurriculum;
  const gridYearLabel = academicYear ?? (curriculumScope === bulletinQuery ? curriculumYear : null);
  const catalogReady = catalogScope === bulletinQuery;
  const rawStatus = catalogReady ? boletimServico?.status : undefined;
  const paymentState = catalogReady ? boletimServico?.pagamento_estado : undefined;
  const moneyStatus = rawStatus === "blocked" ? "pending"
    : rawStatus === "available" || rawStatus === "pending_payment" || rawStatus === "pending" || rawStatus === "rejected" || rawStatus === "granted" ? rawStatus : "unknown";
  const paymentConfigured = catalogReady && boletimServico?.pagamento_configurado !== false && Number.isFinite(Number(boletimServico?.valor)) && Number(boletimServico?.valor) > 0;
  const serviceUnconfigured = catalogReady && (!boletimServico || (moneyStatus === "available" && !paymentConfigured));
  const access = accessPresentation(moneyStatus, boletimServico?.reject_reason);
  const docsParams = new URLSearchParams({ servico: BOLETIM_SERVICE_CODE });
  if (studentId) docsParams.set("aluno", studentId);
  if (academicYearId) docsParams.set("ano_letivo_id", academicYearId);
  const docsUrl = buildPortalHref(escolaSlug, `/aluno/documentos?${docsParams.toString()}`);
  const openDocuments = () => {
    if (onOpenDocuments) onOpenDocuments(BOLETIM_SERVICE_CODE);
    else router.push(docsUrl);
  };
  const navParams = new URLSearchParams();
  if (studentId) navParams.set("aluno", studentId);
  if (academicYearId) navParams.set("ano_letivo_id", academicYearId);
  const navQuery = navParams.size ? `?${navParams.toString()}` : "";
  const startBoletimPayment = async () => {
    if (!boletimServico || !catalogReady || boletimPago || !paymentConfigured || paymentRequest.current || paymentBusy || historicalRead || paymentOpen || reapreciacaoDisc || melhoriaDisc) return;
    setPaymentError(null);
    if (moneyStatus === "pending_payment" || moneyStatus === "rejected") {
      if (!paymentIntentId) {
        setPaymentError("Não foi possível recuperar o pagamento original. Contacta a secretaria; não voltes a pagar.");
        return;
      }
      setPaymentOpen(true);
      return;
    }
    if (moneyStatus !== "available") return;
    const controller = new AbortController();
    paymentRequest.current = controller;
    setPaymentBusy(true);
    try {
      const response = await fetch(`/api/aluno/documentos/solicitar${bulletinQuery}`, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: BOLETIM_SERVICE_CODE, ...(studentId ? { studentId } : {}), ...(academicYearId ? { ano_letivo_id: academicYearId } : {}) }),
      });
      const json = await response.json().catch(() => null);
      if (controller.signal.aborted) return;
      if (!response.ok || !json?.ok) throw new Error(json?.error || "Não foi possível iniciar o pagamento.");
      if (json.status !== "pending_payment" || !json.pagamento_id) {
        setCatalogScope(null);
        setRefreshVersion(v => v + 1);
        openDocuments();
        return;
      }
      navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro");
      setPaymentIntentId(json.pagamento_id);
      setBoletimServico(current => current ? { ...current, status: "pending_payment", pagamento_intent_id: json.pagamento_id } : current);
      setPaymentOpen(true);
      setRefreshVersion(v => v + 1);
    } catch (error) {
      if (!controller.signal.aborted) {
        setPaymentError(error instanceof Error ? error.message : "Falha ao iniciar o pagamento.");
        setCatalogScope(null);
        setRefreshVersion(v => v + 1);
      }
    } finally {
      if (paymentRequest.current === controller) { paymentRequest.current = null; setPaymentBusy(false); }
    }
  };
  const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
  const canDownload = boletimPago && safeIsLiberado;
  const missingIntent = (moneyStatus === "pending_payment" || moneyStatus === "rejected") && (!paymentIntentId || !paymentConfigured);
  const canPay = !historicalRead && paymentConfigured && (moneyStatus === "available" || ((moneyStatus === "pending_payment" || moneyStatus === "rejected") && !missingIntent));
  const actionLabel = !catalogReady || boletimPago || (moneyStatus === "unknown" && !serviceUnconfigured) ? "Actualizar estado"
    : serviceUnconfigured ? "Boletim indisponível"
    : historicalRead ? "Boletim indisponível"
    : missingIntent ? "Contacta a secretaria"
    : access.action;
  const actionDisabled = paymentBusy || paymentOpen || Boolean(reapreciacaoDisc || melhoriaDisc)
    || (catalogReady && !boletimPago && (serviceUnconfigured || historicalRead || missingIntent));
  const actionMessage = !catalogReady ? "Estado do boletim por confirmar."
    : boletimPago ? "Pagamento confirmado. A aguardar disponibilização das notas."
    : serviceUnconfigured ? boletimServico ? "A escola ainda não definiu a taxa deste serviço." : "A escola ainda não disponibilizou este serviço."
    : historicalRead ? "Não é possível solicitar um boletim neste ano lectivo."
    : missingIntent ? "Pagamento original por confirmar. Não voltes a pagar."
    : moneyStatus === "available" ? `Taxa: ${new Intl.NumberFormat("pt-AO",{style:"currency",currency:"AOA"}).format(Number(boletimServico?.valor))}`
    : moneyStatus === "pending" ? (paymentState === "proof_review" ? "Comprovativo recebido. Em análise." : paymentState === "confirmed" ? "Pagamento confirmado. Pedido em análise." : paymentState === "processing" ? "Pagamento em processamento." : "Pedido em análise.")
    : moneyStatus === "rejected" ? (paymentState === "rejected" ? "Comprovativo rejeitado. Não voltes a pagar." : "Pagamento não concluído. Não voltes a pagar sem confirmar o estado.")
    : moneyStatus === "pending_payment" ? "A aguardar comprovativo de pagamento."
    : access.title;
  const handleBoletimAction = () => {
    if (actionDisabled || paymentRequest.current) return;
    if (!catalogReady || boletimPago || moneyStatus === "unknown") { setPaymentError(null); setRefreshVersion(v => v + 1); return; }
    if (canPay && !boletimPago) { void startBoletimPayment(); return; }
    openDocuments();
  };
  return (
    <PortalPullToRefresh onRefresh={() => { setRefreshing(true); setCurriculumLoading(true); setRefreshVersion(value => value + 1); setCurriculumRefresh(value => value + 1); }} busy={loading || refreshing || curriculumLoading} disabled={paymentOpen || paymentBusy || downloading || Boolean(reapreciacaoDisc || melhoriaDisc) || reapreciacaoSaving || melhoriaSaving} className={embedded ? "mx-auto min-w-0 max-w-4xl space-y-5 pb-3 text-foreground" : "mx-auto min-w-0 max-w-4xl space-y-6 pb-6 text-foreground"} data-testid="aluno-pauta-editorial">
      {!embedded && <header className="space-y-3">
        <p className="text-sm font-medium text-primary">KLASSE / Portal do aluno</p>
        <h1 className="text-2xl font-semibold tracking-tight text-primary sm:text-3xl">As tuas notas</h1>
        <p className="text-base leading-7 text-muted-foreground">Acompanha as avaliações que já foram lançadas.</p>
        {academicYear !== null && <p className="text-sm text-muted-foreground">Ano letivo {academicYear}</p>}
        <nav aria-label="Navegação académica" className="flex flex-wrap gap-x-5 gap-y-2 border-b border-border pt-2 text-sm">
          <Link aria-current="page" href={buildPortalHref(escolaSlug, `/aluno/academico${navQuery}`)} className={`inline-flex min-h-11 items-center border-b-2 border-primary font-semibold text-primary ${focus}`}>Notas</Link>
          <Link href={buildPortalHref(escolaSlug, `/aluno/disciplinas${navQuery}`)} className={`inline-flex min-h-11 items-center text-foreground ${focus}`}>Disciplinas</Link>
          <Link href={buildPortalHref(escolaSlug, `/aluno/documentos${navQuery}`)} className={`inline-flex min-h-11 items-center text-foreground ${focus}`}>Documentos</Link>
        </nav>
      </header>}
      {visibleLoading ? <section aria-label="A carregar as tuas notas" role="status" aria-live="polite" className="space-y-2 motion-safe:animate-pulse">
        <span className="sr-only">A carregar as tuas notas</span><div aria-hidden="true" className="h-5 w-36 rounded-lg bg-muted"/><div aria-hidden="true" className="h-24 rounded-xl bg-muted"/>
      </section> : accessError ? <section role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-card p-4">
        <h2 className="text-lg font-semibold">Não foi possível consultar as tuas notas</h2>
        <p className="text-sm leading-6 text-muted-foreground">{accessError}</p>
        <button type="button" onClick={() => setRefreshVersion(v => v+1)} className={`min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground ${focus}`}>Tentar novamente</button>
      </section> : !matriculaEncontrada ? <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="font-semibold">Sem matrícula neste ano letivo</h2>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">Contacta a secretaria para confirmar a tua matrícula.</p>
      </section> : <div className="space-y-4">
        <BoletimGradeGrid
          scope={bulletinQuery}
          subjects={gridSubjects}
          locked={!safeIsLiberado}
          mode="grades"
          canDownloadOfficial={boletimPago}
          officialAction={!canDownload ? (
            <button type="button" data-testid="boletim-context-action" disabled={actionDisabled} onClick={handleBoletimAction}
              className={`inline-flex min-h-11 items-center gap-1.5 klasse-portal-cta rounded-xl px-2.5 text-xs font-semibold sm:px-3 sm:text-sm disabled:cursor-not-allowed disabled:opacity-60 ${focus}`}>
              {paymentBusy ? <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 motion-safe:animate-spin" /> : <FileText aria-hidden="true" className="h-4 w-4 shrink-0" />}
              {paymentBusy ? "A preparar…" : actionLabel}
            </button>
          ) : null}
          officialStatus={!canDownload ? actionMessage : null}
          actionError={paymentError}
          yearLabel={gridYearLabel}
          loadingSubjects={!safeIsLiberado && curriculumLoading}
          subjectsError={!safeIsLiberado ? curriculumError : null}
          historicalRead={historicalRead}
          downloading={downloading}
          downloadError={downloadError}
          onDownload={() => void descarregarBoletim()}
          onReapreciacao={!historicalRead ? (disc) => {
            if (reapreciacaoDisc || melhoriaDisc || paymentOpen) return;
            dialogOpener.current = document.activeElement as HTMLElement | null;
            setReapreciacaoDisc(disc);
            setReapreciacaoMessage(null);
          } : undefined}
          onMelhoria={!historicalRead ? (disc) => {
            if (reapreciacaoDisc || melhoriaDisc || paymentOpen) return;
            dialogOpener.current = document.activeElement as HTMLElement | null;
            void abrirMelhoria(disc);
          } : undefined}
        />

      </div>}
      <ServicePaymentDrawer
        open={paymentOpen && catalogReady && !boletimPago && !historicalRead}
        onClose={() => setPaymentOpen(false)}
        onSuccess={() => { navigation?.notifyChanged("/api/aluno/documentos/catalogo", "/api/aluno/financeiro", "/api/aluno/minhas-notas"); setPaymentOpen(false); if (!navigation) setRefreshVersion(v => v + 1); }}
        studentId={studentId}
        academicYearId={academicYearId}
        dadosPagamento={paymentDetails}
        documento={boletimServico && paymentIntentId ? {
          codigo: BOLETIM_SERVICE_CODE,
          nome: boletimServico.nome || "Boletim de notas",
          valor: Number(boletimServico.valor),
          intentId: paymentIntentId,
          retry: moneyStatus === "rejected",
          rejectReason: boletimServico.reject_reason,
        } : null}
      />
      {safeIsLiberado && refreshing && <p role="status" className="text-xs text-muted-foreground">A verificar novas avaliações…</p>}
      {safeIsLiberado && !historicalRead && matriculaEncontrada && <section aria-label="Situação académica" className="border-t border-border pt-4">
        <button type="button" aria-haspopup="dialog" aria-expanded={academicStatusScope === bulletinQuery} onClick={() => setAcademicStatusScope(bulletinQuery)} className="flex min-h-11 w-full items-center justify-between rounded-xl border border-border bg-card px-4 text-left text-sm font-semibold text-primary">Situação académica <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
        <PortalSheet open={academicStatusScope === bulletinQuery} inline={Boolean(navigation)} onClose={() => setAcademicStatusScope(null)} title="Situação académica" description="Contexto da matrícula e dependências de anos anteriores." size="expanded">
          {academicStatusScope === bulletinQuery && <>
            <p className="text-sm text-muted-foreground">Matrícula encontrada{gridYearLabel ? ` · ${gridYearLabel}` : ""}. Consulta as dependências abaixo; este resumo não certifica a aprovação.</p>
            <AcademicCarryoversCard key={bulletinQuery} studentId={studentId} />
          </>}
        </PortalSheet>
      </section>}
      {safeIsLiberado && !historicalRead && reapreciacaoDisc && (
        <AcademicRequestPanel inline={Boolean(navigation)} busy={reapreciacaoSaving} onClose={closeReapreciacao} onRestoreFocus={restoreDialogFocus} title={`Solicitar reapreciação — ${reapreciacaoDisc.nome}`} description="Explica por que pretendes rever esta avaliação.">
            {reapreciacaoMessage && <p role="status" aria-live="polite" className="rounded-lg bg-muted p-3 text-sm text-foreground">{reapreciacaoMessage}</p>}
            <label htmlFor="aluno-raa-motivo" className="text-sm font-medium">Motivo da reapreciação</label>
            <textarea id="aluno-raa-motivo" required minLength={10} value={reapreciacaoMotivo} disabled={reapreciacaoSaving}
              onChange={(event) => setReapreciacaoMotivo(event.target.value)}
              rows={4} className="w-full rounded-lg border border-input bg-background px-3 py-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              placeholder="Descreve o motivo (mínimo de 10 caracteres)" />
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={closeReapreciacao} disabled={reapreciacaoSaving} className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring">Cancelar</button>
              <button type="button" disabled={reapreciacaoSaving} onClick={() => void solicitarReapreciacao()}
                className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">{reapreciacaoSaving ? "A enviar..." : "Enviar pedido"}</button>
            </div>
        </AcademicRequestPanel>
      )}
      {safeIsLiberado && !historicalRead && melhoriaDisc && (
        <AcademicRequestPanel inline={Boolean(navigation)} busy={melhoriaSaving} onClose={closeMelhoria} onRestoreFocus={restoreDialogFocus} title={`Solicitar melhoria — ${melhoriaDisc.nome}`} description="Seleciona uma sessão de recurso e explica o pedido.">
            {melhoriaMessage && <p role="status" aria-live="polite" className="rounded-lg bg-muted p-3 text-sm text-foreground">{melhoriaMessage}</p>}
            {melhoriaLoading ? <p role="status" className="text-sm text-muted-foreground">A carregar sessões...</p> : melhoriaSessoes.length > 0 && <>
              <label htmlFor="aluno-melhoria-sessao" className="text-sm font-medium">Sessão de recurso</label>
              <select id="aluno-melhoria-sessao" value={melhoriaSessaoId} disabled={melhoriaSaving} onChange={(event) => setMelhoriaSessaoId(event.target.value)}
                className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                {melhoriaSessoes.map((sessao) => <option key={sessao.id} value={sessao.id}>
                  {new Date(sessao.data_inicio).toLocaleDateString("pt-PT")} — {new Date(sessao.data_fim).toLocaleDateString("pt-PT")} ({sessao.estado})
                </option>)}
              </select>
              <label htmlFor="aluno-melhoria-motivo" className="text-sm font-medium">Motivo da melhoria</label>
              <textarea id="aluno-melhoria-motivo" required minLength={10} value={melhoriaMotivo} disabled={melhoriaSaving}
                onChange={(event) => setMelhoriaMotivo(event.target.value)} rows={4}
                className="w-full rounded-lg border border-input bg-background px-3 py-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                placeholder="Descreve o motivo (mínimo de 10 caracteres)" />
            </>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={closeMelhoria} disabled={melhoriaSaving} className="min-h-11 rounded-lg border border-border px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring">Cancelar</button>
              <button type="button" disabled={melhoriaSaving || melhoriaLoading || melhoriaSessoes.length === 0}
                onClick={() => void solicitarMelhoria()} className="min-h-11 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                {melhoriaSaving ? "A enviar..." : "Enviar pedido"}
              </button>
            </div>
        </AcademicRequestPanel>
      )}
    </PortalPullToRefresh>
  );
}
