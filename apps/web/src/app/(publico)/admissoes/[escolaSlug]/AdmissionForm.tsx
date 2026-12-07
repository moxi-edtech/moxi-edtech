"use client";

import { useCallback, useEffect, useState } from "react";
import {
  User,
  GraduationCap,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Loader2,
  School,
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
import { formatTurmaDisplayName, formatTurnoDisplay } from "@/utils/formatters";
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
  } | null;
  candidaturas_formais_abertas?: boolean;
  cursos: Array<{ id: string; nome: string }>;
  classes: Array<{ id: string; nome: string; curso_id: string }>;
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
    formData?: typeof formData;
  };

  const draftStorageKey = `klasse_admission_draft_${config.escola.id}`;

  const parseDraftPayload = useCallback((saved: string): DraftPayload | null => {
    const parsed = JSON.parse(saved) as DraftPayload | typeof formData;
    if (parsed && typeof parsed === "object" && "formData" in parsed) return parsed as DraftPayload;
    return { formData: parsed as typeof formData };
  }, []);

  // Draft Load
  useEffect(() => {
    try {
      const saved = localStorage.getItem(draftStorageKey);
      if (saved) {
        const parsed = parseDraftPayload(saved);
        const savedFormData = parsed?.formData;
        if (savedFormData?.nome_completo || savedFormData?.responsavel_nome || savedFormData?.curso_id) {
          setHasDraft(true);
        }
      }
    } catch {
      // ignore
    }
  }, [draftStorageKey, parseDraftPayload]);

  // Draft Save
  useEffect(() => {
    if (formData.nome_completo || formData.responsavel_nome || formData.curso_id) {
      localStorage.setItem(draftStorageKey, JSON.stringify({ draftId, formData }));
    }
  }, [draftId, draftStorageKey, formData]);

  const handleRestoreDraft = () => {
    try {
      const saved = localStorage.getItem(draftStorageKey);
      if (saved) {
        const parsed = parseDraftPayload(saved);
        if (parsed?.draftId) setDraftId(parsed.draftId);
        if (parsed?.formData) setFormData(parsed.formData);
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

  // Cada turma real permanece visível: turmas paralelas não podem ser colapsadas.
  const turmasDoCurso = formData.curso_id
    ? config.turmas.filter((turma) => turma.curso_id === formData.curso_id)
    : [];
  const turmaOptions = turmasDoCurso.map((turma) => ({
    id: turma.id,
    label: `${turma.nome} · ${formatTurnoDisplay(turma.turno)}`,
  }));
  const classesDoCurso = config.classes.filter((item) => item.curso_id === formData.curso_id);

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
    if (!config.cursos.some(c => c.id === formData.curso_id)) return "Seleccione o curso pretendido.";
    if (isPreCandidatura && !classesDoCurso.some(c => c.id === formData.classe_id)) return "Seleccione a classe pretendida.";
    if (!isPreCandidatura && !turmasDoCurso.some(t => t.id === formData.turma_preferencial_id)) return "Seleccione a turma pretendida.";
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
    if (!formData.sexo) return "Selecione o gênero do estudante.";

    const missingExtra = config.escola.config_portal?.campos_extras?.find(
      (campo) => campo.required && !String(formData.campos_extras[campo.id] ?? "").trim()
    );
    if (missingExtra) return `Informe ${missingExtra.label}.`;

    return null;
  };

  const nextStep = () => {
    setStep((s) => s + 1);
    document.getElementById("admissao-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const prevStep = () => {
    setStep((s) => s - 1);
    document.getElementById("admissao-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleStep1Next = () => {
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

    if (name === "turma_preferencial_id") {
      const selectedTurma = config.turmas.find(t => t.id === value);
      if (selectedTurma) {
        setFormData(prev => ({
          ...prev,
          turma_preferencial_id: value,
          turno: selectedTurma.turno
        }));
      } else {
        setFormData(prev => ({ ...prev, [name]: value }));
      }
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
          draftId,
          ano_letivo: isPreCandidatura ? null : config.ano_letivo?.ano || new Date().getFullYear(),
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

      if (!data?.protocolo) throw new Error("A candidatura foi processada, mas não recebemos o protocolo. Consulte a candidatura antes de reenviar.");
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
          : "Não foi possível enviar a candidatura. Seus dados continuam guardados.");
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
        <p className="mb-3 text-xs font-black uppercase tracking-[0.22em] text-emerald-700">Candidatura recebida</p>
        <h1 className="text-4xl font-black tracking-tight text-slate-950">Inscrição Enviada!</h1>
        {submissionStatus === "lista_espera" ? (
          <p className="mt-4 max-w-xl text-lg font-medium leading-relaxed text-slate-600">
            Obrigado, <span className="font-bold">{formData.nome_completo}</span>. A classe selecionada está lotada no momento, mas sua candidatura entrou para a <b>Lista de Espera</b>.
          </p>
        ) : (
          <p className="mt-4 max-w-xl text-lg font-medium leading-relaxed text-slate-600">
            Obrigado, <span className="font-bold">{formData.nome_completo}</span>. {isPreCandidatura ? "Sua pré-candidatura foi registrada com sucesso." : "Sua intenção de matrícula foi registrada com sucesso."}
          </p>
        )}

        <div className="mx-auto mt-8 w-full max-w-sm rounded-[2rem] border border-emerald-950/10 bg-white p-8 shadow-[0_28px_80px_rgba(45,34,12,0.12)]">
          <p className="text-xs font-black uppercase tracking-widest text-slate-400">Protocolo de Referência</p>
          <p className="mt-2 font-mono text-4xl font-black tracking-tight text-slate-950">{protocolo}</p>
          <div className="mt-6 border-t border-slate-100 pt-6">
            <Link
              href={`/admissoes/${config.escola.slug}/consultar`}
              className="flex items-center justify-center gap-2 rounded-xl bg-[var(--school-accent)] px-6 py-3 text-sm font-semibold text-[var(--school-accent-fg)] transition hover:brightness-95"
            >
              <ShieldCheck size={18} />
              Área da Candidatura
            </Link>
            <p className="mt-4 text-[11px] text-slate-500 leading-relaxed italic">
              * Guarde este código para acompanhar o status da sua vaga.
            </p>
          </div>
        </div>

        <div className="mx-auto mt-10 max-w-md space-y-4">
          <div className="flex gap-3 rounded-xl border border-emerald-950/10 bg-[#fff8ec] p-4 text-left">
            <Clock className="shrink-0 text-emerald-700" size={20} />
            <div>
              <p className="text-sm font-black text-slate-950">O que acontece agora?</p>
              <p className="mt-1 text-xs font-medium leading-relaxed text-slate-600">
                {isPreCandidatura
                  ? "A secretaria analisará seu interesse e entrará em contato quando o próximo período de admissões estiver preparado."
                  : <>A secretaria analisará seus dados. Se aprovado, você receberá uma <b>Reserva de Vaga</b> e poderá enviar o comprovativo de pagamento diretamente por aqui.</>}
              </p>
            </div>
          </div>
        </div>

        <button
          onClick={() => window.location.reload()}
          className="mt-12 text-sm font-bold text-slate-400 hover:text-slate-600 underline underline-offset-4"
        >
          Realizar outra inscrição
        </button>
      </div>
    );
  }

  return (
    <div className="pt-5 sm:pt-8">
      <div id="admissao-formulario" className="mx-3 max-w-4xl overflow-hidden rounded-xl border border-border bg-card shadow-sm sm:mx-4 lg:mx-auto">
        {/* Header */}
        <div className="relative overflow-hidden bg-[var(--school-primary)] px-5 py-6 text-[var(--school-primary-fg)] sm:px-8 sm:py-10">
          <div className="relative z-10 flex flex-col justify-between gap-4 sm:gap-6 md:flex-row md:items-center">
            <div className="flex items-center gap-4">
              {config.escola.logo_url ? (
                <img src={config.escola.logo_url} alt={config.escola.nome} className="h-12 w-12 rounded-xl bg-white p-1.5 object-contain shadow-lg sm:h-16 sm:w-16 sm:rounded-xl sm:p-2" />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10 sm:h-16 sm:w-16 sm:rounded-xl">
                  <School size={32} />
                </div>
              )}
              <div>
                <p className="text-xs font-black uppercase tracking-widest text-[var(--school-primary-fg)]">{isPreCandidatura ? "Pré-candidatura" : "Formulário de Candidatura"}</p>
                <h2 className="text-2xl font-black tracking-tight">Preencha os seus dados</h2>
              </div>
            </div>

            <Link
              href={`/admissoes/${config.escola.slug}/consultar`}
              className="flex shrink-0 items-center gap-2 rounded-xl border border-current px-4 py-2.5 text-xs font-black transition hover:opacity-90"
            >
              <Search size={14} />
              Consultar candidatura
            </Link>
          </div>
          <p className="relative z-10 mt-4 max-w-lg text-sm font-medium leading-relaxed text-[var(--school-primary-fg)]">
            {isPreCandidatura
              ? <>Passo {step} de {TOTAL_STEPS} para demonstrar interesse no próximo período de admissões.</>
              : <>Passo {step} de {TOTAL_STEPS} para submeter a candidatura ao ano lectivo <span className="font-bold">{config.ano_letivo?.ano || "vigente"}</span>.</>}
          </p>

          {/* Progress Bar */}
          <div className="absolute bottom-0 left-0 h-1.5 w-full bg-white/10">
             <div
               className="h-full transition-all duration-500 ease-in-out"
               style={{ width: `${(step / TOTAL_STEPS) * 100}%`, backgroundColor: theme.accent }}
             />
          </div>
        </div>

        <nav aria-label="Etapas da candidatura" className="border-b border-border px-4 py-4 sm:px-8">
          <ol className="grid grid-cols-5 gap-2">
            {stepLabels.map((label, i) => <li key={label} aria-current={step === i+1 ? "step" : undefined} className="flex min-w-0 flex-col items-center gap-2 text-center text-xs"><span className={`flex h-8 w-8 items-center justify-center rounded-full border ${step >= i+1 ? "bg-[var(--school-primary)] text-[var(--school-primary-fg)] border-transparent" : "border-border text-muted-foreground"}`}>{step > i+1 ? <CheckCircle2 size={16} /> : i+1}</span><span className="hidden sm:inline">{label}</span><span className="sr-only sm:hidden">{label}</span></li>)}
          </ol>
          <p className="mt-3 text-center text-sm font-semibold sm:hidden">{stepLabels[step-1]}</p>
        </nav>
        {hasDraft && step === 1 && (
          <div className="bg-amber-50 px-8 py-4 border-b border-amber-100 flex items-center justify-between gap-4 flex-wrap">
            <p className="text-sm text-amber-800 font-medium">Você possui uma inscrição iniciada não concluída.</p>
            <button
              type="button"
              onClick={handleRestoreDraft}
              className="text-xs font-bold text-amber-900 bg-amber-200/50 hover:bg-amber-200 px-4 py-2 rounded-lg transition"
            >
              Continuar de onde parei
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-4 sm:p-8">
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

          {/* NOVO PASSO 1: VAGA + ALUNO */}
          {step === 1 && (
            <div className="space-y-7 animate-klasse-fade-in sm:space-y-10">
              <div className="space-y-4 sm:space-y-6">
                <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-[var(--school-heading)]">
                    <GraduationCap size={20} />
                  </div>
                  <h3 className="text-lg font-black text-slate-950">O que pretende estudar?</h3>
                </div>

                <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Curso <span className="text-red-500">*</span>
                    </span>
                    <select
                      required
                      name="curso_id"
                      value={formData.curso_id}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-emerald-950/10 bg-[#fbfaf4] px-4 py-3 font-semibold text-slate-900 outline-none transition focus:border-[var(--school-primary)] focus:bg-white"
                    >
                      <option value="">Selecionar...</option>
                      {config.cursos.map((c) => (
                        <option key={c.id} value={c.id}>{c.nome}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      {isPreCandidatura ? "Classe de interesse" : "Turma pretendida"} <span className="text-red-500">*</span>
                    </span>
                    <select
                      required
                      name={isPreCandidatura ? "classe_id" : "turma_preferencial_id"}
                      value={isPreCandidatura ? formData.classe_id : formData.turma_preferencial_id}
                      onChange={handleInputChange}
                      disabled={!formData.curso_id}
                      className="w-full rounded-xl border border-emerald-950/10 bg-[#fbfaf4] px-4 py-3 font-semibold text-slate-900 outline-none transition focus:border-[var(--school-primary)] focus:bg-white disabled:opacity-50"
                    >
                      <option value="">Selecionar...</option>
                      {isPreCandidatura
                        ? classesDoCurso.map((item) => (
                            <option key={item.id} value={item.id}>{item.nome}</option>
                          ))
                        : turmaOptions.map((item) => (
                            <option key={item.id} value={item.id}>{item.label}</option>
                          ))}
                    </select>
                  </label>
                  {isPreCandidatura && (
                    <label>
                      <span className="mb-1.5 block text-sm font-medium text-muted-foreground">Turno de interesse</span>
                      <select
                        name="turno"
                        value={formData.turno}
                        onChange={handleInputChange}
                        className="w-full rounded-xl border border-emerald-950/10 bg-[#fbfaf4] px-4 py-3 font-semibold text-slate-900 outline-none transition focus:border-[var(--school-primary)] focus:bg-white"
                      >
                        <option value="">Sem preferência</option>
                        <option value="M">Manhã</option>
                        <option value="T">Tarde</option>
                        <option value="N">Noite</option>
                      </select>
                    </label>
                  )}
                </div>
              </div>
              {isPreCandidatura && (
                <div className="rounded-xl border border-emerald-950/10 bg-[#fff8ec] p-4 text-sm font-medium leading-relaxed text-slate-700">
                  Esta pré-candidatura não reserva vaga, não gera cobrança e não efetiva matrícula. A escola usará estes dados para contactar o responsável quando o próximo ano letivo estiver preparado.
                </div>
              )}

              <div className="flex justify-end pt-4">
                <button type="button" onClick={() => { const invalid = academicValidation(); setError(invalid); if (!invalid) nextStep(); }} className="flex items-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95">Continuar <ArrowRight size={18} /></button>
              </div>
            </div>
          )}
          {step === 2 && (
            <div className="space-y-6">
              <div className="space-y-4 sm:space-y-6">
                <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-[var(--school-heading)]">
                    <User size={20} />
                  </div>
                  <h3 className="text-lg font-black text-slate-950">Identificação do Aluno</h3>
                </div>

                <div className="grid gap-4 sm:gap-6 md:grid-cols-2">
                  <label className="col-span-full">
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Nome Completo <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="text"
                      name="nome_completo"
                      value={formData.nome_completo}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                      placeholder="Nome completo do estudante"
                    />
                  </label>

                  <label className="col-span-full">
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Documento de Identificação {isDocumentNumberRequired && <span className="text-red-500">*</span>}
                    </span>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      <select
                        name="tipo_documento"
                        value={formData.tipo_documento}
                        onChange={handleInputChange}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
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
                        className="md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition font-mono uppercase"
                        placeholder={isDocumentNumberRequired ? "Número" : "Número (se houver)"}
                      />
                    </div>
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Data de Nascimento <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="date"
                      name="data_nascimento"
                      value={formData.data_nascimento}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    />
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Gênero <span className="text-red-500">*</span>
                    </span>
                    <select
                      required
                      name="sexo"
                      value={formData.sexo}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    >
                      <option value="">Selecionar...</option>
                      <option value="M">Masculino</option>
                      <option value="F">Feminino</option>
                      <option value="O">Outro</option>
                    </select>
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                      Telefone <span className="text-red-500">*</span>
                    </span>
                    <input
                      required
                      type="tel"
                      name="telefone"
                      value={formData.telefone}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                      placeholder="9xx xxx xxx"
                    />
                  </label>

                  <label>
                    <span className="mb-1.5 block text-sm font-medium text-muted-foreground">Email (Opcional)</span>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleInputChange}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                      placeholder="email@exemplo.com"
                    />
                  </label>
                </div>
              </div>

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
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-400">
                  <User size={20} />
                </div>
                <h3 className="text-lg font-black text-slate-900">Dados do Responsável</h3>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                <label className="col-span-full">
                  <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                    Nome do Pai/Mãe ou Encarregado <span className="text-red-500">*</span>
                  </span>
                  <input
                    required
                    type="text"
                    name="responsavel_nome"
                    value={formData.responsavel_nome}
                    onChange={handleInputChange}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    placeholder="Nome completo do responsável"
                  />
                </label>

                <label className="col-span-full">
                  <span className="mb-1.5 block text-sm font-medium text-muted-foreground">
                    Telefone de Contacto <span className="text-red-500">*</span>
                  </span>
                  <input
                    required
                    type="tel"
                    name="responsavel_contato"
                    value={formData.responsavel_contato}
                    onChange={handleInputChange}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    placeholder="9xx xxx xxx"
                  />
                </label>

                <label>
                  <span className="mb-1.5 block text-sm font-medium text-muted-foreground">Nome do Pai (opcional)</span>
                  <input
                    type="text"
                    name="pai_nome"
                    value={formData.pai_nome}
                    onChange={handleInputChange}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    placeholder="Nome completo do pai"
                  />
                </label>

                <label>
                  <span className="mb-1.5 block text-sm font-medium text-muted-foreground">Nome da Mãe (opcional)</span>
                  <input
                    type="text"
                    name="mae_nome"
                    value={formData.mae_nome}
                    onChange={handleInputChange}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none focus:border-[var(--school-primary)] transition"
                    placeholder="Nome completo da mãe"
                  />
                </label>
              </div>

              <div className="pt-4 flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-6 py-4 text-sm font-bold text-slate-600 hover:bg-slate-50 transition"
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
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-400">
                  <FileText size={20} />
                </div>
                <h3 className="text-lg font-black text-slate-900">
                  Documentação {requiredDocumentIds.size > 0 ? '' : '(Opcional)'}
                </h3>
              </div>

              <p className="text-sm text-slate-500">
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

              <div className="pt-4 flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-6 py-4 text-sm font-bold text-slate-600 hover:bg-slate-50 transition"
                >
                  <ArrowLeft size={18} />
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={handleStep3Next}
                  className="flex items-center gap-2 rounded-xl bg-[var(--school-accent)] px-5 py-3 text-sm font-semibold text-[var(--school-accent-fg)] hover:brightness-95 transition"
                >
                  Rever candidatura
                  <ArrowRight size={18} />
                </button>
              </div>
            </div>
          )}

          {/* NOVO PASSO 4: RESUMO */}
          {step === 5 && (
            <div className="space-y-6 animate-klasse-fade-in">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-50 text-slate-400">
                  <ShieldCheck size={20} />
                </div>
                <h3 className="text-lg font-black text-slate-900">Resumo da Inscrição</h3>
              </div>

              <div className="grid gap-4 rounded-xl bg-slate-50 p-4 sm:p-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Aluno</p>
                    <p className="text-sm font-black text-slate-900">{formData.nome_completo}</p>
                    <p className="text-xs text-slate-500">{formData.email || "Sem e-mail"}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Responsável</p>
                    <p className="text-sm font-black text-slate-900">{formData.responsavel_nome}</p>
                    <p className="text-xs text-slate-500">{formData.responsavel_contato}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Nível de ensino</p>
                    <p className="text-sm font-black text-slate-900">
                      {config.cursos.find(c => c.id === formData.curso_id)?.nome}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Classe / Turno</p>
                    <p className="text-sm font-black text-slate-900">
                      {isPreCandidatura
                        ? config.classes.find((item) => item.id === formData.classe_id)?.nome || "Sem preferência"
                        : formData.turma_preferencial_id
                        ? (() => {
                            const selectedTurma = config.turmas.find(t => t.id === formData.turma_preferencial_id);
                            return selectedTurma ? formatTurmaDisplayName(selectedTurma) : "Sem preferência";
                          })()
                        : "Sem preferência"}
                      {formData.turno ? ` (${formatTurnoDisplay(formData.turno)})` : ""}
                    </p>
                  </div>
                  <div className="col-span-full">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Documentos Anexados</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {Object.keys(formData.documentos).length > 0 ? (
                        Object.keys(formData.documentos).map(k => (
                          <span key={k} className="inline-flex items-center gap-1 rounded-md bg-green-50 px-2 py-1 text-[10px] font-bold text-green-700 border border-green-100 uppercase">
                            <ShieldCheck size={10} />
                            {k.replace('_', ' ')}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400 italic">Nenhum documento anexado</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-blue-50 p-4 text-xs text-blue-700 flex items-start gap-3">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <p>{isPreCandidatura ? "Ao clicar em finalizar, sua pré-candidatura será enviada para a escola. Você receberá um número de protocolo para acompanhamento." : "Ao clicar em finalizar, sua intenção de matrícula será enviada para a escola. Você receberá um número de protocolo para acompanhamento."}</p>
              </div>

              <div className="pt-4 flex justify-between">
                <button
                  type="button"
                  onClick={prevStep}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 px-6 py-4 text-sm font-bold text-slate-600 hover:bg-slate-50 transition"
                >
                  <ArrowLeft size={18} />
                  Corrigir Dados
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex items-center gap-2 rounded-xl px-10 py-4 text-sm font-semibold hover:opacity-90 transition disabled:opacity-50 shadow-sm"
                  style={{ backgroundColor: theme.accent, color: theme.accentForeground }}
                >
                  {loading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      A enviar...
                    </>
                  ) : (
                    <>
                      Submeter candidatura
                      <CheckCircle2 size={18} />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Footer & Support */}
        <div className="border-t border-slate-100 bg-slate-50 p-4 sm:p-8">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            {whatsappNumber ? (
              <div className="text-center md:text-left">
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1">Precisa de ajuda?</p>
                <p className="text-sm text-slate-600">Fale diretamente com nossa secretaria</p>
              </div>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-3">
               {whatsappNumber && (
                 <>
                   <a
                     href={`https://wa.me/${whatsappNumber.replace(/\D/g, '')}?text=Olá, estou no portal de admissão da escola ${config.escola.nome} e preciso de ajuda.`}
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
                 <p className="text-[8px] font-bold uppercase tracking-widest text-slate-400">Tecnologia por</p>
                 <p className="text-[10px] font-black text-slate-900 uppercase tracking-tighter">Plataforma Klasse</p>
               </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
