"use client";

import { formatAnoLetivoDisplay } from "@/utils/formatters";
import { useCallback, useEffect, useState } from "react";
import {
  User,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Loader2,
  BookOpen,
  Sunrise,
  Sun,
  Moon,
  Circle,
  Copy,
  Clock,
  MessageCircle,
  ShieldCheck,
  FileText,
  Search,
  AlertCircle
} from "lucide-react";
import Link from "next/link";

import { resolvePublicSchoolTheme, type WebsitePalette } from "@/lib/school-public-theme";
import { DocumentUpload } from "./DocumentUpload";
import { normalizeAdmissionShift, type PublicAcademicOption } from "@/lib/admissoes/public-academic-options";
import { formatTurnoDisplay } from "@/utils/formatters";
import { v4 as uuidv4 } from "uuid";

export type AdmissionConfig = {
  escola: {
    id: string;
    nome: string;
    logo_url: string | null;
    cor_primaria: string | null;
    website_palette?: WebsitePalette;
    slug: string;
    config_portal?: {
      whatsapp_suporte?: string;
      documentos_obrigatorios?: string[];
      documentos_admissao_catalogo?: Array<{
        id: string;
        label: string;
      }>;
      modo_portal_admissoes?: "ingresso_imediato" | "pre_candidatura_proximo_ano";
      campos_extras?: Array<{
        id: string;
        label: string;
        tipo: "text" | "select" | "number";
        required: boolean;
        options?: string[];
      }>;
    };
  };
  ano_letivo: {
    id: string;
    ano: number;
    data_inicio?: string | null;
    data_fim?: string | null;
  } | null;
  cycle_scheduled?: boolean;
  candidaturas_formais_abertas?: boolean;
  cursos: Array<{ id: string; nome: string }>;
  classes: Array<{ id: string; nome: string; curso_id: string }>;
  oferta?: PublicAcademicOption[];
  turmas: Array<{
    id: string;
    nome: string;
    turno: string;
    curso_id: string;
    disponibilidade?: "disponivel" | "ultimas_vagas" | "lista_espera";
  }>;
};

export function AdmissionForm({ config }: { config: AdmissionConfig }) {
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [protocolo, setProtocolo] = useState("");
  const [submissionStatus, setSubmissionStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftId, setDraftId] = useState(() => uuidv4());
  const [hasDraft, setHasDraft] = useState(false);
  const [copiedProtocol, setCopiedProtocol] = useState(false);

  const [formData, setFormData] = useState({
    nome_completo: "",
    tipo_documento: "BI",
    numero_documento: "",
    email: "",
    telefone: "",
    data_nascimento: "",
    sexo: "" as "M" | "F" | "O" | "N" | "",
    pai_nome: "",
    mae_nome: "",
    responsavel_nome: "",
    responsavel_contato: "",
    curso_id: "",
    classe_id: "",
    turma_preferencial_id: "",
    turno: "",
    hp_field: "",
    documentos: {} as Record<string, string>,
    campos_extras: {} as Record<string, string>,
  });

  type DraftPayload = {
    draftId?: string;
    scope?: string;
    formData?: typeof formData;
  };

  const draftBase = `klasse_admission_draft_${config.escola.id}`;
  const draftScope = config.escola.config_portal?.modo_portal_admissoes === "pre_candidatura_proximo_ano" ? "pre" : String(config.ano_letivo?.ano ?? "");
  const draftStorageKey = config.cycle_scheduled ? `${draftBase}_${draftScope}` : draftBase;

  const parseDraftPayload = useCallback((saved: string): DraftPayload | null => {
    const parsed = JSON.parse(saved) as DraftPayload | typeof formData;
    if (parsed && typeof parsed === "object" && "formData" in parsed) return parsed as DraftPayload;
    return { formData: parsed as typeof formData };
  }, [draftScope]);
  const readDraft = useCallback(() => {
    const saved = localStorage.getItem(draftStorageKey);
    if (saved) return parseDraftPayload(saved);
    // Recover a draft from before scheduling only when its saved year agrees.
    const legacy = config.cycle_scheduled ? localStorage.getItem(draftBase) : null;
    const recovered = legacy ? parseDraftPayload(legacy) : null;
    return recovered?.scope === draftScope ? recovered : null;
  }, [config.cycle_scheduled, draftBase, draftScope, draftStorageKey, parseDraftPayload]);

  // Draft Load
  useEffect(() => {
    try {
      const parsed = readDraft();
      if (parsed) {
        const savedFormData = parsed?.formData;
        if (savedFormData?.nome_completo || savedFormData?.responsavel_nome || savedFormData?.curso_id) {
          setHasDraft(true);
        }
      }
    } catch {
      // ignore
    }
  }, [readDraft]);

  // Draft Save: storage may be unavailable in private browsing.
  useEffect(() => {
    if (success || hasDraft) return;
    try {
      if (formData.nome_completo || formData.responsavel_nome || formData.curso_id) localStorage.setItem(draftStorageKey, JSON.stringify({ draftId, formData, scope: draftScope }));
    } catch {}
  }, [draftId, draftScope, draftStorageKey, formData, success, hasDraft]);

  const handleRestoreDraft = () => {
    try {
      const parsed = readDraft();
      if (parsed) {
        if (parsed?.draftId) setDraftId(parsed.draftId);
        if (parsed?.formData) setFormData(prev => ({ ...prev, ...parsed.formData, turma_preferencial_id: "", turno: normalizeAdmissionShift(parsed.formData?.turno) ?? "" }));
        setHasDraft(false);
        setStep(1);
        document.getElementById("admissao-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    } catch {
      // ignore
    }
  };

  const theme = resolvePublicSchoolTheme(config.escola.cor_primaria, config.escola.website_palette);
  const TOTAL_STEPS = 5;
  const stepLabels = ["Escolha académica", "Dados do aluno", "Encarregado", "Documentos", "Revisão"];
  const isPreCandidatura = config.escola.config_portal?.modo_portal_admissoes === "pre_candidatura_proximo_ano";

  const whatsappNumber = config.escola.config_portal?.whatsapp_suporte;

  const offer = config.oferta ?? [];
  const availableCourses = config.cursos.filter(course => config.classes.some(item => item.curso_id === course.id && (isPreCandidatura || offer.some(o => o.curso_id === course.id && o.classe_id === item.id))));
  const classesDoCurso = config.classes.filter(item => item.curso_id === formData.curso_id && (isPreCandidatura || offer.some(o => o.curso_id === item.curso_id && o.classe_id === item.id)));
  const shifts = isPreCandidatura ? ["M", "T", "N"] : [...new Set(offer.filter(o => o.curso_id === formData.curso_id && o.classe_id === formData.classe_id).map(o => o.turno))];

  const isDocumentNumberRequired = !["Folha de 25 linhas", "Outro"].includes(formData.tipo_documento);
  const configuredDocumentCatalog = config.escola.config_portal?.documentos_admissao_catalogo ?? [];
  const documentDescriptions: Record<string, string> = {
    bi_aluno: "Cópia legível do documento de identidade.",
    bi_candidato: "Cópia legível do documento de identidade.",
    foto_candidato: "Fotografia recente do candidato.",
    certificado_habilitacoes: "Certificado de habilitações ou declaração de notas.",
    notas: "Certificado de habilitações ou declaração de notas.",
    bi_encarregado: "Cópia legível do documento do encarregado.",
    folha_25_linhas: "Documento complementar solicitado pela secretaria.",
    outro_documento: "Anexe qualquer outro documento exigido pela escola.",
  };
  const requiredDocumentIds = new Set(isPreCandidatura ? [] : config.escola.config_portal?.documentos_obrigatorios ?? []);
  const documentCatalog = (() => {
    const catalog = configuredDocumentCatalog.length > 0
      ? configuredDocumentCatalog.map((doc) => ({
          id: doc.id,
          label: doc.label,
          description: documentDescriptions[doc.id] ?? "Documento solicitado pela secretaria.",
        }))
      : [
          { id: "bi_aluno", label: "BI ou Cédula do Aluno", description: "Cópia legível do documento de identidade." },
          { id: "notas", label: "Certificado ou Declaração", description: "Certificado de habilitações ou declaração de notas." },
          { id: "folha_25_linhas", label: "Folha de 25 linhas", description: "Documento complementar solicitado pela secretaria." },
          { id: "outro_documento", label: "Outro documento", description: "Anexe qualquer outro documento exigido pela escola." },
        ];
    const byId = new Map(catalog.map((doc) => [doc.id, doc]));
    for (const id of requiredDocumentIds) {
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          label: id.replace(/_/g, " "),
          description: "Documento obrigatório solicitado pela secretaria.",
        });
      }
    }
    return Array.from(byId.values());
  })();
  const missingRequiredDocuments = Array.from(requiredDocumentIds).filter((id) => !formData.documentos[id]);

  const academicValidation = () => {
    if (!availableCourses.some(c => c.id === formData.curso_id)) return "Seleccione o curso pretendido.";
    if (!classesDoCurso.some(c => c.id === formData.classe_id)) return "Seleccione a classe pretendida.";
    if (!isPreCandidatura && !shifts.some(t => t === formData.turno)) return "Seleccione o turno pretendido.";
    return null;
  };

  const step1Validation = () => {
    const academicError = academicValidation();
    if (academicError) return academicError;
    if (formData.nome_completo.trim().length < 5) return "Informe o nome completo do estudante.";
    if (!formData.tipo_documento) return "Selecione o tipo de documento.";
    if (isDocumentNumberRequired && formData.numero_documento.trim().length < 3) {
      return "Informe o número do documento.";
    }
    if (!formData.data_nascimento) return "Informe a data de nascimento.";
    if (formData.telefone.trim().length < 7) return "Informe o telefone de contacto do estudante.";
    if (!formData.sexo) return "Selecione o sexo do estudante.";

    const missingExtra = config.escola.config_portal?.campos_extras?.find(
      (campo) => campo.required && !String(formData.campos_extras[campo.id] ?? "").trim()
    );
    if (missingExtra) return `Informe ${missingExtra.label}.`;

    return null;
  };

  const nextStep = () => {
    setStep((s) => Math.min(TOTAL_STEPS, s + 1));
    document.getElementById("admissao-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const prevStep = () => {
    if (loading) return;
    setError(null);
    setStep((s) => Math.max(1, s - 1));
    document.getElementById("admissao-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleStep1Next = () => {
    const form = document.getElementById("candidate-details-form") as HTMLFormElement | null;
    if (form && !form.reportValidity()) return;
    const validationError = step1Validation();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    nextStep();
  };

  const step2Validation = () => {
    if (formData.responsavel_nome.trim().length < 5) return "Informe o nome do responsável.";
    if (formData.responsavel_contato.trim().length < 7) return "Informe o contacto do responsável.";
    return null;
  };

  const handleStep2Next = () => {
    const validationError = step2Validation();
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    nextStep();
  };

  const handleStep3Next = () => {
    if (missingRequiredDocuments.length > 0) {
      setError(`Por favor, anexe os documentos obrigatórios: ${missingRequiredDocuments.map(id => id.replace('_', ' ')).join(', ')}.`);
      return;
    }
    setError(null);
    nextStep();
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;

    if (name === "classe_id") {
      setFormData(prev => ({ ...prev, classe_id: value, turma_preferencial_id: "", turno: "" }));
    } else if (name === "curso_id") {
      setFormData(prev => ({
        ...prev,
        curso_id: value,
        classe_id: "",
        turma_preferencial_id: "",
        turno: ""
      }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step !== TOTAL_STEPS || loading) return;
    const finalValidation = step1Validation() || step2Validation() || (missingRequiredDocuments.length > 0
      ? `Anexe os documentos obrigatórios: ${missingRequiredDocuments.map((id) => id.replace(/_/g, " ")).join(", ")}.`
      : null);
    if (finalValidation) {
      setError(finalValidation);
      return;
    }
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30_000);

    try {
      const res = await fetch(`/api/public/admissoes/${config.escola.slug}/candidatar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...formData,
          turma_preferencial_id: null,
          draftId,
          ano_letivo: isPreCandidatura ? null : config.ano_letivo?.ano ?? null,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        const duplicate = data?.code?.startsWith("ADMISSION_DUPLICATE") && data?.protocolo;
        if (duplicate) {
          setProtocolo(data.protocolo);
          setSubmissionStatus(typeof data.status === "string" ? data.status : null);
          setSuccess(true);
          return;
        }
        throw new Error(data?.error || "Erro ao processar inscrição");
      }

      if (!data?.protocolo) throw new Error("O pedido de matrícula foi processado, mas não recebemos o protocolo. Consulte o pedido antes de reenviar.");
      setProtocolo(data.protocolo);
      setSubmissionStatus(typeof data.status === "string" ? data.status : null);
      setSuccess(true);

      try {
        localStorage.removeItem(draftStorageKey);
      } catch {}
    } catch (err: unknown) {
      setError(err instanceof DOMException && err.name === "AbortError"
        ? "O envio demorou mais do que o esperado. Seus dados continuam guardados; verifique sua conexão e tente novamente."
        : err instanceof Error
          ? err.message
          : "Não foi possível enviar o pedido de matrícula. Os seus dados continuam guardados.");
    } finally {
      window.clearTimeout(timeout);
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col items-center justify-center px-4 py-12 text-center animate-klasse-fade-up">
        <div className="mb-6 flex h-24 w-24 items-center justify-center rounded-[2rem] bg-emerald-50 text-emerald-700 shadow-[0_24px_60px_rgba(15,76,49,0.14)]">
          <CheckCircle2 size={48} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Pedido de matrícula recebido</h1>
        {submissionStatus === "lista_espera" ? (
          <p className="mt-4 max-w-xl text-lg font-medium leading-relaxed text-muted-foreground">
            Obrigado, <span className="font-bold">{formData.nome_completo}</span>. A classe seleccionada está lotada de momento, mas o seu pedido entrou para a <b>Lista de Espera</b>.
          </p>
        ) : (
          <p className="mt-4 max-w-xl text-lg font-medium leading-relaxed text-muted-foreground">
            Obrigado, <span className="font-bold">{formData.nome_completo}</span>. {isPreCandidatura ? "A sua pré-inscrição foi registada com sucesso." : "O seu pedido de matrícula foi registado com sucesso."}
          </p>
        )}

        <div className="mx-auto mt-8 w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">
          <p className="text-xs font-black uppercase tracking-widest text-muted-foreground">Protocolo de Referência</p>
          <p className="mt-2 break-all font-mono text-2xl font-semibold tracking-tight text-foreground">{protocolo}</p>
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(protocolo); setCopiedProtocol(true); } catch { setCopiedProtocol(false); } }} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium text-foreground"><Copy size={16} /> {copiedProtocol ? "Copiado" : "Copiar protocolo"}</button>
          <div className="mt-6 border-t border-border pt-6">
            <Link
              href={`/admissoes/${config.escola.slug}/consultar`}
              className="flex items-center justify-center gap-2 rounded-xl bg-[var(--school-accent)] px-6 py-3 text-sm font-semibold text-[var(--school-accent-fg)] transition hover:brightness-95"
            >
              <ShieldCheck size={18} />
              Acompanhar pedido
            </Link>
            <p className="mt-4 text-[11px] text-muted-foreground leading-relaxed italic">
              * Guarde este código para acompanhar o status da sua vaga.
            </p>
          </div>
        </div>

        <div className="mx-auto mt-10 max-w-md space-y-4">
          <div className="flex gap-3 rounded-xl border border-emerald-950/10 bg-[#fff8ec] p-4 text-left">
            <Clock className="shrink-0 text-emerald-700" size={20} />
            <div>
              <p className="text-sm font-black text-foreground">O que acontece agora?</p>
              <p className="mt-1 text-xs font-medium leading-relaxed text-muted-foreground">
                {isPreCandidatura
                  ? "A secretaria analisará o seu pedido e entrará em contacto quando o próximo período de matrículas estiver preparado."
                  : <>A secretaria analisará seus dados. Se aprovado, você receberá uma <b>Reserva de Vaga</b> e poderá enviar o comprovativo de pagamento diretamente por aqui.</>}
              </p>
            </div>
          </div>
        </div>

        <button
          onClick={() => window.location.reload()}
          className="mt-12 text-sm font-bold text-muted-foreground hover:text-muted-foreground underline underline-offset-4"
        >
          Iniciar outro pedido
        </button>
      </div>
    );
  }

  return (
    <div className="px-3 pt-3 sm:px-6 sm:pt-8">
      <div id="admissao-formulario" className="mx-auto max-w-2xl overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="bg-[var(--school-primary)] px-5 py-4 text-[var(--school-primary-fg)] sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{isPreCandidatura ? "Pré-inscrição" : "Pedido de matrícula"}{!isPreCandidatura && config.ano_letivo ? ` · ${formatAnoLetivoDisplay(config.ano_letivo)}` : ""}</p>
            <p className="text-xs font-medium">Etapa {step} de {TOTAL_STEPS}</p>
          </div>
          <ol aria-label="Progresso do pedido de matrícula" className="mt-3 flex gap-1.5">
            {stepLabels.map((label, i) => <li key={label} aria-current={step === i + 1 ? "step" : undefined} className="h-1.5 flex-1 rounded-full" style={{ backgroundColor: theme.primaryForeground, opacity: step >= i + 1 ? 1 : 0.25 }}><span className="sr-only">{label}</span></li>)}
          </ol>
        </div>
        <div className="flex items-center justify-between gap-3 px-5 pt-5 sm:px-8">
          <p className="text-xs font-medium text-muted-foreground">{stepLabels[step - 1]}</p>
          <Link href={`/admissoes/${encodeURIComponent(config.escola.slug)}/consultar`} prefetch={false} className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--school-heading)] hover:underline"><Search size={14} /> Consultar pedido</Link>
        </div>
        {hasDraft && step === 1 && (
          <div className="bg-amber-50 px-8 py-4 border-b border-amber-100 flex items-center justify-between gap-4 flex-wrap">
            <p className="text-sm text-amber-800 font-medium">Tem um pedido de matrícula por concluir.</p>
            <button
              type="button"
              onClick={handleRestoreDraft}
              className="text-xs font-bold text-amber-900 bg-amber-200/50 hover:bg-amber-200 px-4 py-2 rounded-lg transition"
            >
              Retomar pedido
            </button>
          </div>
        )}

        <form id="candidate-details-form" onSubmit={handleSubmit} className="p-5 sm:p-8">
          {/* Honeypot Anti-spam */}
          <div style={{ position: 'absolute', left: '-9999px', top: '0' }} aria-hidden="true">
            <input
              type="text"
              name="hp_field"
              tabIndex={-1}
              autoComplete="off"
              value={formData.hp_field}
              onChange={handleInputChange}
            />
          </div>

          {error && (
            <div role="alert" className="mb-6 rounded-xl border border-red-100 bg-red-50 p-4 text-sm font-bold text-red-700">
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-7">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Vamos começar.</h1>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Escolha o percurso académico do estudante.</p>
              </div>
              <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-foreground">Curso pretendido</legend>
                {availableCourses.length === 0 ? <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Não existem cursos disponíveis para matrícula neste momento.</p> : (
                  <div className="grid gap-2">
                    {availableCourses.map(course => {
                      const selected = formData.curso_id === course.id;
                      return <label key={course.id} className={`relative flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium transition focus-within:ring-2 focus-within:ring-[var(--school-primary)] ${selected ? "border-[var(--school-primary)] bg-muted" : "border-border bg-card hover:bg-muted"}`}>
                        <input type="radio" name="curso_id" value={course.id} checked={selected} onChange={handleInputChange} className="sr-only" />
                        <BookOpen size={20} aria-hidden="true" className="shrink-0 text-[var(--school-heading)]" />
                        <span className="flex-1 text-foreground">{course.nome}</span>
                        {selected ? <CheckCircle2 size={20} className="shrink-0 text-[var(--school-heading)]" aria-hidden="true" /> : <Circle size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />}
                      </label>;
                    })}
                  </div>
                )}
              </fieldset>
              {formData.curso_id && <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-foreground">Classe pretendida</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {classesDoCurso.map(item => {
                    const selected = formData.classe_id === item.id;
                    return <label key={item.id} className={`flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-3 text-center text-sm font-medium focus-within:ring-2 focus-within:ring-[var(--school-primary)] ${selected ? "border-transparent bg-[var(--school-primary)] text-[var(--school-primary-fg)]" : "border-border text-foreground hover:bg-muted"}`}>
                      <input type="radio" name="classe_id" value={item.id} checked={selected} onChange={handleInputChange} className="sr-only" />
                      {selected && <CheckCircle2 size={16} aria-hidden="true" />}{item.nome}
                    </label>;
                  })}
                </div>
                {classesDoCurso.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma classe disponível para este curso.</p>}
              </fieldset>}
              {formData.classe_id && <fieldset className="space-y-3">
                <legend className="text-sm font-semibold text-foreground">Turno pretendido {isPreCandidatura && <span className="font-normal text-muted-foreground">(opcional)</span>}</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {shifts.map(shift => {
                    const selected = formData.turno === shift;
                    const ShiftIcon = shift === "M" ? Sunrise : shift === "T" ? Sun : Moon;
                    return <label key={shift} className={`relative flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border p-3 text-sm font-medium focus-within:ring-2 focus-within:ring-[var(--school-primary)] ${selected ? "border-[var(--school-primary)] bg-muted text-[var(--school-heading)]" : "border-border text-foreground hover:bg-muted"}`}>
                      <input type="radio" name="turno" value={shift} checked={selected} onChange={handleInputChange} className="sr-only" />
                      <ShiftIcon size={24} aria-hidden="true" />
                      {formatTurnoDisplay(shift)}
                      {selected && <CheckCircle2 size={16} className="absolute right-2 top-2" aria-hidden="true" />}
                    </label>;
                  })}
                  {isPreCandidatura && <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm focus-within:ring-2 focus-within:ring-[var(--school-primary)]"><input type="radio" name="turno" value="" checked={formData.turno === ""} onChange={handleInputChange} className="accent-[var(--school-primary)]" /> Sem preferência</label>}
                </div>
              </fieldset>}
              {isPreCandidatura && <p className="rounded-xl bg-muted p-4 text-sm leading-relaxed text-muted-foreground">A pré-inscrição regista o seu interesse. A secretaria entrará em contacto quando as matrículas estiverem disponíveis.</p>}
              <div className="border-t border-border pt-4">
                <button type="button" disabled={Boolean(academicValidation())} onClick={() => { const invalid = academicValidation(); setError(invalid); if (!invalid) nextStep(); }} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95 disabled:opacity-50">Continuar <ArrowRight size={18} /></button>
              </div>
            </div>
          )}
          {step === 2 && (
            <div className="space-y-6">
              <div className="space-y-4 sm:space-y-6">
                <div className="flex items-center gap-3 border-b border-border pb-4">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-[var(--school-heading)]">
                    <User size={20} />
                  </div>
                  <h3 className="text-xl font-semibold text-foreground">Identificação do Aluno</h3>
                </div>

                <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
                  <label className="col-span-full">
                    <span className="mb-1.5 block text-sm font-medium text-foreground">
                      Nome Completo <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="text"
                      name="nome_completo"
                      value={formData.nome_completo}
                      onChange={handleInputChange}
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                      placeholder="Nome completo do estudante"
                    />
                  </label>

                  <label className="col-span-full">
                    <span className="mb-1.5 block text-sm font-medium text-foreground">
                      Documento de Identificação {isDocumentNumberRequired && <span className="text-red-500">*</span>}
                    </span>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <select
                        name="tipo_documento"
                        value={formData.tipo_documento}
                        onChange={handleInputChange}
                        className="rounded-xl border border-border bg-muted px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                      >
                        <option value="BI">BI</option>
                        <option value="Cédula Pessoal">Cédula</option>
                        <option value="Passaporte">Passaporte</option>
                        <option value="Outro">Outro</option>
                      </select>
                      <input
                        required={isDocumentNumberRequired}
                        type="text"
                        name="numero_documento"
                        value={formData.numero_documento}
                        onChange={handleInputChange}
                        className="md:col-span-2 rounded-xl border border-border bg-muted px-4 py-3 outline-none focus:border-[var(--school-primary)] transition font-mono uppercase"
                        placeholder={isDocumentNumberRequired ? "Número" : "Número (se houver)"}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-foreground">
                      Data de Nascimento <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="date"
                      name="data_nascimento"
                      value={formData.data_nascimento}
                      onChange={handleInputChange}
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    />
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-foreground">
                      Sexo <span className="text-red-500">*</span>
                    </span>
                    <select
                      required
                      name="sexo"
                      value={formData.sexo}
                      onChange={handleInputChange}
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    >
                      <option value="">Selecionar...</option>
                      <option value="M">Masculino</option>
                      <option value="F">Feminino</option>
                      <option value="O">Outro</option>
                    </select>
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-foreground">
                      Telefone <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="tel"
                      name="telefone"
                      value={formData.telefone}
                      onChange={handleInputChange}
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                      placeholder="9xx xxx xxx"
                    />
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-foreground">Email (Opcional)</span>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleInputChange}
                      className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                      placeholder="email@exemplo.com"
                    />
                  </label>
                </div>
              </div>

              {(config.escola.config_portal?.campos_extras ?? []).length > 0 && <fieldset className="space-y-4 rounded-xl border border-border p-4">
                <legend className="px-1 text-sm font-semibold text-foreground">Informações complementares</legend>
                {(config.escola.config_portal?.campos_extras ?? []).map(campo => <label key={campo.id} className="block space-y-2 text-sm font-medium text-foreground">
                  {campo.label}{campo.required && <span className="text-destructive"> *</span>}
                  {campo.tipo === "select" ? <select required={campo.required} value={formData.campos_extras[campo.id] ?? ""} onChange={e => setFormData(p => ({ ...p, campos_extras: { ...p.campos_extras, [campo.id]: e.target.value } }))} className="min-h-12 w-full rounded-xl border border-border bg-background px-3 py-2 text-base outline-none focus:border-[var(--school-primary)] sm:text-sm"><option value="">Seleccione</option>{(campo.options ?? []).map(option => <option key={option} value={option}>{option}</option>)}</select> : <input type={campo.tipo === "number" ? "number" : "text"} required={campo.required} value={formData.campos_extras[campo.id] ?? ""} onChange={e => setFormData(p => ({ ...p, campos_extras: { ...p.campos_extras, [campo.id]: e.target.value } }))} className="min-h-12 w-full rounded-xl border border-border bg-background px-3 py-2 text-base outline-none focus:border-[var(--school-primary)] sm:text-sm" />}
                </label>)}
              </fieldset>}
              <div className="flex flex-wrap justify-between gap-3 pt-4">
                <button type="button" onClick={prevStep} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-medium"><ArrowLeft size={18} /> Voltar</button>
                <button
                  type="button"
                  onClick={handleStep1Next}
                  className="flex items-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95 transition"
                >
                  Continuar
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* NOVO PASSO 2: RESPONSÁVEL */}
          {step === 3 && (
            <div className="space-y-6 animate-klasse-fade-in">
              <div className="flex items-center gap-3 border-b border-border pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <User size={20} />
                </div>
                <h3 className="text-xl font-semibold text-foreground">Dados do Responsável</h3>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <label className="col-span-full">
                  <span className="mb-1.5 block text-sm font-medium text-foreground">
                    Nome do Pai/Mãe ou Encarregado <span className="text-red-500">*</span>
                  </span>
                  <input
                    required
                    type="text"
                    name="responsavel_nome"
                    value={formData.responsavel_nome}
                    onChange={handleInputChange}
                    className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    placeholder="Nome completo do responsável"
                  />
                </label>

                <label className="col-span-full">
                  <span className="mb-1.5 block text-sm font-medium text-foreground">
                    Telefone de Contacto <span className="text-red-500">*</span>
                  </span>
                  <input
                    required
                    type="tel"
                    name="responsavel_contato"
                    value={formData.responsavel_contato}
                    onChange={handleInputChange}
                    className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    placeholder="9xx xxx xxx"
                  />
                </label>

                <label>
                  <span className="mb-1.5 block text-sm font-medium text-foreground">Nome do Pai (opcional)</span>
                  <input
                    type="text"
                    name="pai_nome"
                    value={formData.pai_nome}
                    onChange={handleInputChange}
                    className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    placeholder="Nome completo do pai"
                  />
                </label>

                <label>
                  <span className="mb-1.5 block text-sm font-medium text-foreground">Nome da Mãe (opcional)</span>
                  <input
                    type="text"
                    name="mae_nome"
                    value={formData.mae_nome}
                    onChange={handleInputChange}
                    className="min-h-12 w-full rounded-xl border border-border bg-background px-4 py-3 text-base text-foreground outline-none transition focus:border-[var(--school-primary)] focus:ring-2 focus:ring-[var(--school-primary)] sm:text-sm"
                    placeholder="Nome completo da mãe"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={prevStep}
                  disabled={loading}
                  className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-bold text-muted-foreground hover:bg-muted transition"
                >
                  <ArrowLeft size={18} />
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={handleStep2Next}
                  className="flex items-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95 transition"
                >
                  Continuar
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* NOVO PASSO 3: DOCUMENTAÇÃO */}
          {step === 4 && (
            <div className="space-y-6 animate-klasse-fade-in">
              <div className="flex items-center gap-3 border-b border-border pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <FileText size={20} />
                </div>
                <h3 className="text-xl font-semibold text-foreground">
                  Documentação {requiredDocumentIds.size > 0 ? '' : '(Opcional)'}
                </h3>
              </div>

              <p className="text-sm text-muted-foreground">
                {requiredDocumentIds.size > 0
                  ? "Por favor, anexe os documentos obrigatórios para prosseguir."
                  : "Anexar documentos agora ajuda a agilizar a análise da sua inscrição."
                }
              </p>

              <div className="grid gap-4">
                {documentCatalog.map((doc) => (
                  <DocumentUpload
                    key={doc.id}
                    label={`${doc.label}${requiredDocumentIds.has(doc.id) ? " *" : ""}`}
                    description={doc.description}
                    escolaId={config.escola.id}
                    candidaturaId={draftId}
                    initialPath={formData.documentos[doc.id]}
                    onUploadSuccess={(path) => setFormData(p => ({ ...p, documentos: { ...p.documentos, [doc.id]: path } }))}
                    onRemove={async () => {
                      setFormData((prev) => {
                        const documentos = { ...prev.documentos };
                        delete documentos[doc.id];
                        return { ...prev, documentos };
                      });
                    }}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={prevStep}
                  className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-bold text-muted-foreground hover:bg-muted transition"
                >
                  <ArrowLeft size={18} />
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={handleStep3Next}
                  className="flex items-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95 transition"
                >
                  Rever pedido
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* NOVO PASSO 4: RESUMO */}
          {step === 5 && (
            <div className="space-y-6 animate-klasse-fade-in">
              <div className="flex items-center gap-3 border-b border-border pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                  <ShieldCheck size={20} />
                </div>
                <h3 className="text-xl font-semibold text-foreground">Resumo da Inscrição</h3>
              </div>

              <div className="grid gap-4 rounded-xl bg-muted p-4 sm:p-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Aluno</p>
                    <p className="text-sm font-black text-foreground">{formData.nome_completo}</p>
                    <p className="text-xs text-muted-foreground">{formData.email || "Sem e-mail"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Responsável</p>
                    <p className="text-sm font-black text-foreground">{formData.responsavel_nome}</p>
                    <p className="text-xs text-muted-foreground">{formData.responsavel_contato}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Nível de ensino</p>
                    <p className="text-sm font-black text-foreground">
                      {config.cursos.find(c => c.id === formData.curso_id)?.nome}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Classe / Turno</p>
                    <p className="text-sm font-black text-foreground">
                      {config.classes.find(item => item.id === formData.classe_id)?.nome || "Sem preferência"}
                      {formData.turno ? ` (${formatTurnoDisplay(formData.turno)})` : ""}
                    </p>
                  </div>
                  <div className="col-span-full">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Documentos Anexados</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {Object.keys(formData.documentos).length > 0 ? (
                        Object.keys(formData.documentos).map(k => (
                          <span key={k} className="inline-flex items-center gap-1 rounded-md bg-green-50 px-2 py-1 text-[10px] font-bold text-green-700 border border-green-100 uppercase">
                            <ShieldCheck size={10} />
                            {k.replace('_', ' ')}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Nenhum documento anexado</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-blue-50 p-4 text-xs text-blue-700 flex items-start gap-3">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <p>{isPreCandidatura ? "Ao finalizar, a sua pré-inscrição será enviada à escola. Receberá um número de protocolo para acompanhamento." : "Ao finalizar, o seu pedido de matrícula será enviado à escola. A matrícula só será efectivada após confirmação da secretaria. Receberá um número de protocolo."}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                <button
                  type="button"
                  onClick={prevStep}
                  className="flex items-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-bold text-muted-foreground hover:bg-muted transition"
                >
                  <ArrowLeft size={18} />
                  Corrigir Dados
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold hover:opacity-90 transition disabled:opacity-50 shadow-sm"
                  style={{ backgroundColor: theme.accent, color: theme.accentForeground }}
                >
                  {loading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      A enviar...
                    </>
                  ) : (
                    <>
                      Submeter pedido de matrícula
                      <CheckCircle2 size={18} />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Footer & Support */}
        <div className="border-t border-border bg-muted p-4 sm:p-8">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            {whatsappNumber ? (
              <div className="text-center md:text-left">
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-1">Precisa de ajuda?</p>
                <p className="text-sm text-muted-foreground">Fale diretamente com nossa secretaria</p>
              </div>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-3">
               {whatsappNumber && (
                 <>
                   <a
                     href={`https://wa.me/${whatsappNumber.replace(/\D/g, '')}?text=Olá, estou no portal de matrículas da escola ${config.escola.nome} e preciso de ajuda.`}
                     target="_blank"
                     rel="noopener noreferrer"
                     className="flex items-center gap-2 rounded-xl bg-green-500 px-6 py-3 text-sm font-bold text-white hover:bg-green-600 transition shadow-lg shadow-green-200"
                   >
                     <MessageCircle size={18} />
                     WhatsApp
                   </a>
                   <div className="h-10 w-px bg-slate-200 hidden md:block" />
                 </>
               )}
               <div className="text-center md:text-left">
                 <p className="text-[8px] font-bold uppercase tracking-widest text-muted-foreground">Tecnologia por</p>
                 <p className="text-[10px] font-black text-foreground uppercase tracking-tighter">Plataforma Klasse</p>
               </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
