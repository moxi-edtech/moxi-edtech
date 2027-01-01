// apps/web/src/components/secretaria/AdmissaoWizardClient.tsx
"use client";

import { cohortGroupLabel, compatibleCohortTurmas, initialCohortChoices, validCohortChoices, type CohortChoices, type CohortGroup } from "@/lib/admission/curricular-cohort";
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Archive, Check, Edit3, ExternalLink, RefreshCw, Save } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { useConfirmarNoLugar } from "@/components/ui/ConfirmarNoLugar";
import { toContextualPortalPath } from "@/lib/navigation";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";
import type { BalcaoActionId } from "@/lib/balcao/action-registry";
import { resolveEnrollmentCandidateId } from "@/lib/balcao/enrollment-entry";
import { FluxoPosAccao, ConfirmacaoContextual, Passo } from "@/components/harmonia";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import BalcaoAtendimento from "./BalcaoAtendimento";
import { EnrollmentPostActionModal } from "./EnrollmentPostActionModal";
import { AdmissionReceiptRecovery } from "./AdmissionReceiptRecovery";
import { AdmissionCalendarResolution } from "./AdmissionCalendarResolution";
import type { EnrollmentPostAction } from "./EnrollmentPostActions";

/**
 * KLASSE Standard:
 * - No nulls in payload for draft (Zod optional != null)
 * - Do not send empty strings for uuid fields
 * - Dedupe + debounce autosave (avoid spam + 400 loops)
 * - Strict UUID guards
 * - UI tokens: rounded-xl, focus ring gold, buttons styles
 */

type UUID = string;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(v: unknown): v is UUID {
  return typeof v === "string" && UUID_RE.test(v);
}

function pickDefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  // remove undefined/null/"" (empty strings) -> prevents Zod issues + UUID placeholders
  const entries = Object.entries(obj).filter(([, v]) => {
    if (v === undefined || v === null) return false;
    if (typeof v === "string" && v.trim() === "") return false;
    return true;
  });
  return Object.fromEntries(entries) as Partial<T>;
}

function safeUuid(v: unknown): UUID | undefined {
  return isUuid(v) ? v : undefined;
}

// Debounce hook (stable)
function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

type LocalDraftCache = {
  updatedAt: number;
  candidaturaId?: string | null;
  identificacao?: LocalDraftIdentificacao;
  fit?: { 
    cursoId?: string; 
    classeId?: string; 
    turmaId?: string;
    percentagemDesconto?: number;
    motivoDesconto?: string;
  };
};

// Tab-scoped, user + polo + school isolated, expired and removed on logout.
// The legacy unscoped localStorage key is intentionally discarded, not read.
// Server-side candidature drafts remain the authoritative recovery mechanism.
const LOCAL_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const getDraftKey = (escolaId: string, draftScope?: string | null) =>
  draftScope ? `klasse:admissao:draft:${draftScope}:${escolaId}` : null;

const readLocalDraft = (escolaId: string, draftScope?: string | null): LocalDraftCache | null => {
  if (typeof window === "undefined") return null;
  try {
    window.localStorage.removeItem(`admissao:draft:${escolaId}`);
    const key = getDraftKey(escolaId, draftScope);
    if (!key) return null; // never read another user's unscoped private draft
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDraftCache;
    if (!parsed?.updatedAt || Date.now() - parsed.updatedAt > LOCAL_DRAFT_TTL_MS) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const writeLocalDraft = (escolaId: string, patch: Partial<LocalDraftCache>, draftScope?: string | null) => {
  if (typeof window === "undefined") return;
  const key = getDraftKey(escolaId, draftScope);
  if (!key) return;
  try {
    const current = readLocalDraft(escolaId, draftScope) ?? { updatedAt: Date.now() };
    const next = { ...current, ...patch, updatedAt: Date.now() };
    window.sessionStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Failed ephemeral recovery storage must never block canonical autosave.
  }
};

type JsonRecord = Record<string, unknown>;

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null;
}

import { studentRecordChanges, studentRecordPatchSchema } from "@/lib/student-records/contract";
import { StudentRecordFields } from "@/components/secretaria/StudentRecordFields";
import { intakeContextChanges, intakeContextSchema } from "@/lib/student-records/intake-context";
import { IntakeContextFields } from "@/components/secretaria/IntakeContextFields";
import { createDraftIdentificacao, toLocalDraftIdentificacao, restoreLocalDraftIdentificacao, type CandidaturaDraft, type DraftIdentificacao, type LocalDraftIdentificacao } from "@/lib/admission/draft-identification";


type SimpleResult = {
  ok: boolean;
  message?: string;
  error?: string;
  details?: string;
  code?: string;
  action?: {
    id: "review_admission" | "open_academic_calendar";
    label: string;
  };
  aluno_id?: string;
  matricula_id?: string;
  numero_matricula?: string;
  pagamento_id?: string | null;
  payment_status?: string | null;
  comprovante?: { ok: boolean; printUrl?: string; error?: string };
  recibo?: { ok: boolean; status?: 'available' | 'pending' | 'error'; print_url?: string; error?: string } | null;
  itens_pagamento?: Array<{ nome?: string; descricao?: string; preco?: number; valor?: number; quantidade?: number }>;
  valor_total?: number;
};

const formatAoa = (value: number | undefined) =>
  new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA' }).format(Number(value ?? 0));

type ExistingMatriculaConflict = {
  matricula_id?: string | null;
  aluno_id?: string | null;
  numero_matricula?: string | number | null;
  ano_letivo?: string | number | null;
  status?: string | null;
  aluno_nome?: string | null;
  aluno_documento?: string | null;
  aluno_telefone?: string | null;
  turma_id?: string | null;
  turma_nome?: string | null;
  turma_turno?: string | null;
  candidatura_id?: string | null;
  candidatura_status?: string | null;
  nome_candidato?: string | null;
};

type CurrentCandidaturaConflict = {
  id?: string | null;
  status?: string | null;
  nome_candidato?: string | null;
  documento?: string | null;
  telefone?: string | null;
};

type AdmissionDuplicateConflict = {
  code?: string | null;
  error: string;
  details?: string | null;
  existing_matricula?: ExistingMatriculaConflict | null;
  current_candidatura?: CurrentCandidaturaConflict | null;
};

async function postJson<TResp>(
  url: string,
  payload: unknown,
  extraHeaders?: Record<string, string>
): Promise<
  | { ok: true; data: TResp }
  | { ok: false; status: number; error: string; raw?: JsonRecord | null }
> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(extraHeaders ?? {}) },
    body: JSON.stringify(payload),
  });

  let json: JsonRecord | null = null;
  try {
    const parsed = await res.json();
    if (isJsonRecord(parsed)) json = parsed;
  } catch {
    // ignore
  }

  if (!res.ok) {
    // Route returns { error: zod.format() } or { error: string }
    const errorValue = json?.error;
    const fallbackError =
      typeof errorValue === "string"
        ? errorValue
        : errorValue
        ? JSON.stringify(errorValue)
        : "Falha na requisição.";
    const detail = typeof json?.details === "string" ? json.details : null;
    const code = typeof json?.code === "string" ? json.code : null;
    const msg = detail
      ? [fallbackError, detail, code ? `(${code})` : null].filter(Boolean).join(" ")
      : fallbackError;
    return { ok: false, status: res.status, error: msg, raw: json };
  }

  return { ok: true, data: json as TResp };
}

/** =========================
 * Step 1: Identificação
 * ========================= */


function Step1Identificacao(props: {
  onNext: () => void;
  escolaId: string;
  candidaturaId: string | null;
  setCandidaturaId: (id: string | null) => void;
  initialData: CandidaturaDraft | null;
  hydrated: boolean;
  canEditDraft: boolean;
  draftScope?: string | null;
}) {
  const { draftScope, onNext, escolaId, candidaturaId, setCandidaturaId, initialData, hydrated, canEditDraft } = props;

  const [form, setForm] = useState<DraftIdentificacao>(() => createDraftIdentificacao());

  const initialFormSnapshot = useRef(form).current;
  const [persistedForm, setPersistedForm] = useState<DraftIdentificacao | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [localRestored, setLocalRestored] = useState(false);
  const [familySuggestion, setFamilySuggestion] = useState<{ id: string; nome: string; membros: string[] } | null>(null);
  const [familyLookupLoading, setFamilyLookupLoading] = useState(false);
  const debouncedResponsiblePhone = useDebouncedValue(form.responsavel_contato ?? "", 500);
  useBalcaoDraftForm("enrollment.identification", form, persistedForm ?? initialFormSnapshot, {
    submitting: saving, enabled: hydrated && canEditDraft,
  });

  // hydrate initial
  useEffect(() => {
    if (!initialData) return;
    const hydratedForm = createDraftIdentificacao(initialData);
    setForm(hydratedForm);
    setPersistedForm(hydratedForm);
  }, [initialData]);

  useEffect(() => {
    const digits = debouncedResponsiblePhone.replace(/\D/g, "");
    if (!hydrated || digits.length < 6 || !isUuid(escolaId)) {
      setFamilySuggestion(null);
      return;
    }
    let cancelled = false;
    setFamilyLookupLoading(true);
    fetch(`/api/escola/${escolaId}/admin/financeiro/agregados-familiares?view=groups`, { cache: "no-store" })
      .then((response) => response.json())
      .then((json) => {
        if (cancelled || !json?.ok) return;
        const match = (json.agregados ?? []).find((group: { telefone?: string | null }) => (group.telefone ?? "").replace(/\D/g, "") === digits);
        if (!match) {
          setFamilySuggestion(null);
          return;
        }
        const names = (match.financeiro_agregados_membros ?? [])
          .map((member: { alunos?: { nome?: string | null; nome_completo?: string | null } | null }) => member.alunos?.nome_completo || member.alunos?.nome || "Aluno")
          .filter(Boolean);
        setFamilySuggestion({ id: match.id, nome: match.nome, membros: names });
      })
      .catch(() => setFamilySuggestion(null))
      .finally(() => { if (!cancelled) setFamilyLookupLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedResponsiblePhone, escolaId, hydrated]);

  useEffect(() => {
    if (!hydrated || initialData || !isUuid(escolaId)) return;
    const cached = readLocalDraft(escolaId, draftScope);
    if (cached?.identificacao) {
      const localIdentification = cached.identificacao;
      setForm((prev) => restoreLocalDraftIdentificacao(prev, localIdentification));
      const hasAny = Object.values(cached.identificacao).some(
        (value) =>
          (typeof value === "string" && value.trim() !== "") ||
          (typeof value === "boolean" && value)
      );
      if (hasAny) setLocalRestored(true);
    }
    if (!candidaturaId && cached?.candidaturaId && isUuid(String(cached.candidaturaId))) {
      setCandidaturaId(String(cached.candidaturaId));
    }
  }, [hydrated, initialData, escolaId, draftScope, candidaturaId, setCandidaturaId]);

  const debouncedForm = useDebouncedValue(form, 650);

  const [extraOpen, setExtraOpen] = useState(false);
  const [extraTouched, setExtraTouched] = useState(false);

  const extraHasData = useMemo(() => {
    return [
      ...Object.values(form.studentRecord),
      form.data_nascimento,
      form.sexo,
      form.nif,
      form.endereco,
      form.naturalidade,
      form.provincia,
      form.pai_nome,
      form.mae_nome,
      form.encarregado_relacao,
      form.responsavel_nome,
      form.responsavel_contato,
      form.encarregado_email,
    ].some((v) => (v ?? "").trim() !== "");
  }, [
    form.studentRecord,
    form.data_nascimento,
    form.sexo,
    form.nif,
    form.endereco,
    form.naturalidade,
    form.provincia,
    form.pai_nome,
    form.mae_nome,
    form.encarregado_relacao,
    form.responsavel_nome,
    form.responsavel_contato,
    form.encarregado_email,
  ]);

  const shouldAutoOpen = useMemo(() => {
    const hasTrigger = Boolean(
      (form.numero_documento ?? "").trim() ||
        (form.bi_numero ?? "").trim() ||
        ((form.nome_candidato ?? "").trim() && (form.telefone ?? "").trim())
    );
    return hasTrigger || extraHasData;
  }, [form.numero_documento, form.bi_numero, form.nome_candidato, form.telefone, extraHasData]);

  useEffect(() => {
    if (extraTouched) return;
    if (shouldAutoOpen) setExtraOpen(true);
  }, [extraTouched, shouldAutoOpen]);

  useEffect(() => {
    if (!form.mesmo_que_encarregado) return;
    setForm((prev) => ({
      ...prev,
      responsavel_financeiro_nome: prev.responsavel_nome || prev.responsavel_financeiro_nome,
      responsavel_financeiro_nif: prev.nif || prev.responsavel_financeiro_nif,
    }));
  }, [form.mesmo_que_encarregado, form.responsavel_nome, form.nif]);

  // dedupe autosave: avoid same payload re-sending
  const lastHashRef = useRef<string>("");

  const payload = useMemo(() => {
    const telefoneRaw = (form.telefone ?? "").trim();
    const telefoneDigits = telefoneRaw.replace(/\D/g, "");
    const telefone = telefoneDigits.length >= 6 ? telefoneRaw : undefined;

    const responsavelContatoRaw = (form.responsavel_contato ?? "").trim();
    const responsavelContatoDigits = responsavelContatoRaw.replace(/\D/g, "");
    const responsavelContato = responsavelContatoDigits.length >= 6 ? responsavelContatoRaw : undefined;

    const emailRaw = (form.email ?? "").trim();
    const email = /[^@\s]+@[^@\s]+\.[^@\s]+/.test(emailRaw) ? emailRaw : undefined;

    const numeroDocumentoRaw = (form.numero_documento ?? "").trim();
    const numeroDocumento = numeroDocumentoRaw.length >= 3 ? numeroDocumentoRaw : undefined;

    const biNumero =
      form.tipo_documento === "BI" && numeroDocumentoRaw.length === 14
        ? numeroDocumentoRaw
        : undefined;

    const { studentRecord, intakeContext, ...baseForm } = form;
    const intakeChanges = intakeContextChanges(intakeContext, (persistedForm ?? initialFormSnapshot).intakeContext);
    const changes = studentRecordChanges(studentRecord, (persistedForm ?? initialFormSnapshot).studentRecord);
    // IMPORTANT: no nulls at root; null within the record patch clears a field.
    const clean = pickDefined({
      escolaId: safeUuid(escolaId), // must be uuid
      candidaturaId: safeUuid(candidaturaId),
      source: "walkin",
      ...pickDefined({
        ...baseForm,
        telefone,
        responsavel_contato: responsavelContato,
        email,
        numero_documento: numeroDocumento,
      }),
      bi_numero: biNumero,
      student_record_patch: Object.keys(changes).length ? changes : undefined,
      intake_context_patch: Object.keys(intakeChanges).length ? intakeChanges : undefined,
    });

    return clean;
  }, [escolaId, candidaturaId, form, persistedForm, initialFormSnapshot]);

  const canAutosave = useMemo(() => {
    if (!hydrated) return false;
    if (!isUuid(escolaId)) return false;
    if (!canEditDraft) return false;
    // only autosave if any field has content
    const anyValue = Object.values(form.intakeContext).some(v => v.trim() !== "") || Object.values(form.studentRecord).some(v => v.trim() !== "") || Object.values(form).some((v) => (typeof v === 'string' && v.trim() !== "") || (typeof v === 'boolean' && v !== false));
    return anyValue;
  }, [hydrated, escolaId, form, canEditDraft]);

  const saveDraft = useCallback(
    async (mode: "auto" | "manual") => {
      if (!isUuid(escolaId)) {
        setError("Contexto inválido: escolaId não é UUID.");
        return { ok: false as const };
      }

      if (!canEditDraft) {
        return { ok: true as const, skipped: true as const };
      }

      // If it's auto and nothing meaningful, skip
      if (mode === "auto" && !canAutosave) return { ok: true as const, skipped: true as const };

      if (!studentRecordPatchSchema.safeParse(studentRecordChanges(form.studentRecord, (persistedForm ?? initialFormSnapshot).studentRecord)).success) {
        setError("Confira as datas e os dados complementares.");
        return { ok: false as const };
      }
      if (!intakeContextSchema.safeParse(intakeContextChanges(form.intakeContext, (persistedForm ?? initialFormSnapshot).intakeContext)).success) {
        setError("Confira os dados de ingresso.");
        return { ok: false as const };
      }
      const hash = JSON.stringify(payload);
      if (mode === "auto" && hash === lastHashRef.current) {
        return { ok: true as const, skipped: true as const };
      }
      lastHashRef.current = hash;

      setSaving(true);
      setError(null);

      const resp = await postJson<{ ok: boolean; candidatura_id?: string }>(
        "/api/secretaria/admissoes/draft",
        payload
      );

      setSaving(false);

      if (!resp.ok) {
        lastHashRef.current = "";
        // Keep candidaturaId (don’t nuke it) — nuking causes loops and UX pain
        setError(resp.error);
        return { ok: false as const };
      }

      if (resp.data?.candidatura_id && isUuid(resp.data.candidatura_id)) {
        setCandidaturaId(resp.data.candidatura_id);
      }

      setPersistedForm(form);
      setLastSavedAt(Date.now());
      return { ok: true as const };
    },
    [canAutosave, canEditDraft, escolaId, payload, form, persistedForm, initialFormSnapshot, setCandidaturaId]
  );

  // autosave on debounced form change
  useEffect(() => {
    if (!hydrated) return;
    void saveDraft("auto");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedForm, hydrated]);

  useEffect(() => {
    if (!hydrated || !isUuid(escolaId)) return;
    writeLocalDraft(escolaId, {
      candidaturaId,
      identificacao: toLocalDraftIdentificacao(debouncedForm),
    }, draftScope);
  }, [debouncedForm, hydrated, escolaId, draftScope, candidaturaId]);

  const normalizePhone = (value: string) => {
    const trimmed = value.trim();
    const hasPlus = trimmed.startsWith("+");
    const digits = trimmed.replace(/\D/g, "");
    return hasPlus ? `+${digits}` : digits;
  };

  const validateForm = (draft: DraftIdentificacao) => {
    const errors: Record<string, string> = {};
    if (!(draft.nome_candidato ?? "").trim()) {
      errors.nome_candidato = "Informe o nome completo.";
    }
    const docType = (draft.tipo_documento ?? "").trim();
    const docNumber = (draft.numero_documento ?? "").trim();
    if (docType || docNumber) {
      if (!docType) errors.tipo_documento = "Selecione o tipo de documento.";
      if (!docNumber) errors.numero_documento = "Informe o número do documento.";
    if (docType.toUpperCase() === "BI" && docNumber && !/^[A-Za-z0-9]{14}$/.test(docNumber)) {
      errors.numero_documento = "BI deve ter 14 caracteres alfanuméricos.";
    }
    }
    const phone = (draft.telefone ?? "").replace(/\D/g, "");
    if (phone && phone.length < 6) {
      errors.telefone = "Telefone inválido.";
    }
    const respPhone = (draft.responsavel_contato ?? "").replace(/\D/g, "");
    if (respPhone && respPhone.length < 6) {
      errors.responsavel_contato = "Contacto inválido.";
    }
    return errors;
  };

  const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === "checkbox") {
      const checked = (e.target as HTMLInputElement).checked;
      setForm((p) => ({ ...p, [name]: checked }));
      return;
    }
    if (name === "telefone" || name === "responsavel_contato") {
      setForm((p) => ({ ...p, [name]: normalizePhone(value) }));
      return;
    }
    if (name === "numero_documento") {
      const docType = (form.tipo_documento ?? "").toUpperCase();
      const nextValue = docType === "BI"
        ? value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 14)
        : value;
      setForm((p) => ({ ...p, [name]: nextValue }));
      return;
    }
    setForm((p) => ({ ...p, [name]: value }));
  };

  const handleNext = async () => {
    if (!canEditDraft) {
      onNext();
      return;
    }

    const errors = validateForm(form);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    const r = await saveDraft("manual");
    if (r.ok) onNext();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">1 de 3</p>
          <h2 className="mt-1 text-base font-black text-foreground">Identificação</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Informe os dados essenciais do aluno. O rascunho é guardado automaticamente.
          </p>
          {localRestored && !initialData && (
            <p className="mt-1 text-xs text-emerald-700">
              Dados restaurados localmente após queda ou retorno.
            </p>
          )}
          {!canEditDraft && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
              Esta candidatura já foi submetida e não pode ser editada.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 text-sm">
          {saving ? (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin" />
              A guardar…
            </span>
          ) : lastSavedAt ? (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <Check className="h-4 w-4" />
              Salvo
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <Save className="h-4 w-4" />
              Rascunho
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 text-red-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-red-700">Não foi possível salvar.</p>
              <p className="mt-1 break-words text-sm text-red-700/90">{error}</p>

              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => void saveDraft("manual")}
                  className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:brightness-95"
                >
                  Tentar novamente
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-3">
        <input
          type="text"
          name="nome_candidato"
          value={form.nome_candidato ?? ""}
          onChange={onChange}
          placeholder="Nome completo"
          disabled={!canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        />
        {fieldErrors.nome_candidato && (
          <p className="text-xs text-red-600">{fieldErrors.nome_candidato}</p>
        )}
        <select
          name="tipo_documento"
          value={form.tipo_documento ?? ""}
          onChange={onChange}
          disabled={!canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        >
          <option value="">Tipo de documento</option>
          <option value="BI">BI</option>
          <option value="Cédula Pessoal">Cédula Pessoal</option>
          <option value="Passaporte">Passaporte</option>
          <option value="Folha de 25 linhas">Folha de 25 linhas</option>
          <option value="Outro documento">Outro documento</option>
        </select>
        {fieldErrors.tipo_documento && (
          <p className="text-xs text-red-600">{fieldErrors.tipo_documento}</p>
        )}
        <input
          type="text"
          name="numero_documento"
          value={form.numero_documento ?? ""}
          onChange={onChange}
          placeholder="Nº do documento"
          disabled={!canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        />
        {fieldErrors.numero_documento && (
          <p className="text-xs text-red-600">{fieldErrors.numero_documento}</p>
        )}
        <input
          type="text"
          name="telefone"
          value={form.telefone ?? ""}
          onChange={onChange}
          placeholder="Telefone"
          disabled={!canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        />
        {fieldErrors.telefone && (
          <p className="text-xs text-red-600">{fieldErrors.telefone}</p>
        )}
        <input
          type="email"
          name="email"
          value={form.email ?? ""}
          onChange={onChange}
          placeholder="Email"
          disabled={!canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-bold text-foreground">Dados complementares</p>
            <p className="text-xs text-muted-foreground">Opcional. Pode completar agora ou mais tarde.</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setExtraOpen((prev) => !prev);
              setExtraTouched(true);
            }}
            className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:border-amber/40"
          >
            {extraOpen ? "Ocultar" : "Completar"}
          </button>
        </div>

        {extraOpen ? (
          <div className="grid gap-3 md:grid-cols-2">
            <input
              type="date"
              name="data_nascimento"
              value={form.data_nascimento ?? ""}
              onChange={onChange}
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <select
              name="sexo"
              value={form.sexo ?? ""}
              onChange={onChange}
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            >
              <option value="">Gênero</option>
              <option value="M">Masculino</option>
              <option value="F">Feminino</option>
              <option value="O">Outro</option>
              <option value="N">Prefiro não informar</option>
            </select>
            <input
              type="text"
              name="naturalidade"
              value={form.naturalidade ?? ""}
              onChange={onChange}
              placeholder="Naturalidade"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="provincia"
              value={form.provincia ?? ""}
              onChange={onChange}
              placeholder="Província"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="pai_nome"
              value={form.pai_nome ?? ""}
              onChange={onChange}
              placeholder="Nome do pai"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="mae_nome"
              value={form.mae_nome ?? ""}
              onChange={onChange}
              placeholder="Nome da mãe"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="responsavel_nome"
              value={form.responsavel_nome ?? ""}
              onChange={onChange}
              placeholder="Nome do encarregado"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="responsavel_contato"
              value={form.responsavel_contato ?? ""}
              onChange={onChange}
              placeholder="Contacto do encarregado"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="encarregado_relacao"
              value={form.encarregado_relacao ?? ""}
              onChange={onChange}
              placeholder="Relação com o aluno"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            {fieldErrors.responsavel_contato && (
              <p className="text-xs text-red-600">{fieldErrors.responsavel_contato}</p>
            )}
            {familyLookupLoading ? <p className="text-xs text-muted-foreground">A procurar agregado familiar…</p> : null}
            {familySuggestion && form.agregado_familiar_id !== familySuggestion.id ? (
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3 md:col-span-2">
                <p className="text-xs font-bold text-emerald-800">Encontrámos um agregado familiar: {familySuggestion.nome}</p>
                <p className="mt-1 text-[11px] text-emerald-700">Alunos associados: {familySuggestion.membros.join(", ") || "nenhum"}</p>
                <button
                  type="button"
                  onClick={() => setForm((previous) => ({ ...previous, agregado_familiar_id: familySuggestion.id }))}
                  className="mt-2 rounded-lg bg-emerald px-3 py-1.5 text-[11px] font-bold text-white"
                >
                  Associar a esta família
                </button>
              </div>
            ) : null}
            <input
              type="email"
              name="encarregado_email"
              value={form.encarregado_email ?? ""}
              onChange={onChange}
              placeholder="Email do encarregado"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="endereco"
              value={form.endereco ?? ""}
              onChange={onChange}
              placeholder="Endereço"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="nif"
              value={form.nif ?? ""}
              onChange={onChange}
              placeholder="NIF"
              disabled={!canEditDraft}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                name="mesmo_que_encarregado"
                checked={Boolean(form.mesmo_que_encarregado)}
                onChange={onChange}
                disabled={!canEditDraft}
                className="rounded text-emerald focus:ring-emerald"
              />
              Responsável financeiro igual ao encarregado
            </label>
            <input
              type="text"
              name="responsavel_financeiro_nome"
              value={form.responsavel_financeiro_nome ?? ""}
              onChange={onChange}
              placeholder="Responsável financeiro (nome)"
              disabled={!canEditDraft || Boolean(form.mesmo_que_encarregado)}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <input
              type="text"
              name="responsavel_financeiro_nif"
              value={form.responsavel_financeiro_nif ?? ""}
              onChange={onChange}
              placeholder="NIF do responsável financeiro"
              disabled={!canEditDraft || Boolean(form.mesmo_que_encarregado)}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            />
            <div className="md:col-span-2">
              <StudentRecordFields value={form.studentRecord} disabled={!canEditDraft}
                onChange={(field, value) => setForm(prev => ({ ...prev, studentRecord: { ...prev.studentRecord, [field]: value } }))} />
            </div>
          </div>
        ) : null}
      </div>

      <IntakeContextFields value={form.intakeContext} disabled={!canEditDraft}
        onChange={(key, value) => setForm(prev => ({ ...prev, intakeContext: { ...prev.intakeContext, [key]: value } }))} />
      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={handleNext}
          disabled={!isUuid(escolaId) || saving}
          className="rounded-xl bg-amber px-5 py-2.5 text-sm font-bold text-amber-950 shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
        >
          Continuar para turma
        </button>
      </div>
    </div>
  );
}

/** =========================
 * Step 2: Fit Acadêmico
 * ========================= */

type RefItem = { id: string; nome: string; curso_id?: string | null };
type TurmaVaga = {
  opcoes_curriculares_turma?: CohortChoices;
  id: string;
  nome: string;
  turma_codigo?: string | null;
  turno?: string | null;
  vagas_disponiveis?: number | null;
  curso_id?: string | null;
  classe_id?: string | null;
  curso_nome?: string | null;
  classe_nome?: string | null;
  ano_letivo?: number | null;
};

function Step2FitAcademico(props: {
  onBack: () => void;
  onNext: () => void;
  escolaId: string;
  candidaturaId: string | null;
  setTurmaId: (id: string | null) => void;
  setCohortChoices: (choices: CohortChoices | null) => void;
  confirmedCohortChoices: CohortChoices | null;
  confirmedTurmaId: string | null;
  confirmedCursoId: string | null;
  confirmedClasseId: string | null;
  setCursoId: (id: string | null) => void;
  setClasseId: (id: string | null) => void;
  initialData: CandidaturaDraft | null;
  canEditDraft: boolean;
  hydrated: boolean;
  draftScope?: string | null;
}) {
  const {
    draftScope,
    onBack,
    onNext,
    escolaId,
    candidaturaId,
    setTurmaId,
    setCohortChoices,
    confirmedCohortChoices,
    confirmedTurmaId,
    confirmedCursoId,
    confirmedClasseId,
    setCursoId,
    setClasseId,
    initialData,
    canEditDraft,
    hydrated,
  } = props;

  const [cursos, setCursos] = useState<RefItem[]>([]);
  const [classes, setClasses] = useState<RefItem[]>([]);
  const [turmas, setTurmas] = useState<TurmaVaga[]>([]);
  const [cohortGroups, setCohortGroups] = useState<CohortGroup[]>([]);
  const [cohortChoices, setLocalCohortChoices] = useState<CohortChoices>({});
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const requestScopeRef = useRef(0);
  const restoredTurmaRef = useRef(confirmedTurmaId);
  const restoredCursoRef = useRef(confirmedCursoId);
  const restoredClasseRef = useRef(confirmedClasseId);
  const [classesComPreco, setClassesComPreco] = useState<string[]>([]);

  const [sel, setSel] = useState({
    cursoId: confirmedCursoId ?? "",
    classeId: confirmedClasseId ?? "",
    turmaId: confirmedTurmaId ?? "",
    percentagemDesconto: 0,
    motivoDesconto: "",
  });

  const [loadingCfg, setLoadingCfg] = useState(false);
  const [loadingVagas, setLoadingVagas] = useState(false);
  const [persistedFit, setPersistedFit] = useState<typeof sel | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localRestored, setLocalRestored] = useState(false);
  useBalcaoDraftForm("enrollment.academic", sel, persistedFit ?? {
    cursoId: "", classeId: "", turmaId: "", percentagemDesconto: 0, motivoDesconto: "",
  }, { submitting: saving, enabled: hydrated && canEditDraft });

  // hydrate initial
  useEffect(() => {
    if (!initialData) return;
    const hydratedFit = {
      cursoId: restoredCursoRef.current ?? initialData.curso_id ?? "",
      classeId: restoredClasseRef.current ?? initialData.classe_id ?? "",
      turmaId: restoredTurmaRef.current ?? initialData.turma_preferencial_id ?? "",
      percentagemDesconto: initialData.percentagem_desconto ?? 0,
      motivoDesconto: initialData.motivo_desconto ?? "",
    };
    setSel(hydratedFit);
    setPersistedFit(hydratedFit);
    setCursoId(hydratedFit.cursoId || null);
    setClasseId(hydratedFit.classeId || null);
    if (hydratedFit.turmaId) setTurmaId(hydratedFit.turmaId);
  }, [initialData, setClasseId, setCursoId, setTurmaId]);

  useEffect(() => {
    if (!hydrated || initialData || !isUuid(escolaId)) return;
    const cached = readLocalDraft(escolaId, draftScope);
    if (cached?.fit) {
      setSel((prev) => ({
        ...prev,
        cursoId: restoredCursoRef.current ?? cached.fit?.cursoId ?? prev.cursoId,
        classeId: restoredClasseRef.current ?? cached.fit?.classeId ?? prev.classeId,
        turmaId: restoredTurmaRef.current ?? cached.fit?.turmaId ?? prev.turmaId,
        percentagemDesconto: cached.fit?.percentagemDesconto ?? prev.percentagemDesconto,
        motivoDesconto: cached.fit?.motivoDesconto ?? prev.motivoDesconto,
      }));
      const hasAny = Boolean(cached.fit?.cursoId || cached.fit?.classeId || cached.fit?.turmaId);
      if (hasAny) setLocalRestored(true);
      if (restoredCursoRef.current ?? cached.fit?.cursoId) setCursoId(restoredCursoRef.current ?? cached.fit?.cursoId ?? null);
      if (restoredClasseRef.current ?? cached.fit?.classeId) setClasseId(restoredClasseRef.current ?? cached.fit?.classeId ?? null);
      if (restoredTurmaRef.current ?? cached.fit?.turmaId) setTurmaId(restoredTurmaRef.current ?? cached.fit?.turmaId ?? null);
    }
  }, [hydrated, initialData, escolaId, draftScope, setClasseId, setCursoId, setTurmaId]);

  // load cursos/classes
  useEffect(() => {
    if (!isUuid(escolaId)) {
      setError("Contexto inválido: escolaId não é UUID.");
      return;
    }

    (async () => {
      setLoadingCfg(true);
      setError(null);
      const res = await fetch(`/api/secretaria/admissoes/config?escolaId=${encodeURIComponent(escolaId)}`);
      const json = await res.json().catch(() => ({}));
      setLoadingCfg(false);

      if (!res.ok) {
        setError(json?.error ?? "Falha ao carregar cursos e classes.");
        return;
      }

      setCursos(Array.isArray(json?.cursos) ? json.cursos : []);
      setClasses(Array.isArray(json?.classes) ? json.classes : []);
    })();
  }, [escolaId]);

  // load turmas/vagas (scope-bound; stale responses cannot restore a turma).
  const requestedScope = [escolaId, initialData?.ano_letivo ?? "", sel.cursoId, sel.classeId].join(":");
  const scopeReady = loadedScope === requestedScope && !loadingVagas;
  useEffect(() => {
    const requestId = ++requestScopeRef.current;
    const controller = new AbortController();
    setLoadedScope(null);
    setTurmas([]);
    setCohortGroups([]);
    setLocalCohortChoices({});
    if (!isUuid(escolaId) || !safeUuid(sel.cursoId)) {
      setLoadingVagas(false);
      return () => controller.abort();
    }
    setLoadingVagas(true);
    setError(null);
    (async () => {
      try {
        const params = new URLSearchParams({ escolaId, cursoId: sel.cursoId });
        if (initialData?.ano_letivo) params.set("ano", String(initialData.ano_letivo));
        if (safeUuid(sel.classeId)) {
          params.set("classeId", sel.classeId);
          params.set("curricular", "1");
        }
        const res = await fetch("/api/secretaria/admissoes/vagas?" + params.toString(), {
          cache: "no-store", signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted || requestId !== requestScopeRef.current) return;
        if (!res.ok) throw new Error("Não foi possível carregar as turmas.");
        const rows: TurmaVaga[] = Array.isArray(json?.items) ? json.items : [];
        const groups = json?.meta?.grupos_curriculares;
        if (safeUuid(sel.classeId) && !Array.isArray(groups)) throw new Error("Não foi possível carregar as opções curriculares.");
        const resolvedGroups: CohortGroup[] = Array.isArray(groups) ? groups : [];
        const preferred = rows.find(row => row.id === sel.turmaId);
        const restored = confirmedCohortChoices ?? preferred?.opcoes_curriculares_turma;
        setCohortGroups(resolvedGroups);
        setLocalCohortChoices(initialCohortChoices(resolvedGroups, restored));
        setTurmas(rows);
        setClassesComPreco(Array.isArray(json?.meta?.classesComPreco) ? json.meta.classesComPreco : []);
        setLoadedScope(requestedScope);
      } catch (cause) {
        if (!controller.signal.aborted && requestId === requestScopeRef.current) {
          setError(cause instanceof Error ? cause.message : "Não foi possível carregar as turmas.");
        }
      } finally {
        if (!controller.signal.aborted && requestId === requestScopeRef.current) setLoadingVagas(false);
      }
    })();
    return () => controller.abort();
    // The selected turma is a restoration hint, not a fetch dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedScope]);

  const cohortComplete = validCohortChoices(cohortGroups, cohortChoices);
  const compatibleTurmas = useMemo(() => scopeReady && safeUuid(sel.classeId)
    ? compatibleCohortTurmas(turmas, cohortGroups, cohortChoices) : [],
    [scopeReady, sel.classeId, turmas, cohortGroups, cohortChoices]);
  const selectedCompatibleTurma = compatibleTurmas.find(row => row.id === sel.turmaId);

  const updateDraft = useCallback(
    async (patch: { 
      curso_id?: string; 
      classe_id?: string; 
      turma_preferencial_id?: string;
      percentagem_desconto?: number;
      motivo_desconto?: string;
    }) => {
      if (!isUuid(escolaId)) {
        setError("Contexto inválido: escolaId não é UUID.");
        return;
      }
      if (!canEditDraft) {
        setError("Candidatura submetida: alterações não permitidas.");
        return;
      }
      if (!safeUuid(candidaturaId)) {
        setError("Salve o rascunho no Passo 1 para gerar a candidatura antes de escolher o fit acadêmico.");
        return;
      }

      const payload = pickDefined({
        escolaId,
        candidaturaId,
        source: "walkin",
        curso_id: safeUuid(patch.curso_id),
        classe_id: safeUuid(patch.classe_id),
        turma_preferencial_id: safeUuid(patch.turma_preferencial_id),
        percentagem_desconto: patch.percentagem_desconto,
        motivo_desconto: patch.motivo_desconto,
      });

      setSaving(true);
      setError(null);
      const resp = await postJson<{ ok: boolean; candidatura_id?: string }>(
        "/api/secretaria/admissoes/draft",
        payload
      );
      setSaving(false);

      if (!resp.ok) {
        setError(resp.error);
      } else {
        setPersistedFit(current => ({ ...current ?? sel, ...{
          cursoId: patch.curso_id ?? sel.cursoId,
          classeId: patch.classe_id ?? sel.classeId,
          turmaId: patch.turma_preferencial_id ?? sel.turmaId,
          percentagemDesconto: patch.percentagem_desconto ?? sel.percentagemDesconto,
          motivoDesconto: patch.motivo_desconto ?? sel.motivoDesconto,
        }}));
      }
    },
    [escolaId, candidaturaId, canEditDraft, sel]
  );

  const onSelectCurso = (cursoId: string) => {
    setSel((p) => ({ ...p, cursoId, classeId: "", turmaId: "" }));
    setTurmaId(null);
    setCursoId(cursoId || null);
    setClasseId(null);
    setCohortChoices(null);
    setLocalCohortChoices({});
  };

  const onSelectClasse = (classeId: string) => {
    setSel((p) => ({ ...p, classeId, turmaId: "" }));
    setTurmaId(null);
    setClasseId(classeId || null);
    setCohortChoices(null);
    setLocalCohortChoices({});
  };

  const onSelectCohort = (key: string, id: string) => {
    setLocalCohortChoices(prev => ({ ...prev, [key]: id }));
    setSel(prev => ({ ...prev, turmaId: "" }));
    setTurmaId(null);
    setCohortChoices(null);
  };

  const onSelectTurma = async (turmaId: string) => {
    const candidate = compatibleTurmas.find(row => row.id === turmaId);
    if (!candidate || saving || !canEditDraft) return;
    setCohortChoices({ ...cohortChoices });
    setSel((p) => ({ ...p, turmaId }));
    setTurmaId(turmaId);
    const turma = candidate;
    const cursoId = turma?.curso_id || null;
    const classeId = turma?.classe_id || null;
    setCursoId(cursoId);
    setClasseId(classeId);
    
    // Explicitly update local state and DB with IDs to ensure sync
    await updateDraft({ 
      curso_id: cursoId || undefined, 
      classe_id: classeId || undefined, 
      turma_preferencial_id: turmaId,
      percentagem_desconto: sel.percentagemDesconto,
      motivo_desconto: sel.motivoDesconto,
    });
  };

  const onUpdateFinanceiro = async (patch: { percentagemDesconto?: number; motivoDesconto?: string }) => {
    const next = { ...sel, ...patch };
    setSel(next);
    await updateDraft({
      curso_id: next.cursoId || undefined,
      classe_id: next.classeId || undefined,
      turma_preferencial_id: next.turmaId || undefined,
      percentagem_desconto: next.percentagemDesconto,
      motivo_desconto: next.motivoDesconto,
    });
  };

  const canAdvance = Boolean(safeUuid(sel.turmaId) && safeUuid(candidaturaId) && selectedCompatibleTurma && cohortComplete && !saving && !error && scopeReady);

  useEffect(() => {
    if (!hydrated || !isUuid(escolaId)) return;
    writeLocalDraft(escolaId, {
      candidaturaId,
      fit: {
        cursoId: sel.cursoId,
        classeId: sel.classeId,
        turmaId: sel.turmaId,
        percentagemDesconto: sel.percentagemDesconto,
        motivoDesconto: sel.motivoDesconto,
      },
    }, draftScope);
  }, [hydrated, escolaId, draftScope, candidaturaId, sel.cursoId, sel.classeId, sel.turmaId, sel.percentagemDesconto, sel.motivoDesconto]);

  const classesFromTurmas = useMemo(() => {
    const map = new Map<string, RefItem>();
    turmas.forEach((turma) => {
      if (turma.classe_id) {
        map.set(turma.classe_id, {
          id: turma.classe_id,
          nome: turma.classe_nome || "Classe",
          curso_id: turma.curso_id ?? null,
        });
      }
    });
    return Array.from(map.values());
  }, [turmas]);

  const classOptions = useMemo(() => {
    const filtered = sel.cursoId
      ? classes.filter((c) => c.curso_id === sel.cursoId)
      : classes;
    const priceFiltered = classesComPreco.length > 0
      ? filtered.filter((c) => classesComPreco.includes(c.id))
      : filtered;
    if (priceFiltered.length > 0) return priceFiltered;
    return sel.cursoId
      ? classesFromTurmas.filter((c) => c.curso_id === sel.cursoId)
      : classesFromTurmas;
  }, [classes, classesComPreco, classesFromTurmas, sel.cursoId]);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">2 de 3</p>
          <h2 className="mt-1 text-base font-black text-foreground">Turma e condições</h2>
        </div>

        <div className="flex items-center gap-2 text-sm">
          {saving ? (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <RefreshCw className="h-4 w-4 animate-spin" />
              A guardar…
            </span>
          ) : null}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 text-red-600" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-red-700">Ocorreu um erro.</p>
              <p className="mt-1 break-words text-sm text-red-700/90">{error}</p>
            </div>
          </div>
        </div>
      )}

      {localRestored && !initialData && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-4">
          <p className="text-sm font-semibold text-emerald-700">
            Dados restaurados localmente após queda ou retorno.
          </p>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <select
          value={sel.cursoId}
          onChange={(e) => onSelectCurso(e.target.value)}
          disabled={loadingCfg || !safeUuid(candidaturaId) || !canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        >
          <option value="">Filtrar por curso</option>
          {cursos.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>

        <select
          value={sel.classeId}
          onChange={(e) => onSelectClasse(e.target.value)}
          disabled={loadingCfg || !safeUuid(candidaturaId) || !canEditDraft}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
        >
          <option value="">Filtrar por classe</option>
          {classOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
      </div>

      {scopeReady && safeUuid(sel.classeId) && cohortGroups.map(group => (
        <fieldset key={group.key} disabled={!canEditDraft || saving} className="space-y-2">
          <legend className="text-sm font-semibold text-foreground">{cohortGroupLabel(group.key)}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {group.options.map(option => {
              const active = cohortChoices[group.key] === option.id;
              return (
                <label key={option.id} className={["flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 text-sm font-medium transition",
                  active ? "border-amber/60 bg-amber/10 ring-1 ring-amber/25" : "border-border bg-card hover:border-amber/40"].join(" ")}>
                  <input type="radio" name={"cohort-" + group.key} checked={active}
                    onChange={() => onSelectCohort(group.key, option.id)} className="h-4 w-4 accent-klasse-gold" />
                  <span>{option.nome}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      {safeUuid(sel.classeId) && (loadingVagas || (scopeReady && cohortComplete)) && (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">{cohortGroups.length ? "Turmas compatíveis" : "Turmas disponíveis"}</h3>
          {loadingVagas ? (
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              A carregar…
            </span>
          ) : null}
        </div>

        <div className="space-y-2">
          {compatibleTurmas.map((t) => {
            const active = sel.turmaId === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => void onSelectTurma(t.id)}
                disabled={!canEditDraft || saving}
                className={[
                  "w-full rounded-xl border p-3 text-left text-sm transition",
                  active
                    ? "border-amber/60 bg-amber/10 ring-1 ring-amber/25"
                    : "border-border hover:border-amber/40",
                  !canEditDraft ? "cursor-not-allowed opacity-60" : "",
                ].join(" ")}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {t.turma_codigo ? `${t.turma_codigo} · ${t.nome}` : t.nome}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t.curso_nome ? `${t.curso_nome} · ` : ""}
                      {t.classe_nome ? `${t.classe_nome} · ` : ""}
                      {t.turno ? `Turno: ${t.turno}` : "Turno: —"}
                    </p>
                  </div>
                  <div className="shrink-0 text-xs text-muted-foreground">
                    Vagas: {t.vagas_disponiveis ?? "—"}
                  </div>
                </div>
              </button>
            );
          })}
          {!loadingVagas && compatibleTurmas.length === 0 && !error ? (
            <p className="text-sm text-muted-foreground">
              {cohortGroups.length ? "Sem turmas compatíveis." : "Sem turmas disponíveis."}
            </p>
          ) : null}
        </div>
      </div>
      )}

      <div className="space-y-4 rounded-xl border border-border bg-muted/60 p-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Opcional</p>
          <h3 className="mt-1 text-sm font-black text-foreground">Bolsa e descontos</h3>
          <p className="mt-1 text-xs text-muted-foreground">Use apenas quando existir uma condição financeira autorizada.</p>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-klasse-gold"
            checked={sel.percentagemDesconto === 100 && sel.motivoDesconto === "Bolsa integral"}
            disabled={!canEditDraft || saving}
            onChange={(event) => void onUpdateFinanceiro(event.target.checked
              ? { percentagemDesconto: 100, motivoDesconto: "Bolsa integral" }
              : { percentagemDesconto: 0, motivoDesconto: "" })} />
          <span>
            <span className="block text-sm font-semibold text-foreground">Bolsa integral de estudo</span>
            <span className="block text-xs text-muted-foreground">Isenta 100% das propinas do ano letivo. Não elimina a taxa de matrícula nem outros serviços.</span>
          </span>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Desconto (%)
            </label>
            <input
              type="number"
              min="0"
              max="100"
              value={sel.percentagemDesconto}
              onChange={(e) => {
                const val = Math.min(100, Math.max(0, Number(e.target.value)));
                onUpdateFinanceiro({ percentagemDesconto: val });
              }}
              disabled={!canEditDraft || saving || (sel.percentagemDesconto === 100 && sel.motivoDesconto === "Bolsa integral")}
              className="w-full rounded-xl border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
              placeholder="Ex: 15"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Motivo do Desconto
            </label>
            <select
              value={sel.motivoDesconto}
              onChange={(e) => {
                onUpdateFinanceiro({ motivoDesconto: e.target.value });
              }}
              disabled={!canEditDraft || saving || (sel.percentagemDesconto === 100 && sel.motivoDesconto === "Bolsa integral")}
              className="w-full rounded-xl border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-amber/20 focus:border-amber disabled:opacity-60"
            >
              <option value="">Sem desconto</option>
              <option value="Irmãos">Irmãos na Instituição</option>
              <option value="Bolsa Mérito">Bolsa de Mérito</option>
              <option value="Bolsa Social">Bolsa Social</option>
              <option value="Protocolo">Protocolo / Empresa</option>
              <option value="Outro">Outro motivo</option>
            </select>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          A bolsa integral é registada na matrícula do ano selecionado. Para outro ano letivo, a escola deve confirmar uma nova atribuição.
        </p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="rounded-xl bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-sm ring-1 ring-border hover:bg-muted"
        >
          Voltar
        </button>

        <button
          type="button"
          onClick={() => {
            if (!canAdvance || !selectedCompatibleTurma) return;
            setTurmaId(selectedCompatibleTurma.id);
            setCohortChoices({ ...cohortChoices });
            onNext();
          }}
          disabled={!canAdvance}
          className="rounded-xl bg-amber px-5 py-2.5 text-sm font-bold text-amber-950 shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
        >
          Rever cobrança
        </button>
      </div>
    </div>
  );
}

/** =========================
 * Step 3: Pagamento / Conversão
 * ========================= */

const formatConflictValue = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "-";
  return String(value);
};

const isActiveMatriculaStatus = (status: unknown) =>
  ["ativo", "ativa", "active"].includes(String(status ?? "").toLowerCase());

function ConflictField({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-foreground">
        {formatConflictValue(value)}
      </p>
    </div>
  );
}

function AdmissionDuplicateDialog({
  open,
  conflict,
  onOpenChange,
  onOpenExisting,
  onCorrectAdmission,
  onArchiveDuplicate,
  archiveLoading,
  actionError,
  elevated = false,
}: {
  open: boolean;
  conflict: AdmissionDuplicateConflict | null;
  onOpenChange: (open: boolean) => void;
  onOpenExisting: () => void;
  onCorrectAdmission: () => void;
  onArchiveDuplicate: () => void;
  archiveLoading: boolean;
  actionError: string | null;
  elevated?: boolean;
}) {
  const existing = conflict?.existing_matricula ?? null;
  const current = conflict?.current_candidatura ?? null;
  const isDraftConflict =
    conflict?.code === "ADMISSION_EXISTING_DRAFT" ||
    Boolean(existing?.candidatura_id && !isActiveMatriculaStatus(existing?.status));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent overlayClassName={elevated ? "z-[110]" : undefined} className={`max-h-[90vh] max-w-3xl overflow-y-auto border-none bg-card p-0 text-foreground shadow-2xl sm:rounded-2xl ${elevated ? "z-[110]" : ""}`}>
        <DialogHeader className="border-b border-border bg-muted/50 px-6 py-5">
          <DialogTitle className="text-xl font-bold text-foreground">
            {isDraftConflict
              ? "Já existe admissão em andamento"
              : "Já existe matrícula para este documento"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {isDraftConflict
              ? "Este registo coincide com um rascunho existente. Retome esse rascunho para finalizar a matrícula sem duplicar dados."
              : "Este registo coincide com uma matrícula ativa. Escolha a ação correta para continuar."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 px-6 py-5">
          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 p-4">
              <div className="mb-4 flex items-center gap-2">
                <span className="rounded-lg bg-emerald-100 p-2 text-emerald-700">
                  <Check className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-bold text-emerald-900">
                  {isDraftConflict ? "Rascunho existente" : "Matrícula existente"}
                </h3>
              </div>
              <div className="grid gap-3">
                <ConflictField label="Aluno" value={existing?.aluno_nome ?? existing?.nome_candidato} />
                <ConflictField label="Nº matrícula" value={existing?.numero_matricula} />
                <ConflictField label="Ano letivo" value={existing?.ano_letivo} />
                <ConflictField
                  label="Turma"
                  value={[
                    existing?.turma_nome,
                    existing?.turma_turno ? `Turno ${existing.turma_turno}` : null,
                  ].filter(Boolean).join(" · ")}
                />
                <ConflictField label="Documento" value={existing?.aluno_documento} />
                <ConflictField label="Telefone" value={existing?.aluno_telefone} />
              </div>
            </section>

            <section className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/60 p-4">
              <div className="mb-4 flex items-center gap-2">
                <span className="rounded-lg bg-amber-100 p-2 text-amber-700 dark:text-amber-300">
                  <AlertCircle className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-bold text-amber-900">Admissão atual</h3>
              </div>
              <div className="grid gap-3">
                <ConflictField label="Candidato" value={current?.nome_candidato} />
                <ConflictField label="Documento" value={current?.documento} />
                <ConflictField label="Telefone" value={current?.telefone} />
                <ConflictField label="Status" value={current?.status} />
                <ConflictField label="Candidatura" value={current?.id} />
              </div>
            </section>
          </div>

          {actionError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
              {actionError}
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2 border-t border-border bg-card px-6 py-4 sm:justify-between sm:space-x-0">
          <button
            type="button"
            onClick={onArchiveDuplicate}
            disabled={archiveLoading}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-card px-4 py-2 text-sm font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 disabled:opacity-60"
          >
            <Archive className="h-4 w-4" />
            {archiveLoading ? "A arquivar..." : "Arquivar duplicada"}
          </button>

          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <button
              type="button"
              onClick={onCorrectAdmission}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:border-amber/40"
            >
              <Edit3 className="h-4 w-4" />
              Corrigir dados
            </button>
            <button
              type="button"
              onClick={onOpenExisting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-950 hover:brightness-95"
            >
              <ExternalLink className="h-4 w-4" />
              {isDraftConflict ? "Retomar rascunho existente" : "Abrir aluno existente"}
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Step3Pagamento(props: {
  onBack: () => void;
  onReset: () => void;
  candidaturaId: string | null;
  turmaId: string | null;
  cohortChoices: CohortChoices | null;
  escolaId: string;
  secretariaBase: string;
  cursoId: string | null;
  classeId: string | null;
  anoLetivo?: number | null;
  candidaturaStatus?: string | null;
  initialData: CandidaturaDraft | null;
  resumeMode: boolean;
  onEditDados: () => void;
  setBaseCanEditDraft: (value: boolean) => void;
  setEditOverride: (value: boolean) => void;
  setResumeMode: (value: boolean) => void;
  onCompleted?: (alunoId?: string) => void;
  embedded?: boolean;
  onActionChange?: (actionId: BalcaoActionId) => void;
  onResumeDraft?: (id: string) => void;
}) {
  const {
    onBack,
    onReset,
    candidaturaId,
    turmaId,
    cohortChoices,
    escolaId,
    secretariaBase,
    cursoId,
    classeId,
    anoLetivo,
    candidaturaStatus,
    initialData,
    resumeMode,
    onEditDados,
    setBaseCanEditDraft,
    setEditOverride,
    setResumeMode,
    onCompleted,
    embedded = false,
    onActionChange,
    onResumeDraft,
  } = props;

  const [payment, setPayment] = useState({
    metodo_pagamento: "CASH",
    comprovativo_url: "",
    amount: "",
    referencia: "",
    parcial: false,
  });

  const [cobranca, setCobranca] = useState({ mensalidades: true, servicos: true });
  const [loading, setLoading] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [postAction, setPostAction] = useState<EnrollmentPostAction | null>(null);
  const [result, setResult] = useState<SimpleResult | null>(null);
  const [postActionDocumentError, setPostActionDocumentError] = useState<string | null>(null);
  const [duplicateConflict, setDuplicateConflict] = useState<AdmissionDuplicateConflict | null>(null);
  const [duplicateActionError, setDuplicateActionError] = useState<string | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [priceHint, setPriceHint] = useState<string | null>(null);
  const [servicos, setServicos] = useState<Array<{ id: string; codigo: string; nome: string; descricao?: string | null; preco: number }>>([]);
  const [servicosSelecionados, setServicosSelecionados] = useState<string[]>([]);
  const [mensalidadesPreview, setMensalidadesPreview] = useState<Array<{
    competencia: string;
    ano: number;
    mes: number;
    data_vencimento: string;
    valor_base: number;
    valor: number;
  }>>([]);
  const [mensalidadesSelecionadas, setMensalidadesSelecionadas] = useState<string[]>([]);
  const [priceLoading, setPriceLoading] = useState(false);
  const router = useRouter();
  const contextualHref = useCallback((path: string) => {
    const contextualPath = toContextualPortalPath(path, secretariaBase);
    const schoolRoot = secretariaBase.includes("/escola/")
      ? secretariaBase.slice(0, secretariaBase.lastIndexOf("/"))
      : "";
    return `${schoolRoot}${contextualPath}`;
  }, [secretariaBase]);

  useEffect(() => {
    const canResolveByTurma = isUuid(turmaId);
    const canResolveByCursoClasse = isUuid(cursoId) && isUuid(classeId);
    if (!isUuid(escolaId) || (!canResolveByTurma && !canResolveByCursoClasse)) {
      setPriceHint(null);
      setPriceLoading(false);
      return;
    }

    const controller = new AbortController();

    (async () => {
      try {
        setPriceLoading(true);
        setPriceHint(null);
        setMensalidadesPreview([]);
        setMensalidadesSelecionadas([]);
        setCobranca({ mensalidades: true, servicos: true });
        if (!payment.parcial) {
          setPayment((p) => ({ ...p, amount: "" }));
        }

        const params = new URLSearchParams({ escola_id: escolaId });

        if (isUuid(turmaId)) params.set("turma_id", turmaId);
        if (isUuid(cursoId)) params.set("curso_id", cursoId);
        if (isUuid(classeId)) params.set("classe_id", classeId);

        if (anoLetivo) {
          params.set("ano", String(anoLetivo));
        }
        if (Number(initialData?.percentagem_desconto ?? 0) > 0) {
          params.set("desconto", String(initialData?.percentagem_desconto ?? 0));
        }

        const res = await fetch(`/api/financeiro/orcamento/matricula?${params.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });

        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) {
          setPriceHint(null);
          return;
        }

        const valorMatricula = Number(json?.data?.valor_matricula ?? 0);
        setCobranca({ mensalidades: json?.data?.cobra_mensalidades !== false, servicos: json?.data?.cobra_servicos !== false });
        const mensalidades = Array.isArray(json?.data?.mensalidades)
          ? json.data.mensalidades.filter((item: any) =>
              typeof item?.competencia === "string" && Number(item?.valor ?? 0) > 0,
            )
          : [];
        setMensalidadesPreview(mensalidades);
        if (valorMatricula > 0) {
          setPriceHint(String(valorMatricula));
          if (!payment.parcial) {
            setPayment((p) => ({ ...p, amount: String(valorMatricula) }));
          }
        } else {
          setPriceHint(null);
        }
      } catch (err: unknown) {
        if (typeof err === "object" && err && "name" in err && err.name === "AbortError") return;
        setPriceHint(null);
      } finally {
        if (!controller.signal.aborted) {
          setPriceLoading(false);
        }
      }
    })();

    return () => controller.abort();
  }, [escolaId, turmaId, cursoId, classeId, anoLetivo, payment.parcial]);

  useEffect(() => {
    if (!isUuid(escolaId)) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/escola/${escolaId}/admin/servicos?ativo=true`, { signal: controller.signal, cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        const rows = Array.isArray(json?.items) ? json.items : Array.isArray(json?.data) ? json.data : Array.isArray(json?.servicos) ? json.servicos : [];
        setServicos(rows
          .filter((service: { ativo?: boolean; valor_base?: number }) => service.ativo !== false && Number(service.valor_base ?? 0) > 0)
          .filter((service: { codigo?: string }) => !["SERV_MATRICULA", "SERV_REMATRICULA"].includes(String(service.codigo)))
          .map((service: { id: string; codigo: string; nome: string; descricao?: string | null; valor_base: number }) => ({ ...service, preco: Number(service.valor_base) })));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) setServicos([]);
      }
    })();
    return () => controller.abort();
  }, [escolaId]);

  const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === "checkbox") {
      const checked = (e.target as HTMLInputElement).checked;
      setPayment((p) => {
        const next = { ...p, [name]: checked };
        if (!checked && priceHint) {
          next.amount = String(priceHint);
        }
        return next;
      });
      return;
    }
    setPayment((p) => ({ ...p, [name]: value }));
  };

  const statusNormalized = String(candidaturaStatus ?? '').toLowerCase();

  const canFinalize = useMemo(() => {
    if (!isUuid(candidaturaId) || !isUuid(turmaId)) return false;
    if (['matriculado', 'aguardando_pagamento'].includes(statusNormalized)) return false;
    return true;
  }, [candidaturaId, turmaId, statusNormalized]);

  const extrasTotal = servicos
    .filter((service) => servicosSelecionados.includes(service.id))
    .reduce((sum, service) => sum + service.preco, 0);
  const mensalidadesTotal = mensalidadesPreview
    .filter((item) => mensalidadesSelecionadas.includes(item.competencia))
    .reduce((sum, item) => sum + Number(item.valor ?? 0), 0);
  const totalComExtras = (Number(priceHint ?? 0) || 0) + extrasTotal + mensalidadesTotal;
  const totalConhecido = Boolean(priceHint) || (!priceLoading && !cobranca.mensalidades);
  const nadaAPagar = totalConhecido && totalComExtras === 0;

  const amountValue = Number(payment.amount) || 0;
  const checkoutBlockedReason =
    !canFinalize
      ? "Selecione uma turma válida antes de concluir."
      : nadaAPagar ? null
      : payment.metodo_pagamento === "TPA" && !payment.referencia.trim()
        ? "Informe a referência do TPA."
        : payment.metodo_pagamento === "TRANSFERENCIA" && !payment.comprovativo_url.trim()
          ? "Adicione o comprovativo da transferência."
          : payment.parcial && amountValue <= 0
            ? "Informe o valor recebido."
            : payment.parcial && priceHint && amountValue >= Number(priceHint)
              ? "O pagamento parcial deve ser menor que o valor da matrícula."
              : null;

  const toggleMensalidade = (competencia: string) => {
    const index = mensalidadesPreview.findIndex((item) => item.competencia === competencia);
    if (index < 0) return;
    setMensalidadesSelecionadas((current) => {
      const selected = current.includes(competencia);
      // Propinas são sempre pagas em ordem: marcar um mês inclui os anteriores;
      // desmarcar um mês remove também todos os meses posteriores.
      return selected
        ? mensalidadesPreview.slice(0, index).map((item) => item.competencia)
        : mensalidadesPreview.slice(0, index + 1).map((item) => item.competencia);
    });
    setPayment((current) => ({ ...current, parcial: false, amount: "" }));
  };

  const openExistingAluno = () => {
    const existingCandidaturaId = duplicateConflict?.existing_matricula?.candidatura_id;
    const existingStatus = duplicateConflict?.existing_matricula?.status;
    const shouldResumeDraft =
      duplicateConflict?.code === "ADMISSION_EXISTING_DRAFT" ||
      Boolean(existingCandidaturaId && !isActiveMatriculaStatus(existingStatus));

    if (shouldResumeDraft && isUuid(existingCandidaturaId)) {
      if (embedded && onResumeDraft) {
        setDuplicateConflict(null);
        onResumeDraft(existingCandidaturaId);
      } else {
        router.push(`${secretariaBase}/admissoes/nova?candidaturaId=${existingCandidaturaId}`);
      }
      return;
    }

    const alunoId = duplicateConflict?.existing_matricula?.aluno_id;
    if (isUuid(alunoId)) {
      if (embedded) {
        setDuplicateConflict(null);
        onCompleted?.(alunoId);
      } else {
        router.push(`${secretariaBase}/alunos/${alunoId}`);
      }
      return;
    }

    if (embedded) {
      onActionChange?.("desk");
    } else {
      router.push(`${secretariaBase}/alunos`);
    }
  };

  const correctDuplicateAdmission = () => {
    setDuplicateConflict(null);
    setDuplicateActionError(null);
    setResult(null);
    void onEditDados();
  };

  const archiveDuplicateAdmission = async () => {
    if (!isUuid(candidaturaId)) {
      setDuplicateActionError("Candidatura inválida.");
      return;
    }

    setArchiveLoading(true);
    setDuplicateActionError(null);
    const existing = duplicateConflict?.existing_matricula;
    const resp = await postJson<SimpleResult>("/api/secretaria/admissoes/archive", {
      candidatura_id: candidaturaId,
      motivo: [
        duplicateConflict?.code === "ADMISSION_EXISTING_DRAFT"
          ? "Duplicada: rascunho existente detectado na finalização."
          : "Duplicada: matrícula existente detectada na finalização.",
        existing?.matricula_id ? `matricula_id=${existing.matricula_id}` : null,
        existing?.numero_matricula ? `numero=${existing.numero_matricula}` : null,
        existing?.candidatura_id ? `candidatura_original=${existing.candidatura_id}` : null,
      ].filter(Boolean).join(" "),
    });
    setArchiveLoading(false);

    if (!resp.ok) {
      setDuplicateActionError(resp.error);
      return;
    }

    setDuplicateConflict(null);
    if (embedded) {
      onReset();
      onActionChange?.("admissions");
    } else {
      router.push(`${secretariaBase}/admissoes`);
    }
  };

  const handleFinalizarMatricula = async () => {
    if (!canFinalize) {
      setResult({ ok: false, error: "Candidatura ou turma inválida." });
      return;
    }
    const amountValue = payment.amount ? Number(payment.amount) : null;
    if (payment.parcial && !nadaAPagar) {
      if (!amountValue || amountValue <= 0) {
        setResult({ ok: false, error: "Informe o valor pago." });
        return;
      }
      if (priceHint && amountValue >= Number(priceHint)) {
        setResult({ ok: false, error: "Pagamento parcial deve ser menor que o valor total." });
        return;
      }
    }

    setLoading(true);
    const idempotencyKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

    const convertPayload = pickDefined({
      candidatura_id: candidaturaId,
      turma_id: turmaId,
      opcoes_curriculares_turma: cohortChoices ?? undefined,
      metodo_pagamento: nadaAPagar ? "CASH" : payment.metodo_pagamento,
      comprovativo_url: nadaAPagar ? undefined : payment.comprovativo_url,
      referencia: nadaAPagar ? undefined : payment.referencia,
      servicos_ids: servicosSelecionados,
      mensalidades_competencias: mensalidadesSelecionadas,
      amount: !nadaAPagar && payment.parcial && payment.amount ? Number(payment.amount) : undefined,
      parcial: (!nadaAPagar && payment.parcial) || undefined,
    });

    const convertResp = await postJson<SimpleResult>(
      "/api/secretaria/admissoes/convert",
      convertPayload,
      { "Idempotency-Key": idempotencyKey }
    );

    setLoading(false);
    if (!convertResp.ok) {
      const responseCode = typeof convertResp.raw?.code === "string" ? convertResp.raw.code : null;
      if (responseCode === "CURRICULAR_COHORT_CHOICE_MISMATCH") {
        setResult({ ok: false, error: "Reveja a disciplina optativa e a turma.", code: responseCode });
        return;
      }
      if (responseCode === "ADMISSION_ALREADY_MATRICULATED" || responseCode === "ADMISSION_EXISTING_DRAFT") {
        const existingMatricula = isJsonRecord(convertResp.raw?.existing_matricula)
          ? (convertResp.raw.existing_matricula as ExistingMatriculaConflict)
          : null;
        const currentCandidatura = isJsonRecord(convertResp.raw?.current_candidatura)
          ? (convertResp.raw.current_candidatura as CurrentCandidaturaConflict)
          : null;
        setDuplicateConflict({
          code: responseCode,
          error: convertResp.error,
          details: typeof convertResp.raw?.details === "string" ? convertResp.raw.details : null,
          existing_matricula: existingMatricula,
          current_candidatura: currentCandidatura,
        });
        setDuplicateActionError(null);
        return;
      }

      const recoverableConversionCodes = new Set([
        "FINANCIAL_ENTRY_DATE_CONFLICT",
        "FINANCIAL_START_OUTSIDE_ACADEMIC_CALENDAR",
        "ACADEMIC_CALENDAR_NOT_CONFIGURED",
        "ACADEMIC_CALENDAR_YEAR_MISMATCH",
      ]);
      const shouldReopen = convertResp.status >= 500 || (responseCode ? recoverableConversionCodes.has(responseCode) : false);
      if (shouldReopen && isUuid(candidaturaId)) {
        try {
          const reopenResp = await postJson<SimpleResult>(
            "/api/secretaria/admissoes/reabrir",
            { candidatura_id: candidaturaId }
          );
          if (!reopenResp.ok) {
            const calendarIssue = responseCode === "ACADEMIC_CALENDAR_NOT_CONFIGURED" || responseCode === "ACADEMIC_CALENDAR_YEAR_MISMATCH";
            setResult({
              ok: false,
              error: "A candidatura foi preservada, mas não foi possível reabrir automaticamente.",
              details: convertResp.error,
              code: responseCode ?? undefined,
              action: calendarIssue
                ? { id: "open_academic_calendar", label: "Rever calendário MED" }
                : { id: "review_admission", label: "Rever matrícula" },
            });
            return;
          }
          setBaseCanEditDraft(true);
          setEditOverride(true);
          setResumeMode(false);
          const requiresCalendarAction = responseCode === "ACADEMIC_CALENDAR_NOT_CONFIGURED" || responseCode === "ACADEMIC_CALENDAR_YEAR_MISMATCH";
          setResult({
            ok: false,
            error: requiresCalendarAction
              ? "A candidatura foi reaberta. Corrija o calendário MED da turma e tente novamente."
              : "A candidatura foi reaberta para ajuste antes de tentar novamente.",
            details: convertResp.error,
            code: responseCode ?? undefined,
            action: requiresCalendarAction
              ? { id: "open_academic_calendar", label: "Corrigir calendário MED" }
              : { id: "review_admission", label: "Rever matrícula" },
          });
          return;
        } catch {}
      }
      return setResult({ ok: false, error: convertResp.error });
    }
    // Keep the success screen and its receipt actions visible until the user
    // explicitly continues. The Balcão success callback switches to "desk"
    // and would otherwise unmount the receipt before it could be printed.
    setResult({
      ...convertResp.data,
      message: convertResp.data.message ?? "Matrícula concluída pela secretaria.",
    });
  };

  const handleSaveForLater = async () => {
    if (!isUuid(candidaturaId)) {
      setResult({ ok: false, error: "Candidatura inválida." });
      return;
    }

    setLoading(true);
    const resp = await postJson<SimpleResult>("/api/secretaria/admissoes/save_for_later", {
      candidatura_id: candidaturaId,
    });
    setLoading(false);

    if (!resp.ok) return setResult({ ok: false, error: resp.error });
    setResult(resp.data);
  };

  if (result) {
    if (result.ok) {
      return (
        <div className="space-y-6">
          <ConfirmacaoContextual
            acaoId="matricula.confirmada"
            contexto={{
              nome: initialData?.nome_candidato || "Candidato",
              turma: initialData?.classes?.nome || "Turma",
              anoLetivo: anoLetivo || "2025/2026",
            }}
            onClose={() => {}}
          />

          <FluxoPosAccao
            acaoId="matricula.confirmada"
            ocultar={cobranca.mensalidades ? [] : ["registar_propina"]}
            contexto={{
              nome: initialData?.nome_candidato || "Candidato",
              turma: initialData?.classes?.nome || "Turma",
              anoLetivo: anoLetivo || "2025/2026",
            }}
            onEscolher={async (passo: Passo) => {
              if (passo.id === "emitir_boletim") {
                setPostActionDocumentError(null);
                if (result.comprovante?.printUrl) {
                  // Documento já emitido: a impressão nunca gera outra cobrança.
                  window.open(result.comprovante.printUrl, "_blank", "noopener,noreferrer");
                } else {
                  // O atalho do pós-matrícula não tem um motor de emissão próprio.
                  const params = new URLSearchParams({ tipo: "comprovante_matricula" });
                  if (result.aluno_id) params.set("alunoId", result.aluno_id);
                  const academicYearId = new URLSearchParams(window.location.search).get(ACADEMIC_YEAR_PARAM);
                  if (academicYearId) params.set(ACADEMIC_YEAR_PARAM, academicYearId);
                  router.push(`${secretariaBase}/documentos?${params.toString()}`);
                }
              } else if (passo.id === "registar_propina") {
                if (embedded && onActionChange) onActionChange("payment");
                else setShowPaymentModal(true);
              } else if (passo.id === "liberar_portal") {
                setPostAction("portal");
              } else if (passo.id === "lancar_notas") {
                if (embedded && onActionChange) onActionChange("grade");
                else setPostAction("notas");
              } else if (passo.id === "nova_matricula") {
                onReset();
              }
            }}
            onDismiss={() => {
              if (embedded && onActionChange) onActionChange("desk");
              else router.push(`${secretariaBase}/matriculas`);
            }}
          />

          {postActionDocumentError && (
            <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              {postActionDocumentError}
            </div>
          )}
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            {result.payment_status !== "not_required" && <>
            <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Resumo dos itens pagos</p>
            <div className="mt-3 divide-y divide-border">
              {(result.itens_pagamento ?? []).map((item, index) => (
                <div key={`${item.nome ?? item.descricao ?? 'item'}-${index}`} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <span className="text-muted-foreground">{item.nome ?? item.descricao ?? 'Serviço escolar'}{Number(item.quantidade ?? 1) > 1 ? ` × ${item.quantidade}` : ''}</span>
                  <strong className="text-foreground">{formatAoa(Number(item.preco ?? item.valor ?? 0) * Number(item.quantidade ?? 1))}</strong>
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-sm font-black">
              <span>{result.itens_pagamento?.length ?? 0} item(ns) · {Math.max((result.itens_pagamento?.length ?? 0) - 1, 0)} serviço(s) · Total</span><span>{formatAoa(result.valor_total)}</span>
            </div>
            </>}
            <div className="mt-4 flex flex-wrap gap-2">
              {result.comprovante?.printUrl && <a href={result.comprovante.printUrl} target="_blank" rel="noreferrer" className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white">Abrir comprovante</a>}
              {result.recibo?.ok && result.recibo.print_url && <a href={result.recibo.print_url} target="_blank" rel="noreferrer" className="rounded-xl bg-foreground px-4 py-2 text-xs font-black text-background">Abrir recibo</a>}
              <button
                type="button"
                onClick={() => {
                  if (embedded) {
                    if (onCompleted) onCompleted(result.aluno_id);
                    else onActionChange?.("desk");
                  } else {
                    router.push(`${secretariaBase}/matriculas`);
                  }
                }}
                className="rounded-xl border border-border px-4 py-2 text-xs font-black text-foreground"
              >
                {embedded ? "Continuar atendimento" : "Fechar"}
              </button>
            </div>
            {result.recibo?.status === 'pending' && (
              <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                Pagamento registado. O recibo está em preparação e pode ser consultado sem repetir o pagamento.
              </p>
            )}
            {result.recibo?.status === 'error' && (
              <p className="mt-3 text-xs text-muted-foreground">
                O pagamento foi registado. A emissão do recibo pode ser recuperada sem repetir a operação.
              </p>
            )}
            {result.pagamento_id && !result.recibo?.ok && (
              <AdmissionReceiptRecovery pagamentoId={result.pagamento_id} escolaId={escolaId} />
            )}
          </div>

          <Dialog open={showPaymentModal} onOpenChange={setShowPaymentModal}>
            <DialogContent overlayClassName={embedded ? "z-[110]" : undefined} className={`max-w-4xl max-h-[90vh] overflow-y-auto border-none bg-card p-0 text-foreground shadow-2xl rounded-2xl ${embedded ? "z-[110]" : ""}`}>
              <DialogHeader className="p-6 bg-muted/50 border-b border-border">
                <DialogTitle className="text-xl font-bold text-foreground">Registar Pagamento de Matrícula</DialogTitle>
              </DialogHeader>
              <div className="p-0 min-h-[500px]">
                {result.aluno_id && (
                  <BalcaoAtendimento 
                    escolaId={escolaId} 
                    selectedAlunoId={result.aluno_id}
                    showSearch={false}
                    embedded
                  />
                )}
              </div>
            </DialogContent>
          </Dialog>

          {result.aluno_id && (
            <EnrollmentPostActionModal
              elevated={embedded}
              open={Boolean(postAction)}
              onOpenChange={(open) => { if (!open) setPostAction(null); }}
              action={postAction}
              escolaId={escolaId}
              alunoId={result.aluno_id}
              alunoNome={initialData?.nome_candidato || "Aluno"}
              turmaId={turmaId}
              onPayment={() => {
                setPostAction(null);
                setShowPaymentModal(true);
              }}
            />
          )}
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Não foi possível concluir</h2>
          <p className="text-sm font-semibold text-red-700 dark:text-red-300">{result.error}</p>
        </div>
        {embedded && result.action?.id === "open_academic_calendar" && (
          <AdmissionCalendarResolution
            escolaId={escolaId}
            anoLetivo={anoLetivo ?? null}
            issue={result.code === "ACADEMIC_CALENDAR_YEAR_MISMATCH"
              ? "ACADEMIC_CALENDAR_YEAR_MISMATCH"
              : "ACADEMIC_CALENDAR_NOT_CONFIGURED"}
            message={result.details || result.error}
            onReviewTurma={() => { setResult(null); onBack(); }}
            onResume={() => setResult(null)}
          />
        )}
        {embedded && (result.code === "FINANCIAL_ENTRY_DATE_CONFLICT" || result.code === "FINANCIAL_START_OUTSIDE_ACADEMIC_CALENDAR") && (
          <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-foreground dark:border-amber-500/40 dark:bg-amber-500/10">
            <p className="font-semibold">A candidatura continua guardada. Reveja a turma e as condições financeiras aqui no Balcão.</p>
            <button type="button" onClick={() => { setResult(null); onBack(); }}
              className="mt-3 rounded-lg border border-border bg-card px-3 py-2 font-semibold text-foreground hover:bg-muted">
              Rever turma
            </button>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setResult(null);
              if (result.code === "CURRICULAR_COHORT_CHOICE_MISMATCH") {
                if (resumeMode) void onEditDados();
                else onBack();
              }
            }}
            className="rounded-xl bg-amber px-4 py-2 text-sm font-semibold text-amber-950 hover:brightness-95"
          >
            {result.code === "CURRICULAR_COHORT_CHOICE_MISMATCH" ? "Rever turma" : "Tentar novamente"}
          </button>
          {result.action?.id === "review_admission" && (
            <button
              type="button"
              onClick={() => setResult(null)}
              className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-2 text-sm font-semibold text-emerald hover:bg-amber/20"
            >
              {result.action.label}
            </button>
          )}
          {result.action?.id === "open_academic_calendar" && !embedded && (
            <button
              type="button"
              onClick={() => window.open(`/escola/${escolaId}/admin/configuracoes/calendario`, "_blank", "noopener,noreferrer")}
              className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-2 text-sm font-semibold text-emerald hover:bg-amber/20"
            >
              {result.action.label}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (embedded && onActionChange) onActionChange("desk");
              else router.push(`${secretariaBase}/admissoes`);
            }}
            className="rounded-xl border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:border-amber/40"
          >
            {embedded ? "Voltar à visão geral" : "Voltar ao radar"}
          </button>
        </div>

        {!result.ok && (
          <details className="rounded-xl bg-muted px-4 py-3 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-semibold text-muted-foreground">Detalhes técnicos</summary>
            <pre className="mt-2 whitespace-pre-wrap">{JSON.stringify(result, null, 2)}</pre>
          </details>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdmissionDuplicateDialog
        open={Boolean(duplicateConflict)}
        conflict={duplicateConflict}
        onOpenChange={(open) => {
          if (!open) {
            setDuplicateConflict(null);
            setDuplicateActionError(null);
          }
        }}
        onOpenExisting={openExistingAluno}
        onCorrectAdmission={correctDuplicateAdmission}
        onArchiveDuplicate={archiveDuplicateAdmission}
        archiveLoading={archiveLoading}
        actionError={duplicateActionError}
        elevated={embedded}
      />

      {resumeMode && (
        <div className="rounded-xl bg-card p-4 shadow-sm ring-1 ring-border">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-emerald">Resumo do Candidato</h3>
              <p className="text-xs text-muted-foreground">
                Dados bloqueados até ação explícita de edição.
              </p>
            </div>
            <button
              type="button"
              onClick={onEditDados}
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:border-amber/40"
            >
              Editar Dados
            </button>
          </div>

          <div className="mt-4 grid gap-3 text-sm md:grid-cols-2">
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <p className="text-[10px] uppercase text-muted-foreground">Nome</p>
              <p className="font-semibold text-foreground">
                {initialData?.nome_candidato || "—"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <p className="text-[10px] uppercase text-muted-foreground">Documento</p>
              <p className="font-semibold text-foreground">
                {[
                  initialData?.dados_candidato?.tipo_documento,
                  initialData?.dados_candidato?.numero_documento ?? initialData?.dados_candidato?.bi_numero,
                ]
                  .filter(Boolean)
                  .join(" • ") || "—"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <p className="text-[10px] uppercase text-muted-foreground">Curso</p>
              <p className="font-semibold text-foreground">
                {initialData?.cursos?.nome || "—"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <p className="text-[10px] uppercase text-muted-foreground">Classe</p>
              <p className="font-semibold text-foreground">
                {initialData?.classes?.nome || "—"}
              </p>
            </div>
          </div>
        </div>
      )}
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">3 de 3</p>
        <h2 className="mt-1 text-base font-black text-foreground">{nadaAPagar ? "Confirmação" : "Cobrança"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{nadaAPagar ? "Não há valores a pagar. Reveja os dados e confirme a matrícula." : "Reveja o total, escolha a forma de pagamento e confirme a matrícula."}</p>
      </div>

      <div className="grid gap-3">
        {cobranca.servicos && servicos.length > 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3">
              <p className="text-sm font-semibold text-foreground">Serviços a pagar com a matrícula</p>
              <p className="text-xs text-muted-foreground">Opcional. O preço é confirmado novamente no servidor.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {servicos.map((service) => {
                const checked = servicosSelecionados.includes(service.id);
                return (
                  <label key={service.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${checked ? "border-emerald/30 bg-emerald/5" : "border-border"}`}>
                    <input type="checkbox" checked={checked} onChange={() => { setServicosSelecionados((current) => checked ? current.filter((id) => id !== service.id) : [...current, service.id]); if (!checked) setPayment((current) => ({ ...current, parcial: false, amount: "" })); }} className="mt-1 h-4 w-4 rounded border-border text-emerald" />
                    <span className="min-w-0 text-sm"><span className="block font-semibold text-foreground">{service.nome}</span><span className="block text-xs text-muted-foreground">{service.descricao || service.codigo}</span><span className="mt-1 block font-semibold text-emerald">{service.preco.toLocaleString("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 })}</span></span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {mensalidadesPreview.length > 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3">
              <p className="text-sm font-semibold text-foreground">Mensalidades a pagar agora</p>
              <p className="text-xs text-muted-foreground">
                Opcional. Se marcar um mês, os meses anteriores também são incluídos para respeitar a ordem das propinas.
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {mensalidadesPreview.map((item, index) => {
                const checked = mensalidadesSelecionadas.includes(item.competencia);
                const label = new Intl.DateTimeFormat("pt-AO", { month: "long", year: "numeric", timeZone: "UTC" })
                  .format(new Date(Date.UTC(item.ano, item.mes - 1, 1)));
                return (
                  <label key={item.competencia} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${checked ? "border-emerald/30 bg-emerald/5" : "border-border"}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMensalidade(item.competencia)}
                      className="mt-1 h-4 w-4 rounded border-border text-emerald"
                    />
                    <span className="min-w-0 text-sm">
                      <span className="block font-semibold capitalize text-foreground">{label}</span>
                      <span className="block text-xs text-muted-foreground">Vence em {new Intl.DateTimeFormat("pt-AO").format(new Date(`${item.data_vencimento}T00:00:00Z`))}</span>
                      <span className="mt-1 block font-semibold text-emerald">
                        {Number(item.valor).toLocaleString("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 })}
                      </span>
                      {index === 0 ? <span className="mt-1 block text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Primeira competência</span> : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {!nadaAPagar && <>
        <div>
          <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Forma de pagamento</p>
          <div className="grid grid-cols-3 gap-2">
            {[
              ["CASH", "Numerário"],
              ["TPA", "TPA"],
              ["TRANSFERENCIA", "Transferência"],
            ].map(([value, label]) => {
              const active = payment.metodo_pagamento === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPayment((current) => ({
                    ...current,
                    metodo_pagamento: value,
                    referencia: "",
                    comprovativo_url: "",
                  }))}
                  className={[
                    "rounded-xl border px-3 py-2.5 text-xs font-bold transition",
                    active
                      ? "border-amber bg-amber/10 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-amber/40 hover:bg-amber/5",
                  ].join(" ")}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <label className={`flex items-center gap-2 text-xs text-muted-foreground ${servicosSelecionados.length > 0 || mensalidadesSelecionadas.length > 0 ? "opacity-50" : ""}`}>
          <input
            type="checkbox"
            name="parcial"
            checked={payment.parcial}
            onChange={onChange}
            disabled={servicosSelecionados.length > 0 || mensalidadesSelecionadas.length > 0}
            className="h-4 w-4 rounded border-border text-emerald focus:ring-amber/40"
          />
          Pagamento parcial
        </label>

        {payment.parcial ? (
          <div>
            <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Valor recebido
            </label>
            <input
              type="number"
              name="amount"
              value={payment.amount}
              onChange={onChange}
              placeholder="Valor pago"
              className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-amber focus:ring-4 focus:ring-amber/20"
            />
          </div>
        ) : (
          <div className="flex items-end justify-between gap-4 rounded-xl border border-border bg-muted/60 p-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Total a pagar</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {priceLoading
                  ? "A calcular o valor da turma…"
                  : extrasTotal > 0 || mensalidadesTotal > 0
                    ? "Matrícula + itens selecionados"
                    : "Valor da matrícula"}
              </p>
            </div>
            <strong className="text-xl font-black text-foreground">
              {totalConhecido
                ? totalComExtras.toLocaleString("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 })
                : priceLoading
                  ? "…"
                  : "A confirmar"}
            </strong>
          </div>
        )}

        {payment.metodo_pagamento === "TPA" ? (
          <div>
            <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Referência TPA *
            </label>
            <input
              type="text"
              name="referencia"
              value={payment.referencia}
              onChange={onChange}
              placeholder="Referência do talão"
              className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-amber focus:ring-4 focus:ring-amber/20"
            />
          </div>
        ) : null}

        {payment.metodo_pagamento === "TRANSFERENCIA" ? (
          <div>
            <label className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
              Comprovativo *
            </label>
            <input
              type="text"
              name="comprovativo_url"
              value={payment.comprovativo_url}
              onChange={onChange}
              placeholder="URL do comprovativo"
              className="w-full rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-amber focus:ring-4 focus:ring-amber/20"
            />
          </div>
        ) : null}
        </>}
      </div>


      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            disabled={loading}
            className="rounded-xl px-3 py-2.5 text-sm font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            Voltar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSaveForLater()}
              disabled={loading || !isUuid(candidaturaId)}
              className="rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-bold text-muted-foreground transition hover:bg-muted disabled:opacity-50"
            >
              Guardar para depois
            </button>
            <button
              type="button"
              onClick={() => void handleFinalizarMatricula()}
              disabled={loading || Boolean(checkoutBlockedReason)}
              className="rounded-xl bg-amber px-5 py-2.5 text-sm font-bold text-amber-950 shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
            >
              {loading
                ? "A processar…"
                : totalConhecido && !nadaAPagar
                  ? `Confirmar matrícula · ${totalComExtras.toLocaleString("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 })}`
                  : "Confirmar matrícula"}
            </button>
          </div>
        </div>
        {!loading && checkoutBlockedReason ? (
          <p className="text-right text-xs font-medium text-muted-foreground">{checkoutBlockedReason}</p>
        ) : null}
      </div>
    </div>
  );
}

/** =========================
 * Wizard shell
 * ========================= */

export default function AdmissaoWizardClient({
  escolaId,
  escolaSlug,
  initialCandidaturaId,
  embedded = false,
  modalContext = false,
  newCandidateOnly = false,
  draftScope,
  onSuccess,
  onActionChange,
}: {
  escolaId: string;
  escolaSlug?: string | null;
  initialCandidaturaId?: string | null;
  embedded?: boolean;
  modalContext?: boolean;
  newCandidateOnly?: boolean;
  draftScope?: string | null;
  onSuccess?: (alunoId?: string) => void;
  onActionChange?: (actionId: BalcaoActionId) => void;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const { pedir, cancelar, painel, aPedir } = useConfirmarNoLugar();
  useEffect(() => cancelar, [cancelar]);
  const pathname = usePathname();
  const [step, setStep] = useState(1);
  const [candidaturaId, setCandidaturaId] = useState<string | null>(newCandidateOnly ? null : (initialCandidaturaId || null));
  const [turmaId, setTurmaId] = useState<string | null>(null);
  const [cohortChoices, setCohortChoices] = useState<CohortChoices | null>(null);
  const [cursoId, setCursoId] = useState<string | null>(null);
  const [classeId, setClasseId] = useState<string | null>(null);
  const [initialData, setInitialData] = useState<CandidaturaDraft | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [hydratingLead, setHydratingLead] = useState(false);
  const [baseCanEditDraft, setBaseCanEditDraft] = useState(true);
  const [resumeMode, setResumeMode] = useState(false);
  const [editOverride, setEditOverride] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState<string | null>(null);
  const [dismissedResumePrompt, setDismissedResumePrompt] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<Array<{ id: string; nome_candidato: string | null; status: string | null; updated_at?: string | null }>>([]);

  const canEditDraft = baseCanEditDraft || editOverride;

  const searchParams = useSearchParams();
  const slugFromPath = useMemo(() => {
    const match = pathname?.match(/^\/escola\/([^/]+)/);
    return match?.[1] ?? null;
  }, [pathname]);
  const resolvedSlug = escolaSlug ?? slugFromPath;
  const portalBase = pathname?.includes("/operacoes")
    ? "/operacoes"
    : "/secretaria";
  const secretariaBase = resolvedSlug
    ? `/escola/${resolvedSlug}${portalBase}`
    : portalBase;
  const withSlug = useCallback(
    (suffix: string) => {
      const contextualSuffix = toContextualPortalPath(suffix, pathname);
      return resolvedSlug ? `/escola/${resolvedSlug}${contextualSuffix}` : contextualSuffix;
    },
    [resolvedSlug, pathname]
  );

  const [modalResumeId, setModalResumeId] = useState<string | null>(null);
  // Distinguish an effect that has never run from the valid “new enrollment” null ID.
  const lastCandidaturaIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const candId = resolveEnrollmentCandidateId({
      newCandidateOnly,
      modalContext,
      resumedId: modalResumeId,
      initialId: initialCandidaturaId,
      queryId: searchParams?.get("candidaturaId"),
    });
    
    if (candId === lastCandidaturaIdRef.current) return;
    lastCandidaturaIdRef.current = candId;

    if (candId && isUuid(candId)) {
      setCandidaturaId(candId);
      setHydratingLead(true);

      (async () => {
        try {
          const res = await fetch(`/api/secretaria/admissoes/lead?id=${encodeURIComponent(candId)}`);
          const json = await res.json().catch(() => ({}));
          if (res.ok && json?.ok) {
            setInitialData(json.item ?? null);
            setCursoId(json.item?.curso_id ?? null);
            setClasseId(json.item?.classe_id ?? null);
            setTurmaId(json.item?.turma_preferencial_id ?? null);
            setCohortChoices(null);
            const status = String(json.item?.status ?? '').toLowerCase();
            const canEdit = status === 'rascunho' || status === '';
            const resumeStatuses = ['matriculado', 'aprovada', 'aguardando_pagamento'];
            const paymentStatuses = ['matriculado', 'aprovada', 'aguardando_pagamento'];
            setBaseCanEditDraft(canEdit);
            setResumeMode(resumeStatuses.includes(status));
            setEditOverride(false);
            if (paymentStatuses.includes(status)) {
              setStep(3);
            }
          }
        } finally {
          setHydrated(true);
          setHydratingLead(false);
        }
      })();
    } else {
      setCandidaturaId(null);
      setInitialData(null);
      setCursoId(null);
      setClasseId(null);
      setTurmaId(null);
      setCohortChoices(null);
      setBaseCanEditDraft(true);
      setResumeMode(false);
      setEditOverride(false);
      setHydrated(true);
      setHydratingLead(false);
    }
  }, [initialCandidaturaId, modalContext, modalResumeId, newCandidateOnly, searchParams]);

  const handleEditDados = async () => {
    setWizardError(null);
    if (candidaturaId && initialData?.status) {
      const status = String(initialData.status).toLowerCase();
      if (status !== 'rascunho') {
        const resp = await postJson<SimpleResult>(
          "/api/secretaria/admissoes/reabrir",
          { candidatura_id: candidaturaId }
        );
        if (!resp.ok) {
          setWizardError(resp.error);
          return;
        }
      }
    }
    setEditOverride(true);
    setResumeMode(false);
    setStep(1);
  };

  const loadDrafts = useCallback(async () => {
    if (!isUuid(escolaId)) return;
    setDraftsLoading(true);
    setDraftsError(null);
    try {
      const params = new URLSearchParams({ escolaId, limit: "20" });
      const res = await fetch(`/api/secretaria/admissoes/rascunhos?${params.toString()}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Falha ao carregar rascunhos.");
      }
      setDraftItems(Array.isArray(json.items) ? json.items : []);
    } catch (err: any) {
      setDraftsError(err.message || "Falha ao carregar rascunhos.");
    } finally {
      setDraftsLoading(false);
    }
  }, [escolaId]);

  useEffect(() => {
    // In the workspace a fresh application is the default: recovery is opt-in.
    if (!newCandidateOnly && hydrated && !candidaturaId) void loadDrafts();
  }, [candidaturaId, hydrated, loadDrafts, newCandidateOnly]);

  const handleResume = (id: string) => {
    if (!isUuid(id)) return;

    if (modalContext || newCandidateOnly) {
      // Dentro do workspace, retomar apenas por escolha explícita, sem navegar.
      setModalResumeId(id);
      return;
    }

    if (embedded) {
      const next = new URLSearchParams(searchParams?.toString() ?? "");
      next.set("action", "enrollment");
      next.set("candidaturaId", id);
      next.delete("alunoId");
      router.replace(`${pathname || "/secretaria/balcao"}?${next.toString()}`, { scroll: false });
      return;
    }

    const next = withSlug(`/secretaria/admissoes/nova?candidaturaId=${id}`);
    router.push(next);
  };

  const handleDeleteDraft = async (id: string, nome?: string | null) => {
    if (!isUuid(id)) return;
    const ok = await pedir({
      titulo: nome ? `Apagar o rascunho de ${nome}?` : "Apagar este rascunho?",
      mensagem: "Não é possível recuperá-lo.",
      confirmar: "Apagar",
      perigo: true,
    }, id);
    if (ok === null) return;
    try {
      const params = new URLSearchParams({ escolaId });
      const res = await fetch(`/api/secretaria/admissoes/rascunhos?${params.toString()}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Falha ao excluir rascunho.");
      }
      setDraftItems((prev) => prev.filter((item) => item.id !== id));
      const cached = readLocalDraft(escolaId, draftScope);
      if (cached?.candidaturaId === id) {
        writeLocalDraft(escolaId, { candidaturaId: null, identificacao: toLocalDraftIdentificacao(createDraftIdentificacao()), fit: {} }, draftScope);
      }
      success("Rascunho excluído", "O registo foi removido com sucesso.");
    } catch (err: any) {
      setDraftsError(err.message || "Falha ao excluir rascunho.");
    }
  };

  const handleDeleteAllDrafts = async () => {
    const ok = await pedir({
      titulo: "Apagar todos os rascunhos?",
      mensagem: "Não é possível recuperá-los.",
      confirmar: "Apagar todos",
      perigo: true,
    }, "todos");
    if (ok === null) return;
    try {
      const params = new URLSearchParams({ escolaId });
      const res = await fetch(`/api/secretaria/admissoes/rascunhos?${params.toString()}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error ?? "Falha ao excluir rascunhos.");
      }
      setDraftItems([]);
      writeLocalDraft(escolaId, { candidaturaId: null, identificacao: toLocalDraftIdentificacao(createDraftIdentificacao()), fit: {} }, draftScope);
      success("Rascunhos limpos", "Todos os rascunhos foram removidos com sucesso.");
    } catch (err: any) {
      setDraftsError(err.message || "Falha ao excluir rascunhos.");
    }
  };

  const handleReset = useCallback(() => {
    setStep(1);
    setCandidaturaId(null);
    setTurmaId(null);
    setCohortChoices(null);
    setCursoId(null);
    setClasseId(null);
    setInitialData(null);
    setBaseCanEditDraft(true);
    setResumeMode(false);
    setEditOverride(false);
    setDismissedResumePrompt(false);
    setWizardError(null);
    
    // O modal não deve mutar a URL da página sob o atendimento.
    if (modalContext || newCandidateOnly) {
      setModalResumeId(null);
      return;
    }

    // Clear only the admission context. Embedded mode stays inside the
    // Command Center; the legacy page keeps its historical clean URL.
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("candidaturaId");
      url.searchParams.delete("alunoExistenteId");
      if (embedded) {
        url.searchParams.set("action", "enrollment");
        window.history.replaceState(null, "", `${url.pathname}?${url.searchParams.toString()}`);
      } else {
        url.searchParams.delete("alunoId");
        window.history.replaceState(null, "", url.pathname);
      }
    }
  }, [embedded, modalContext, newCandidateOnly]);

  if (!hydrated || hydratingLead) {
    return (
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="h-7 w-44 animate-pulse rounded-lg bg-muted" />
          <div className="h-9 w-32 animate-pulse rounded-xl bg-muted" />
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <div className="mb-4 h-4 w-40 animate-pulse rounded bg-muted" />
          <div className="grid gap-3 md:grid-cols-2">
            <div className="h-10 animate-pulse rounded-xl bg-muted" />
            <div className="h-10 animate-pulse rounded-xl bg-muted" />
            <div className="h-10 animate-pulse rounded-xl bg-muted" />
            <div className="h-10 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="mt-5 flex items-center justify-end gap-3">
            <div className="h-9 w-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-9 w-28 animate-pulse rounded-xl bg-muted" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!newCandidateOnly && !candidaturaId && !dismissedResumePrompt && draftItems.length > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber/40 bg-amber/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-emerald">
              Tem uma candidatura em andamento
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {draftItems.length === 1
                ? `${draftItems[0].nome_candidato || "A candidatura"} ficou guardada como rascunho. Deseja continuar de onde parou?`
                : `Encontrámos ${draftItems.length} candidaturas guardadas. Deseja continuar de onde parou?`}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {draftItems.length === 1 ? (
              <button
                type="button"
                onClick={() => handleResume(draftItems[0].id)}
                className="rounded-xl bg-emerald px-3 py-2 text-xs font-semibold text-white hover:bg-emerald/90"
              >
                Continuar candidatura
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowDrafts(true)}
                className="rounded-xl bg-emerald px-3 py-2 text-xs font-semibold text-white hover:bg-emerald/90"
              >
                Ver candidaturas
              </button>
            )}
            <button
              type="button"
              onClick={() => setDismissedResumePrompt(true)}
              className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted"
            >
              Iniciar nova
            </button>
          </div>
        </div>
      )}
      {!newCandidateOnly && draftsError && !showDrafts && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          Não foi possível verificar candidaturas em andamento agora. Tente novamente em “Retomar rascunho”.
        </div>
      )}
      <div className={["flex items-start gap-3", embedded ? "justify-end" : "justify-between"].join(" ")}>
        {!embedded ? (
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
              Admissão
            </p>
            <h1 className="mt-1 text-lg font-black text-foreground">
              Nova admissão
            </h1>
          </div>
        ) : null}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              cancelar();
              setShowDrafts((prev) => !prev);
              if (!showDrafts) void loadDrafts();
            }}
            className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:border-amber/40"
          >
            Retomar rascunho
          </button>
          {showDrafts && (
            <div className="absolute right-0 mt-2 w-72 rounded-xl border border-border bg-card shadow-xl p-3 z-30">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] font-semibold text-muted-foreground uppercase">Rascunhos</p>
                {draftItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDeleteAllDrafts}
                    className="text-[11px] font-semibold text-rose-600 hover:text-rose-700"
                  >
                    Limpar tudo
                  </button>
                )}
              </div>
              {aPedir("todos") && <div className="mb-2 rounded-lg border border-border p-3">{painel("todos")}</div>}
              {draftsLoading && (
                <p className="text-xs text-muted-foreground">A carregar rascunhos…</p>
              )}
              {draftsError && (
                <p className="text-xs text-rose-600">{draftsError}</p>
              )}
              {!draftsLoading && !draftsError && draftItems.length === 0 && (
                <p className="text-xs text-muted-foreground">Nenhum rascunho encontrado.</p>
              )}
              <div className="space-y-2">
                {draftItems.map((item) => (
                  <div
                    key={item.id}
                    className="w-full rounded-lg border border-border px-3 py-2 text-xs"
                  >
                    {painel(item.id)}
                    <div className={aPedir(item.id) ? "hidden" : "flex items-start justify-between gap-2"}>
                      <button
                        type="button"
                        onClick={() => handleResume(item.id)}
                        className="text-left flex-1"
                      >
                        <p className="font-semibold text-foreground">
                          {item.nome_candidato || "Sem nome"}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {item.status || "rascunho"}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDraft(item.id, item.nome_candidato)}
                        className="text-[10px] font-semibold text-rose-600 hover:text-rose-700"
                      >
                        Limpar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {!embedded ? (
        <p className="text-sm text-muted-foreground">
          Fluxo rascunho → submetida → aprovada → matriculado.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {["Identificação", "Turma", "Cobrança"].map((label, index) => {
            const value = index + 1;
            const active = step === value;
            const done = step > value;
            return (
              <span
                key={label}
                className={[
                  "rounded-full px-2.5 py-1 text-[10px] font-bold",
                  active
                    ? "bg-amber text-amber-950 shadow-sm"
                    : done
                      ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald"
                      : "bg-muted text-muted-foreground",
                ].join(" ")}
              >
                {label}
              </span>
            );
          })}
        </div>
      )}

      <div className={embedded
        ? "rounded-xl border border-border bg-card p-5 sm:p-6"
        : "rounded-xl bg-card p-6 shadow-sm ring-1 ring-border"}>
        {wizardError && (
          <div className="mb-4 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {wizardError}
          </div>
        )}
        {step === 1 ? (
          <Step1Identificacao
            draftScope={newCandidateOnly ? undefined : draftScope}
            onNext={() => setStep(2)}
            escolaId={escolaId}
            candidaturaId={candidaturaId}
            setCandidaturaId={setCandidaturaId}
            initialData={initialData}
            hydrated={hydrated}
            canEditDraft={canEditDraft}
          />
        ) : step === 2 ? (
          <Step2FitAcademico
            draftScope={newCandidateOnly ? undefined : draftScope}
            onBack={() => setStep(1)}
            onNext={() => setStep(3)}
            escolaId={escolaId}
            candidaturaId={candidaturaId}
            setTurmaId={setTurmaId}
            setCohortChoices={setCohortChoices}
            confirmedCohortChoices={cohortChoices}
            confirmedTurmaId={turmaId}
            confirmedCursoId={cursoId}
            confirmedClasseId={classeId}
            setCursoId={setCursoId}
            setClasseId={setClasseId}
            initialData={initialData}
            canEditDraft={canEditDraft}
            hydrated={hydrated}
          />
        ) : (
          <Step3Pagamento
            onBack={() => setStep(2)}
            onReset={handleReset}
            candidaturaId={candidaturaId}
            turmaId={turmaId}
            cohortChoices={cohortChoices}
            escolaId={escolaId}
            secretariaBase={secretariaBase}
            cursoId={cursoId}
            classeId={classeId}
            anoLetivo={initialData?.ano_letivo ?? null}
            candidaturaStatus={initialData?.status ?? null}
            initialData={initialData}
            resumeMode={resumeMode}
            onEditDados={handleEditDados}
            setBaseCanEditDraft={setBaseCanEditDraft}
            setEditOverride={setEditOverride}
            setResumeMode={setResumeMode}
            onCompleted={onSuccess}
            embedded={embedded}
            onActionChange={onActionChange}
            onResumeDraft={handleResume}
          />
        )}
      </div>
    </div>
  );
}
