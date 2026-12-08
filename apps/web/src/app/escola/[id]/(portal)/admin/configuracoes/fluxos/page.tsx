"use client";

import { useEffect, useState } from "react";
import { useParams, usePathname } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BookOpen, CalendarClock, ClipboardList } from "lucide-react";
import ConfigSystemShell from "@/components/escola/settings/ConfigSystemShell";
import { buildConfigMenuItems } from "../_shared/menuItems";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { buildContextualPortalHref, buildPortalHref } from "@/lib/navigation";
import { admissionLocalDay, type PublicAdmissionCutover, type ModoPortalAdmissoes } from "@/lib/admissoes/reserva";

type Rules = {
  ano_letivo_admissoes_efetivo: number | null;
  ano_letivo_admissoes_efetivo_label: string | null;
  ano_letivo_formais_aberto: number | null;
  public_admission_cutover: PublicAdmissionCutover | null;
  public_admissions_open: boolean;
  modo_portal_admissoes: ModoPortalAdmissoes;
  reserva_expiracao_horas: number;
  pendencia_sla_horas: number;
  documentos_admissao_catalogo: Array<{ id: string; label: string }>;
};
type Action = "save" | "open" | "schedule" | "cancel";

type PortalConfig = {
  escola_id: string;
  portal_publico_ativo: boolean;
  anos_letivos: Array<{ ano: number; ativo?: boolean }>;
  admissoes: Rules;
};

const inputClass = "mt-2 min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";
const linkClass = "inline-flex min-h-10 items-center gap-2 font-semibold text-foreground hover:underline underline-offset-4";

export default function FluxosConfiguracaoPage() {
  const escolaParam = useParams<{ id: string }>()?.id ?? "";
  const pathname = usePathname();
  const href = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const base = href("/admin/configuracoes");
  const { success } = useToast();
  const [loaded, setLoaded] = useState<{ param: string; config: PortalConfig } | null>(null);
  const [draft, setDraft] = useState<Rules | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ action: Action; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [startDate, setStartDate] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);
  const config = loaded && loaded.param === escolaParam ? loaded.config : null;
  const saved = config?.admissoes;
  const activeYear = config?.anos_letivos.find(year => year.ativo)?.ano ?? null;
  const year = saved?.ano_letivo_admissoes_efetivo ?? null;
  const pre = saved?.modo_portal_admissoes === "pre_candidatura_proximo_ano";
  const formalOpen = !!config?.portal_publico_ativo && saved?.public_admissions_open === true;
  const nextYear = activeYear === null ? null : activeYear + 1;
  const scheduled = saved?.public_admission_cutover?.year === nextYear ? saved?.public_admission_cutover ?? null : null;
  const receivingNext = formalOpen && nextYear !== null && year === nextYear;
  const preparingDate = !!config?.portal_publico_ativo && nextYear !== null && !receivingNext;
  const canOpenHere = !!config?.portal_publico_ativo && year !== null && year === activeYear && !formalOpen;
  const dirty = Boolean(config && draft && JSON.stringify(saved) !== JSON.stringify(draft));

  useEffect(() => {
    if (!escolaParam) return;
    const abort = new AbortController();
    setFailed(null);
    setActionError(null);
    async function load() {
      try {
        const res = await fetch(`/api/secretaria/admissoes/config?escolaId=${encodeURIComponent(escolaParam)}&contexto=regras`, {
          cache: "no-store", signal: abort.signal,
        });
        if (!res.ok) throw new Error("Não foi possível carregar as regras de matrícula.");
        const data = await res.json() as PortalConfig;
        if (!abort.signal.aborted) {
          setLoaded({ param: escolaParam, config: data });
          setDraft(data.admissoes);
          setStartDate(data.admissoes.public_admission_cutover?.starts_on || "");
        }
      } catch (err) {
        if (!abort.signal.aborted) setFailed(err instanceof Error ? err.message : "Não foi possível carregar as regras.");
      }
    }
    void load();
    return () => abort.abort();
  }, [escolaParam, attempt]);

  const editDraft = (patch: Partial<Rules>) => setDraft(prev => prev ? { ...prev, ...patch } : prev);

  async function applyRules(action: Action) {
    if (!config || !draft || busy) return;
    let payload: Record<string, unknown> = { escolaId: config.escola_id };
    if (action === "open") {
      if (!canOpenHere || !year) return;
      payload = { ...payload, modo_portal_admissoes: "ingresso_imediato", abrir_admissoes_formais: true, ano_confirmado_abertura: year };
    } else if (action === "schedule" || action === "cancel") {
      if (!preparingDate || (action === "schedule" && !startDate)) return;
      payload = { ...payload, agendar_proximo_ano: action === "schedule" ? startDate : null };
    } else {
      if (!dirty) return;
      if (pre && draft.modo_portal_admissoes === "ingresso_imediato") return;
      const catalog = draft.documentos_admissao_catalogo.map(doc => ({ ...doc, label: doc.label.trim() }));
      if (catalog.length < 1 || catalog.length > 30 || catalog.some(doc => doc.label.length < 2 || doc.label.length > 120)) {
        setActionError({ action, message: "Indique entre 1 e 30 documentos, cada um com um nome válido." });
        return;
      }
      if (!Number.isInteger(draft.reserva_expiracao_horas) || draft.reserva_expiracao_horas < 1 || draft.reserva_expiracao_horas > 168 ||
          !Number.isInteger(draft.pendencia_sla_horas) || draft.pendencia_sla_horas < 1 || draft.pendencia_sla_horas > 720) {
        setActionError({ action, message: "Indique entre 1 e 168 horas para a reserva e entre 1 e 720 horas para a correcção." });
        return;
      }
      payload = {
        ...payload,
        modo_portal_admissoes: draft.modo_portal_admissoes,
        reserva_expiracao_horas: draft.reserva_expiracao_horas,
        pendencia_sla_horas: draft.pendencia_sla_horas,
        documentos_admissao_catalogo: catalog,
      };
    }
    setBusy(action);
    setActionError(null);
    try {
      const res = await fetch("/api/secretaria/admissoes/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.admissoes) {
        const hint = Array.isArray(data.missing) ? ` Falta: ${data.missing.join(", ")}.` : "";
        throw new Error((typeof data.error === "string" ? data.error : "Não foi possível guardar as alterações.") + hint);
      }
      setLoaded(prev => prev && prev.param === escolaParam ? { ...prev, config: { ...prev.config, admissoes: data.admissoes } } : prev);
      setDraft(previous => {
        if (action === "save" || !previous || !dirty) return data.admissoes;
        return {
          ...data.admissoes,
          reserva_expiracao_horas: previous.reserva_expiracao_horas,
          pendencia_sla…7935 tokens truncated…cretariaRecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} closeGuardRef={receivingCloseGuard}/> : <RecebimentosWorkspace key={activeReceivingModal.scope} escolaId={activeReceivingModal.schoolId} closeGuardRef={receivingCloseGuard} />)}
      </ModalShell>
      {mobileNav ? <div className="md:hidden">{mobileNav}</div> : null}
      {aiWidgetSchoolId && navEscolaId && (
        <AiChatWidget
          schoolId={aiWidgetSchoolId}
          schoolParam={navEscolaId}
          hasMobileNav={!!mobileNav}
          context={aiWidgetContext}
        />
      )}
    </div>
  );
}
