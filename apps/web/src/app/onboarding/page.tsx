// apps/web/src/app/onboarding/page.tsx
// Build trigger: synchronizing with remote environment
"use client";

import { SchoolContactsFields } from "@/components/super-admin/SchoolContactsFields";
import { schoolContactsSchema, schoolYearOptions, type SchoolContact } from "@/lib/crm/school-contacts";
import { useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { parseQuoteStudents, premiumMonthlyQuote } from "../../../../../packages/commercial-pricing";
import { 
  Users, 
  XCircle, 
  RefreshCw,
  Clock,
  Building2,
  Layout,
  Info,
  Sunrise,
  Sun,
  Moon
} from "lucide-react";

// ─── Tipos ────────────────────────────────────────────────────────────────────
interface ClasseConfig {
  id: string;
  nome: string;
  nivel: "EP" | "ESG";
  activa: boolean;
}

type PlanoInteresse = "essencial" | "profissional" | "premium";

interface FormData {
  // Passo 1 — Escola
  escola_nome: string;
  escola_nif: string;
  escola_abrev: string;
  escola_codigo: string;
  escola_morada: string;
  escola_municipio: string;
  escola_provincia: string;
  escola_tel: string;
  escola_email: string;
  director_nome: string;
  director_tel: string;
  ano_letivo: string;
  // Passo 2 — Classes
  classes: ClasseConfig[];
  // Passo 3 — Estrutura & Dimensão
  turnos: string[];
  total_alunos: string;
  faixa_propina: string;
  plano_interesse: PlanoInteresse | "";
  commercial: {
    trial_days: string;
    taxa_ativacao: string;
    mensalidade_kz: string;
    curriculum_preset: string;
  };
  // Passo 4 — Utilizadores
  utilizadores: {
    principal: { nome: string; tel: string; nivel_exp: string };
    contactos_primeiro_acesso: SchoolContact[];
  };
  // Passo 5 — Financeiro
  financeiro: {
    data_inicio: string;
    dia_vencimento: string;
    mes_inicio: string;
    mes_fim: string;
    dados_bancarios: string;
  };
}

// ─── Constantes ───────────────────────────────────────────────────────────────
const CLASSES_INICIAL: ClasseConfig[] = [
  { id: "ini", nome: "Iniciação", nivel: "EP", activa: true },
  { id: "1",   nome: "1ª Classe", nivel: "EP", activa: true },
  { id: "2",   nome: "2ª Classe", nivel: "EP", activa: true },
  { id: "3",   nome: "3ª Classe", nivel: "EP", activa: true },
  { id: "4",   nome: "4ª Classe", nivel: "EP", activa: true },
  { id: "5",   nome: "5ª Classe", nivel: "EP", activa: true },
  { id: "6",   nome: "6ª Classe", nivel: "EP", activa: true },
  { id: "7",   nome: "7ª Classe", nivel: "ESG", activa: true },
  { id: "8",   nome: "8ª Classe", nivel: "ESG", activa: true },
  { id: "9",   nome: "9ª Classe", nivel: "ESG", activa: true },
];

const MUNICIPIOS_POR_PROVINCIA: Record<string, string[]> = {
  "Bengo": ["Ambriz", "Bula Atumba", "Dande", "Dembos", "Nambuangongo", "Pango Aluquém"],
  "Benguela": ["Balombo", "Baía Farta", "Benguela", "Bocoio", "Catumbela", "Chongorói", "Cubal", "Ganda", "Lobito"],
  "Bié": ["Andulo", "Camacupa", "Catabola", "Chinguar", "Chitembo", "Cuemba", "Cunhinga", "Kuito", "Nharea"],
  "Cabinda": ["Belize", "Buco-Zau", "Cabinda", "Cacongo"],
  "Cuando Cubango": ["Calai", "Cuangar", "Cuchi", "Cuito Cuanavale", "Dirico", "Mavinga", "Menongue", "Nancova", "Rivungo"],
  "Cuanza Norte": ["Ambaca", "Banga", "Bolongongo", "Cambambe", "Cazengo", "Golungo Alto", "Lucala", "Ngonguembo", "Quiculungo", "Samba Caju"],
  "Cuanza Sul": ["Amboim", "Cassongue", "Cela", "Conda", "Ebo", "Libolo", "Mussende", "Porto Amboim", "Quibala", "Quilenda", "Seles", "Sumbe"],
  "Cunene": ["Cahama", "Cuanhama", "Curoca", "Cuvelai", "Namacunde", "Ombadja"],
  "Huambo": ["Bailundo", "Caála", "Catchiungo", "Ecunha", "Huambo", "Londuimbali", "Longonjo", "Mungo", "Tchicala Tcholoanga", "Tchindjenje", "Ukuma"],
  "Huíla": ["Caconda", "Cacula", "Caluquembe", "Chiange", "Chibia", "Chicomba", "Chipindo", "Cuvango", "Humpata", "Jamba", "Lubango", "Matala", "Quilengues", "Quipungo"],
  "Luanda": ["Belas", "Cacuaco", "Cazenga", "Icolo e Bengo", "Kilamba Kiaxi", "Luanda", "Maianga", "Quissama", "Rangel", "Talatona", "Viana"],
  "Lunda Norte": ["Cambulo", "Capenda Camulemba", "Caungula", "Chitato", "Cuango", "Cuilo", "Lubalo", "Lucapa", "Lóvua", "Xá-Muteba"],
  "Lunda Sul": ["Cacolo", "Dala", "Muconda", "Saurimo"],
  "Malanje": ["Cacuso", "Calandula", "Cambundi-Catembo", "Cangandala", "Caombo", "Cuaba Nzogo", "Cunda-dia-Baze", "Kiwaba Nzoji", "Luquembo", "Malanje", "Marimba", "Massango", "Mucari", "Quela", "Quirima"],
  "Moxico": ["Camanongue", "Cameia", "Cazombo", "Luau", "Luena", "Luchazes", "Lumbala N'guimbo", "Léua"],
  "Namibe": ["Bibala", "Camucuio", "Moçâmedes", "Tombwa", "Virei"],
  "Uíge": ["Alto Cauale", "Ambuila", "Bembe", "Buengas", "Bungo", "Damba", "Maquela do Zombo", "Mucaba", "Negage", "Puri", "Quimbele", "Quitexe", "Songo", "Uíge"],
  "Zaire": ["Cuimba", "M'Banza Kongo", "Noqui", "Nzeto", "Soyo", "Tomboco"],
};

const PROVINCIAS = Object.keys(MUNICIPIOS_POR_PROVINCIA);

const FAIXAS_PROPINA = [
  { value: "ate_5k", label: "Até 5.000 Kz / mês" },
  { value: "5k_15k", label: "5.000 a 15.000 Kz / mês" },
  { value: "15k_40k", label: "15.000 a 40.000 Kz / mês" },
  { value: "acima_40k", label: "Acima de 40.000 Kz / mês" },
];

const PLANOS_INTERESSE: Array<{
  value: PlanoInteresse;
  label: string;
  resumo: string;
}> = [
  {
    value: "essencial",
    label: "Essencial",
    resumo: "Para escolas que querem começar com matrícula online e organização base.",
  },
  {
    value: "profissional",
    label: "Profissional",
    resumo: "Para escolas que querem secretaria, cobrança e portal do aluno com mais rotina comercial.",
  },
  {
    value: "premium",
    label: "Premium",
    resumo: "Para escolas que querem operação completa, relatórios e acompanhamento prioritário.",
  },
];

const CURRICULUM_PRESETS = [
  { value: "", label: "Definir manualmente no onboarding" },
  { value: "pre_escolar", label: "Educação Pré-Escolar" },
  { value: "primario_generico", label: "Ensino Primário (1ª à 6ª Classe)" },
  { value: "esg_ciclo1", label: "Iº Ciclo do Ensino Secundário (7ª à 9ª Classe)" },
  { value: "esg_puniv_cfb", label: "PUNIV - Ciências Físicas e Biológicas" },
  { value: "esg_puniv_cej", label: "PUNIV - Ciências Económicas e Jurídicas" },
  { value: "esg_puniv_cch", label: "PUNIV - Ciências Sociais e Humanas" },
  { value: "tec_informatica", label: "Técnico de Informática" },
  { value: "tec_contabilidade", label: "Técnico de Contabilidade" },
  { value: "tec_informatica_gestao", label: "Técnico de Informática de Gestão" },
  { value: "tec_saude_enfermagem", label: "Técnico de Enfermagem" },
  { value: "tec_saude_analises", label: "Técnico de Análises Clínicas" },
];

const MESES = [
  { value: "1", label: "Janeiro" },
  { value: "2", label: "Fevereiro" },
  { value: "3", label: "Março" },
  { value: "4", label: "Abril" },
  { value: "5", label: "Maio" },
  { value: "6", label: "Junho" },
  { value: "7", label: "Julho" },
  { value: "8", label: "Agosto" },
  { value: "9", label: "Setembro" },
  { value: "10", label: "Outubro" },
  { value: "11", label: "Novembro" },
  { value: "12", label: "Dezembro" },
];

const FORM_INICIAL: FormData = {
  escola_nome: "", escola_nif: "", escola_abrev: "", escola_codigo: "",
  escola_morada: "", escola_municipio: "", escola_provincia: "Luanda",
  escola_tel: "", escola_email: "",
  director_nome: "", director_tel: "",
  ano_letivo: String(new Date().getFullYear()),
  classes: CLASSES_INICIAL,
  turnos: ["M"],
  total_alunos: "",
  faixa_propina: "",
  plano_interesse: "",
  commercial: {
    trial_days: "15",
    taxa_ativacao: "50000",
    mensalidade_kz: "",
    curriculum_preset: "",
  },
  utilizadores: {
    principal: { nome: "", tel: "", nivel_exp: "" },
    contactos_primeiro_acesso: [],
  },
  financeiro: {
    data_inicio: "", dia_vencimento: "", mes_inicio: "2",
    mes_fim: "12",
    dados_bancarios: "",
  },
};

const TOTAL_PASSOS = 6;

// ─── Componentes auxiliares ───────────────────────────────────────────────────
function Label({ children, required, optional }: {
  children: React.ReactNode; required?: boolean; optional?: boolean;
}) {
  return (
    <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
      {children}
      {required && <span className="text-red-500 ml-1">*</span>}
      {optional && <span className="text-slate-400 font-normal normal-case tracking-normal ml-1">(opcional)</span>}
    </label>
  );
}

function Input({ className = "", ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`w-full px-4 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 
        bg-white outline-none transition-all
        focus:border-[#1F6B3B] focus:ring-4 focus:ring-[#1F6B3B]/10
        placeholder:text-slate-300 ${className}`}
      {...props}
    />
  );
}

function Select({ className = "", children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`w-full px-4 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 
        bg-white outline-none transition-all cursor-pointer appearance-none
        focus:border-[#1F6B3B] focus:ring-4 focus:ring-[#1F6B3B]/10 ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

function Textarea({ className = "", ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`w-full px-4 py-2.5 border border-slate-200 rounded-xl text-sm text-slate-800 
        bg-white outline-none transition-all resize-y min-h-[80px] leading-relaxed
        focus:border-[#1F6B3B] focus:ring-4 focus:ring-[#1F6B3B]/10
        placeholder:text-slate-300 ${className}`}
      {...props}
    />
  );
}

function Hint({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={`text-[10px] text-slate-400 mt-1.5 leading-relaxed ${className}`}>{children}</p>;
}

function InfoBox({ children, variant = "gold" }: { children: React.ReactNode; variant?: "gold" | "green" }) {
  const styles = {
    gold:  "bg-amber-50 border-amber-200 text-amber-800",
    green: "bg-emerald-50 border-emerald-200 text-emerald-800",
  };
  return (
    <div className={`flex gap-3 p-4 rounded-2xl border text-sm leading-relaxed mb-6 ${styles[variant]}`}>
      <span className="text-base flex-shrink-0 mt-0.5">{variant === "gold" ? <Info size={16} className="text-amber-600" /> : "✓"}</span>
      <span>{children}</span>
    </div>
  );
}

function SectionSep({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 my-8">
      <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400 whitespace-nowrap">{children}</span>
      <div className="flex-1 h-px bg-slate-100" />
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────
export default function OnboardingPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-[#F8FAF9] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4">
          <RefreshCw className="w-8 h-8 animate-spin text-[#1F6B3B]" />
          <p className="text-sm font-bold text-slate-500 uppercase tracking-widest">A carregar formulário...</p>
        </div>
      </div>
    }>
      <OnboardingContent />
    </Suspense>
  );
}

function OnboardingContent() {
  const searchParams = useSearchParams();
  const parceiroRef = (searchParams?.get("ref") || "").trim().toUpperCase();

  const [passo, setPasso]       = useState(1);
  const [form, setForm]         = useState<FormData>(() => {
    const plano = PLANOS_INTERESSE.find(item => item.value === searchParams?.get("plano"))?.value;
    return {
      ...FORM_INICIAL,
      plano_interesse: plano ?? FORM_INICIAL.plano_interesse,
      total_alunos: plano === "premium" ? String(parseQuoteStudents(searchParams?.get("alunos")) ?? "") : FORM_INICIAL.total_alunos,
    };
  });
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<{ trackingToken: string | null } | null>(null);
  const [erro, setErro]         = useState<string | null>(null);
  const emEnvio = useRef(false);
  const avisoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (erro) avisoRef.current?.focus();
  }, [erro, passo]);

  const premiumStudents = parseQuoteStudents(form.total_alunos);
  const isPremium = form.plano_interesse === "premium";
  const monthlyEstimate = isPremium ? (premiumStudents === null ? "" : String(premiumMonthlyQuote(premiumStudents))) : form.commercial.mensalidade_kz;

  // ── Helpers ──────────────────────────────────────────────────────────────
  const update = (field: keyof FormData, value: unknown) =>
    setForm(f => ({ ...f, [field]: value }));

  const updateFin = (field: keyof FormData["financeiro"], value: unknown) =>
    setForm(f => ({ ...f, financeiro: { ...f.financeiro, [field]: value } }));

  const updateCommercial = (field: keyof FormData["commercial"], value: unknown) =>
    setForm(f => ({ ...f, commercial: { ...f.commercial, [field]: String(value ?? "") } }));

  const updateUtil = (field: keyof FormData["utilizadores"]["principal"], value: string) =>
    setForm(f => ({
      ...f,
      utilizadores: {
        ...f.utilizadores,
        principal: { ...f.utilizadores.principal, [field]: value },
      },
    }));

  const classesActivas = form.classes.filter(c => c.activa);

  // ── Classes ──────────────────────────────────────────────────────────────
  function toggleClasse(id: string) {
    setForm(f => ({
      ...f,
      classes: f.classes.map(c => c.id === id ? { ...c, activa: !c.activa } : c),
    }));
  }

  // ── Turnos ───────────────────────────────────────────────────────────────
  function toggleTurno(code: string) {
    setForm(f => {
      const jaActivo = f.turnos.includes(code);
      const novos    = jaActivo ? f.turnos.filter(t => t !== code) : [...f.turnos, code];
      return { ...f, turnos: novos };
    });
  }

  // ── Navegação ────────────────────────────────────────────────────────────
  function erroDoPasso(etapa: number): string | null {
    if (etapa === 1 && (!form.escola_nome.trim() || !form.escola_nif.trim())) {
      return "Preenche o nome e o NIF da escola.";
    }
    if (etapa === 3) {
      if (!form.faixa_propina) return "Selecciona a faixa de propina da escola.";
      if (!form.total_alunos.trim() || (isPremium && premiumStudents === null)) {
        return "Indica o número de alunos da escola.";
      }
      if (!form.plano_interesse) return "Selecciona o plano de interesse.";
      const taxa = Number(form.commercial.taxa_ativacao);
      if (!Number.isFinite(taxa) || taxa <= 0) return "Indica uma taxa de activação maior que zero.";
    }
    if (etapa === 4 && !schoolContactsSchema.safeParse(form.utilizadores.contactos_primeiro_acesso).success) {
      return "Confere o nome, o e-mail individual e o telefone de cada responsável.";
    }
    return null;
  }

  function irParaPasso(etapa: number) {
    if (emEnvio.current) return;
    setErro(null);
    setPasso(etapa);
  }

  function avancar() {
    if (passo >= TOTAL_PASSOS || emEnvio.current) return;
    const mensagem = erroDoPasso(passo);
    if (mensagem) {
      setErro(mensagem);
      return;
    }
    irParaPasso(passo + 1);
  }

  function recuar() {
    if (passo > 1) irParaPasso(passo - 1);
  }

  const progresso = Math.round((passo / TOTAL_PASSOS) * 100);

  // ── Submit ───────────────────────────────────────────────────────────────
  async function submeter() {
    if (emEnvio.current) return;
    for (const etapa of [1, 3, 4]) {
      const mensagem = erroDoPasso(etapa);
      if (mensagem) {
        setPasso(etapa);
        setErro(mensagem);
        return;
      }
    }

    emEnvio.current = true;
    setSubmitting(true);
    setErro(null);
    try {
      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...form,
          commercial: { ...form.commercial, mensalidade_kz: monthlyEstimate },
          parceiro_ref: parceiroRef || null,
        }),
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; tracking_token?: string } | null;
      if (!response.ok || !result?.ok) {
        setErro(
          response.status >= 400 && response.status < 500 && result?.error
            ? result.error
            : "Não foi possível confirmar o envio. Os teus dados continuam no formulário."
        );
        return;
      }
      const token = result.tracking_token;
      setConfirmation({
        trackingToken: typeof token === "string" && /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(token) ? token : null,
      });
    } catch {
      setErro("A ligação falhou e não foi possível confirmar o envio. Os teus dados continuam no formulário.");
    } finally {
      emEnvio.current = false;
      setSubmitting(false);
    }
  }

  // ── Página de confirmação ─────────────────────────────────────────────────
  if (confirmation) {
    return (
      <div className="min-h-screen bg-[#F8FAF9] flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center animate-klasse-fade-up">
          <div className="w-20 h-20 rounded-full bg-[#E8F5EE] flex items-center justify-center mx-auto mb-6">
            <span className="text-4xl text-[#1F6B3B]">✓</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-800 mb-3 font-sora">
            Pedido recebido!
          </h1>
          <p className="text-slate-500 leading-relaxed mb-8">
            Recebemos os dados de <strong className="text-slate-700">{form.escola_nome}</strong>.
          </p>
          <div className="bg-white border border-slate-100 rounded-3xl p-6 text-left text-sm text-slate-700 leading-relaxed shadow-sm">
            <p className="font-bold mb-2 flex items-center gap-2">
              <Clock size={16} className="text-amber" aria-hidden="true" /> Em análise pela equipa KLASSE
            </p>
            <p>Não precisas de preencher mais nada agora. Vamos rever os dados e indicar o próximo passo.</p>
          </div>
          {confirmation.trackingToken && (
            <div className="mt-5">
              <a
                href={`/onboarding/acompanhar/${confirmation.trackingToken}`}
                className="flex min-h-11 w-full items-center justify-center rounded-xl bg-[#1F6B3B] px-4 py-3 text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1F6B3B]"
              >
                Acompanhar pedido
              </a>
              <p className="mt-3 text-sm text-slate-600">Guarda o link para consultares o pedido mais tarde.</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Render principal ──────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#F8FAF9] flex flex-col font-sans">

      {/* Header */}
      <header className="bg-white border-b border-slate-100 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-6 py-4 flex items-center justify-between">
          <div>
            <span className="font-black text-[#1F6B3B] text-xl tracking-tighter">KLASSE.</span>
            <span className="text-slate-400 text-[10px] font-bold uppercase tracking-widest ml-3 border-l pl-3 border-slate-100">Candidatura</span>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-24 h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1F6B3B] rounded-full transition-all duration-500"
                style={{ width: `${progresso}%` }}
              />
            </div>
            <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap">
              {passo} / {TOTAL_PASSOS}
            </span>
          </div>
        </div>
      </header>

      {/* Stepper */}
      <div className="bg-white border-b border-slate-100 overflow-x-auto scrollbar-hide">
        <div className="max-w-2xl mx-auto px-6 py-3 min-w-[500px]">
          <div className="flex gap-1">
            {[
              "Escola", "Classes", "Estrutura", "Contacto", "Financeiro", "Resumo"
            ].map((label, i) => {
              const n = i + 1;
              const estado = n < passo ? "done" : n === passo ? "active" : "idle";
              return (
                <button
                  key={n}
                  onClick={() => irParaPasso(n)}
                  type="button"
                  aria-current={estado === "active" ? "step" : undefined}
                  disabled={n >= passo || submitting}
                  className={`flex-1 text-center py-1.5 text-[10px] font-bold uppercase tracking-wider rounded-lg transition-all
                    ${estado === "active" ? "bg-[#E8F5EE] text-[#1F6B3B]" : ""}
                    ${estado === "done"   ? "text-[#1F6B3B] cursor-pointer hover:bg-[#E8F5EE]" : ""}
                    ${estado === "idle"   ? "text-slate-300 cursor-default" : ""}
                  `}
                >
                  {estado === "done" ? "✓ " : `${n}. `}{label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Conteúdo */}
      <main className="flex-1 max-w-2xl mx-auto w-full px-6 py-10">
        {erro && (
          <div ref={avisoRef} tabIndex={-1} role="alert" className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-900">
            <XCircle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            <p>{erro}</p>
          </div>
        )}
        {parceiroRef && (
          <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-bold leading-relaxed text-amber-800">
            Pedido iniciado pela campanha Escola Moderna. Código do parceiro: <span className="font-black">{parceiroRef}</span>
          </div>
        )}

        {/* ═══ PASSO 1 — ESCOLA ════════════════════════════════════════════ */}
        {passo === 1 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 1</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Dados da Escola</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Informações institucionais básicas para o registo da sua unidade.
              </p>
            </div>

            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <Label required>Nome Oficial da Escola</Label>
                  <Input
                    value={form.escola_nome}
                    onChange={e => update("escola_nome", e.target.value)}
                    placeholder="Ex: Colégio Nossa Senhora da Paz"
                  />
                </div>
                <div>
                  <Label required>NIF</Label>
                  <Input
                    value={form.escola_nif}
                    onChange={e => update("escola_nif", e.target.value.replace(/\D/g, '').slice(0, 9))}
                    placeholder="9 dígitos"
                    maxLength={9}
                  />
                </div>
              </div>
              <Hint className="-mt-3">Nomes e NIF devem corresponder ao alvará oficial.</Hint>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label optional>Abreviatura</Label>
                  <Input
                    value={form.escola_abrev}
                    onChange={e => update("escola_abrev", e.target.value)}
                    placeholder="Ex: CNSP"
                  />
                </div>
                <div>
                  <Label optional>Código da Escola</Label>
                  <Input
                    value={form.escola_codigo}
                    onChange={e => update("escola_codigo", e.target.value)}
                    placeholder="Ex: 456/2024"
                  />
                </div>
              </div>

              <div>
                <Label required>Morada Completa</Label>
                <Input
                  value={form.escola_morada}
                  onChange={e => update("escola_morada", e.target.value)}
                  placeholder="Ex: Rua da Liberdade, nº 45, Rangel, Luanda"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label required>Província</Label>
                  <Select
                    value={form.escola_provincia}
                    onChange={e => {
                      update("escola_provincia", e.target.value);
                      update("escola_municipio", "");
                    }}
                  >
                    <option value="">Seleccionar...</option>
                    {PROVINCIAS.map((provincia) => (
                      <option key={provincia} value={provincia}>
                        {provincia}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label required>Município</Label>
                  <Select
                    value={form.escola_municipio}
                    onChange={e => update("escola_municipio", e.target.value)}
                  >
                    <option value="">Seleccionar...</option>
                    {(MUNICIPIOS_POR_PROVINCIA[form.escola_provincia] ?? []).map((municipio) => (
                      <option key={municipio} value={municipio}>
                        {municipio}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div><Label optional>E-mail institucional</Label><Input type="email" value={form.escola_email} onChange={e=>update("escola_email",e.target.value)}/></div>
                <div><Label optional>Telefone institucional</Label><Input type="tel" value={form.escola_tel} onChange={e=>update("escola_tel",e.target.value)}/></div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label required>Nome do Director(a)</Label>
                  <Input
                    value={form.director_nome}
                    onChange={e => update("director_nome", e.target.value)}
                    placeholder="Nome completo"
                  />
                </div>
                <div>
                  <Label optional>Contacto Directo</Label>
                  <Input
                    value={form.director_tel}
                    onChange={e => update("director_tel", e.target.value)}
                    placeholder="9XXXXXXXX"
                    type="tel"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ═══ PASSO 2 — CLASSES ═══════════════════════════════════════════ */}
        {passo === 2 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 2</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Classes Disponíveis</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Seleccione as classes que a sua escola lecciona actualmente.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {form.classes.map((cls) => (
                <button
                  key={cls.id}
                  onClick={() => toggleClasse(cls.id)}
                  className={`flex items-center justify-between p-4 rounded-2xl border-2 transition-all text-left
                    ${cls.activa 
                      ? "border-[#1F6B3B] bg-white shadow-sm" 
                      : "border-slate-100 bg-slate-50/50 opacity-60"}`}
                >
                  <div className="flex items-center gap-4">
                    <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all
                      ${cls.activa ? "border-[#1F6B3B] bg-[#1F6B3B]" : "border-slate-300 bg-white"}`}>
                      {cls.activa && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                    </div>
                    <div>
                      <span className="text-sm font-bold text-slate-700">{cls.nome}</span>
                      <span className="text-[9px] font-black uppercase text-slate-400 ml-3 tracking-widest">{cls.nivel === "EP" ? "Primário" : "Secundário"}</span>
                    </div>
                  </div>
                  {cls.activa && <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-tighter">Activada</span>}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ═══ PASSO 3 — ESTRUTURA & DIMENSÃO ══════════════════════════════ */}
        {passo === 3 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 3</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Estrutura & Dimensão</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Estimativa de volume operacional para dimensionamento do sistema.
              </p>
            </div>

            <SectionSep>Turnos em funcionamento</SectionSep>

            <div className="grid grid-cols-3 gap-3 mb-8">
              {[
                { code: "M", label: "Manhã",  icon: <Sunrise className="w-6 h-6 mx-auto text-amber-500" /> },
                { code: "T", label: "Tarde",  icon: <Sun className="w-6 h-6 mx-auto text-amber-500" /> },
                { code: "N", label: "Noite",  icon: <Moon className="w-6 h-6 mx-auto text-indigo-500" /> },
              ].map(t => {
                const activo = form.turnos.includes(t.code);
                return (
                  <button
                    key={t.code}
                    type="button"
                    onClick={() => toggleTurno(t.code)}
                    className={`p-4 rounded-2xl border-2 text-center transition-all
                      ${activo
                        ? "border-[#1F6B3B] bg-[#E8F5EE]"
                        : "border-slate-200 bg-white hover:border-slate-300"}`}
                  >
                    <div className="flex justify-center mb-1">{t.icon}</div>
                    <div className={`text-xl font-black ${activo ? "text-[#1F6B3B]" : "text-slate-700"}`}>
                      {t.code}
                    </div>
                    <div className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">{t.label}</div>
                  </button>
                );
              })}
            </div>

            <SectionSep>Dados comerciais e de faturação</SectionSep>

            <div className="space-y-6">
              <div>
                <Label required>Faixa média de propina por aluno</Label>
                <Select
                  value={form.faixa_propina}
                  onChange={e => update("faixa_propina", e.target.value)}
                >
                  <option value="">Seleccionar faixa...</option>
                  {FAIXAS_PROPINA.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </Select>
                <Hint>O valor médio mensal pago pelos alunos nesta instituição.</Hint>
              </div>

              <div>
                <Label required>Total estimado de alunos</Label>
                <Input
                  type="number"
                  value={form.total_alunos}
                  onChange={e => update("total_alunos", e.target.value)}
                  placeholder="Ex: 500"
                />
                <Hint>Número total de alunos em todos os turnos.</Hint>
              </div>

              <div>
                <Label required>Plano de interesse</Label>
                <div className="grid grid-cols-1 gap-3">
                  {PLANOS_INTERESSE.map((plano) => {
                    const activo = form.plano_interesse === plano.value;
                    return (
                      <button
                        key={plano.value}
                        type="button"
                        onClick={() => update("plano_interesse", plano.value)}
                        className={`flex items-start gap-4 rounded-2xl border-2 p-4 text-left transition-all
                          ${activo
                            ? "border-[#1F6B3B] bg-[#E8F5EE] shadow-sm"
                            : "border-slate-200 bg-white hover:border-slate-300"}`}
                      >
                        <span className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border-2
                          ${activo ? "border-[#1F6B3B] bg-[#1F6B3B]" : "border-slate-300 bg-white"}`}
                        >
                          {activo && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                        <span>
                          <span className={`block text-sm font-black ${activo ? "text-[#1F6B3B]" : "text-slate-800"}`}>
                            {plano.label}
                          </span>
                          <span className="mt-1 block text-xs leading-relaxed text-slate-500">
                            {plano.resumo}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <Hint>Esta referência fica no pedido para a equipa comercial validar a proposta certa.</Hint>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label required>Trial negociado</Label>
                  <Input
                    type="number"
                    min={0}
                    max={30}
                    value={form.commercial.trial_days}
                    onChange={e => updateCommercial("trial_days", Math.min(30, Math.max(0, Number(e.target.value || 0))))}
                    placeholder="15"
                  />
                  <Hint>Máximo 30 dias.</Hint>
                </div>
                <div>
                  <Label required>Taxa de ativação</Label>
                  <Input
                    type="number"
                    min={0}
                    step={1000}
                    value={form.commercial.taxa_ativacao}
                    onChange={e => updateCommercial("taxa_ativacao", Math.max(0, Number(e.target.value || 0)))}
                    placeholder="50000"
                  />
                  <Hint>Valor em Kz.</Hint>
                </div>
                <div>
                  <Label optional>Mensalidade estimada</Label>
                  <Input
                    type="number"
                    min={0}
                    step={1000}
                    value={monthlyEstimate}
                    readOnly={isPremium}
                    onChange={e => updateCommercial("mensalidade_kz", Math.max(0, Number(e.target.value || 0)))}
                    placeholder="Ex: 75000"
                  />
                  <Hint>{isPremium ? "Calculado pelo número de alunos." : "Valor SaaS previsto."}</Hint>
                </div>
              </div>

              <div>
                <Label optional>Modelo curricular inicial</Label>
                <Select
                  value={form.commercial.curriculum_preset}
                  onChange={e => updateCommercial("curriculum_preset", e.target.value)}
                >
                  {CURRICULUM_PRESETS.map((preset) => (
                    <option key={preset.value || "manual"} value={preset.value}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
                <Hint>Quando selecionado, este preset fica disponível para acelerar o setup da escola depois do provisionamento.</Hint>
              </div>
            </div>
          </div>
        )}

        {/* ═══ PASSO 4 — CONTACTO OPERACIONAL ══════════════════════════════ */}
        {passo === 4 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 4</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Contacto Operacional</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Dados da pessoa que será o ponto de contacto para a formação técnica.
              </p>
            </div>

            <InfoBox variant="green">
              Geralmente é o responsável pela Secretaria ou o Administrador de TI.
            </InfoBox>

            <div className="space-y-5">
              <div>
                <Label required>Nome do Responsável Operacional</Label>
                <Input
                  value={form.utilizadores.principal.nome}
                  onChange={e => updateUtil("nome", e.target.value)}
                  placeholder="Nome completo"
                />
              </div>
              
              <div>
                <Label required>Telefone / WhatsApp</Label>
                <Input
                  value={form.utilizadores.principal.tel}
                  onChange={e => updateUtil("tel", e.target.value)}
                  placeholder="9XXXXXXXX"
                  type="tel"
                />
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                <h2 className="font-semibold text-klasse-green">Primeiros acessos</h2>
                <SchoolContactsFields value={form.utilizadores.contactos_primeiro_acesso} onChange={contactos_primeiro_acesso=>setForm(f=>({...f,utilizadores:{...f.utilizadores,contactos_primeiro_acesso}}))}/>
              </div>
              <div>
                <Label optional>Experiência com Informática</Label>
                <Select
                  value={form.utilizadores.principal.nivel_exp}
                  onChange={e => updateUtil("nivel_exp", e.target.value)}
                >
                  <option value="">Seleccionar nível...</option>
                  <option value="basico">Básica — Usa o telefone, pouco computador</option>
                  <option value="medio">Média — Word, Excel, Redes Sociais</option>
                  <option value="avancado">Avançada — Confortável com softwares de gestão</option>
                </Select>
              </div>
            </div>
          </div>
        )}

        {/* ═══ PASSO 5 — FINANCEIRO ════════════════════════════════════════ */}
        {passo === 5 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 5</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Configuração Financeira</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Dados necessários para a configuração do calendário de cobranças.
              </p>
            </div>

            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label required>Ano Lectivo</Label>
                  <Select value={form.ano_letivo} onChange={e => update("ano_letivo", e.target.value)}>
                    {schoolYearOptions().map(year=><option key={year} value={String(year)}>{year}</option>)}
                  </Select>
                </div>
                <div>
                  <Label required>Dia de Vencimento</Label>
                  <Select
                    value={form.financeiro.dia_vencimento}
                    onChange={e => updateFin("dia_vencimento", e.target.value)}
                  >
                    <option value="">Seleccionar...</option>
                    {[5, 10, 15, 20, 25].map(d => (
                      <option key={d} value={d}>Dia {d}</option>
                    ))}
                    <option value="ultimo">Último dia do mês</option>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Início das Aulas</Label>
                  <Select
                    value={form.financeiro.mes_inicio}
                    onChange={e => updateFin("mes_inicio", e.target.value)}
                  >
                    {MESES.map((mes) => (
                      <option key={mes.value} value={mes.value}>{mes.label}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label>Fim das Aulas</Label>
                  <Select
                    value={form.financeiro.mes_fim}
                    onChange={e => updateFin("mes_fim", e.target.value)}
                  >
                    {MESES.map((mes) => (
                      <option key={mes.value} value={mes.value}>{mes.label}</option>
                    ))}
                  </Select>
                </div>
              </div>

              <div>
                <Label optional>IBAN para Transferências</Label>
                <Textarea
                  value={form.financeiro.dados_bancarios}
                  onChange={e => updateFin("dados_bancarios", e.target.value)}
                  placeholder={`IBAN: AO06 0000 ...\nTitular: ...`}
                />
                <Hint>Estes dados aparecerão nas notas de cobrança para os pais.</Hint>
              </div>
            </div>
          </div>
        )}

        {/* ═══ PASSO 6 — RESUMO ════════════════════════════════════════════ */}
        {passo === 6 && (
          <div className="animate-klasse-fade-up">
            <div className="mb-8">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1F6B3B] mb-2">Passo 6</p>
              <h1 className="text-3xl font-black text-slate-800 tracking-tight mb-2 font-sora">Resumo Final</h1>
              <p className="text-slate-500 text-sm leading-relaxed">
                Revise os seus dados antes de submeter a candidatura.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm space-y-px">
              {/* Escola */}
              <div className="p-6 bg-white border-b border-slate-50">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-2 bg-emerald-50 rounded-xl text-[#1F6B3B]"><Building2 size={16} /></div>
                  <h3 className="text-xs font-black uppercase tracking-widest text-slate-800">Instituição</h3>
                </div>
                <div className="grid grid-cols-2 gap-y-4 gap-x-6 text-sm">
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Nome</p><p className="font-bold text-slate-700">{form.escola_nome}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">NIF</p><p className="font-mono text-slate-700">{form.escola_nif}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Município</p><p className="font-bold text-slate-700">{form.escola_municipio}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Director</p><p className="font-bold text-slate-700">{form.director_nome}</p></div>
                </div>
              </div>

              {/* Topologia */}
              <div className="p-6 bg-white border-b border-slate-50">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-2 bg-slate-50 rounded-xl text-slate-600"><Layout size={16} /></div>
                  <h3 className="text-xs font-black uppercase tracking-widest text-slate-800">Dimensão</h3>
                </div>
                <div className="grid grid-cols-2 gap-y-4 gap-x-6 text-sm">
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Estimativa Alunos</p><p className="font-bold text-slate-700">{form.total_alunos} Alunos</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Faixa de Propina</p><p className="font-bold text-[#1F6B3B]">{FAIXAS_PROPINA.find(f => f.value === form.faixa_propina)?.label}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Plano de Interesse</p><p className="font-bold text-[#1F6B3B]">{PLANOS_INTERESSE.find(p => p.value === form.plano_interesse)?.label}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Trial</p><p className="font-bold text-slate-700">{form.commercial.trial_days || 0} dias</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Taxa de Ativação</p><p className="font-bold text-slate-700">Kz {Number(form.commercial.taxa_ativacao || 0).toLocaleString("pt-PT")}</p></div>
                  <div><p className="text-[10px] font-bold text-muted-foreground uppercase mb-0.5">Mensalidade SaaS</p><p className="font-bold text-foreground">{monthlyEstimate ? `Kz ${Number(monthlyEstimate).toLocaleString("pt-PT")}` : "A validar"}</p></div>
                  <div><p className="text-[10px] font-bold text-slate-400 uppercase mb-0.5">Preset Curricular</p><p className="font-bold text-slate-700">{CURRICULUM_PRESETS.find(p => p.value === form.commercial.curriculum_preset)?.label || "Manual"}</p></div>
                  <div className="col-span-2">
                    <p className="text-[10px] font-bold text-slate-400 uppercase mb-1.5">Classes Activas</p>
                    <div className="flex flex-wrap gap-1.5">
                      {classesActivas.map(c => (
                        <span key={c.id} className="bg-slate-100 px-2.5 py-1 rounded-lg text-[10px] font-bold text-slate-600">{c.nome}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Contacto */}
              <div className="p-6 bg-white border-b border-slate-50">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-2 bg-slate-50 rounded-xl text-slate-600"><Users size={16} /></div>
                  <h3 className="text-xs font-black uppercase tracking-widest text-slate-800">Operacional</h3>
                </div>
                <div className="flex justify-between items-center bg-slate-50 p-4 rounded-2xl">
                  <div>
                    <p className="text-sm font-bold text-slate-700">{form.utilizadores.principal.nome}</p>
                    <p className="text-[10px] font-bold text-slate-400 uppercase">{form.utilizadores.principal.tel}</p>
                  </div>
                  <div className="text-[10px] font-black uppercase bg-white px-3 py-1 rounded-lg border border-slate-100 shadow-sm">Ponto Focal</div>
                </div>
              </div>
            </div>

          </div>
        )}
      </main>

      {/* Footer nav */}
      <footer className="bg-white border-t border-slate-100 sticky bottom-0">
        <div className="max-w-2xl mx-auto px-6 py-4 flex items-center justify-between">
          <button
            type="button"
            onClick={recuar}
            disabled={passo === 1 || submitting}
            className="flex items-center gap-2 px-5 py-2.5 border border-slate-200 rounded-xl
              text-xs font-bold text-slate-500 hover:border-slate-300 hover:text-slate-700
              disabled:opacity-30 disabled:cursor-not-allowed transition-all uppercase tracking-widest"
          >
            ← Anterior
          </button>

          {passo < TOTAL_PASSOS ? (
            <button
              type="button"
              onClick={avancar}
              className="flex items-center gap-2 px-8 py-2.5 bg-emerald text-white
                rounded-xl text-xs font-bold hover:brightness-110 transition-all
                disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-emerald/10 uppercase tracking-widest"
            >
              Continuar →
            </button>
          ) : (
            <button
              type="button"
              onClick={submeter}
              disabled={submitting}
              className="flex items-center gap-2 px-8 py-2.5 bg-emerald text-white
                rounded-xl text-xs font-bold hover:brightness-110 transition-all
                disabled:opacity-60 disabled:cursor-not-allowed shadow-lg shadow-emerald/10 uppercase tracking-widest"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  A enviar...
                </>
              ) : (
                "✓ Submeter pedido"
              )}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
