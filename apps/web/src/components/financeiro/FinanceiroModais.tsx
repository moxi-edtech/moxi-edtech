"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { RELATORIOS_FINANCEIROS } from "@/components/financeiro/relatorios-financeiros";
import { ecraDoLink, type EcraFinanceiro } from "@/lib/financeiro/ecras-modais";

const ACarregar = () => (
  <div role="status" className="space-y-3 motion-safe:animate-pulse">
    <div className="h-10 rounded-xl bg-muted" />
    <div className="h-64 rounded-xl bg-muted" />
    <span className="sr-only">A carregar…</span>
  </div>
);

const Fila = dynamic(() => import("@/components/financeiro/FilaValidacaoPagamentos").then((m) => m.FilaValidacaoPagamentos), { ssr: false, loading: ACarregar });
const Historico = dynamic(() => import("@/components/financeiro/HistoricoPagamentos").then((m) => m.HistoricoPagamentos), { ssr: false, loading: ACarregar });
const Saidas = dynamic(() => import("@/components/financeiro/Saidas").then((m) => m.Saidas), { ssr: false, loading: ACarregar });
const Salarios = dynamic(() => import("@/components/financeiro/Salarios").then((m) => m.Salarios), { ssr: false, loading: ACarregar });
const Expediente = dynamic(() => import("@/components/secretaria/ExpedienteWorkspace"), { ssr: false, loading: ACarregar });
const Cobrancas = dynamic(() => import("@/app/escola/[id]/(portal)/financeiro/cobrancas/CarteiraCobrancasClient"), { ssr: false, loading: ACarregar });
const Turmas = dynamic(() => import("@/app/escola/[id]/(portal)/financeiro/turmas-alunos/page"), { ssr: false, loading: ACarregar });
const Conciliacao = dynamic(() => import("@/app/escola/[id]/(portal)/financeiro/conciliacao/page"), { ssr: false, loading: ACarregar });
const Taxas = dynamic(() => import("@/app/escola/[id]/(portal)/financeiro/tabelas-mensalidade/MensalidadesPrecosWorkspace"), { ssr: false, loading: ACarregar });
const Inicio = dynamic(() => import("@/components/financeiro/InicioCobrancas").then((m) => m.InicioCobrancas), { ssr: false, loading: ACarregar });
const PropinasMes = dynamic(() => import("@/components/financeiro/PropinasPorMes").then((m) => m.PropinasPorMes), { ssr: false, loading: ACarregar });
const PropinasCorrigir = dynamic(() => import("@/app/escola/[id]/(portal)/financeiro/relatorios/reconciliacao-mensalidades/page"), { ssr: false, loading: ACarregar });

const TITULOS: Record<EcraFinanceiro, string> = {
  recebimentos: "Validar comprovativos",
  historico: "Pagamentos",
  "recebido-no-mes": "Recebido no mês",
  saidas: "Saídas",
  salarios: "Funcionários e salários",
  "fecho-diario": "Fecho diário",
  cobrancas: "Cobranças",
  "turmas-alunos": "Turmas e alunos",
  conciliacao: "Conciliação bancária",
  "tabelas-mensalidade": "Taxas e propinas",
  "inicio-cobrancas": "Início das cobranças",
  relatorios: "Relatórios",
  "relatorios/mensal-escolar": "Propinas por mês",
  "relatorios/reconciliacao-mensalidades": "Propinas a corrigir",
};

/** O título já está na moldura; a página não o repete nem soma a sua goteira. */
const CORPO = "[&_.klasse-dashboard-breadcrumbs]:hidden [&_h1]:hidden [&_.max-w-6xl]:max-w-none [&_.max-w-6xl]:p-0";

type Guarda = () => boolean | "busy" | "draft" | null;
type Contexto = { actual: EcraFinanceiro | null; aluno: string | null; abrir: (ecra: EcraFinanceiro, foco?: string) => void; podeGerirPrecos: boolean; abrirAluno: (id: string) => void; mesDasPropinas: { current: MesEscolhido | null } };
/** Mantém o mês ao voltar de Cobranças para Propinas por mês. */
export type MesEscolhido = { ano: string; mes: string };
const ModaisFinanceiros = createContext<Contexto | null>(null);

/** Null fora do painel: aí os mesmos ecrãs continuam a navegar entre páginas. */
export const useFinanceiroModais = () => useContext(ModaisFinanceiros);

type Props = {
  escolaId: string;
  anoLetivoId: string | null;
  podeGerirPrecos: boolean;
  alunoAberto: string | null;
  extrato: ReactNode;
  children: ReactNode;
};

/** Tudo o que o painel abre fica por cima dele, como na Secretaria e na Direcção. */
export function FinanceiroModais({ escolaId, anoLetivoId, podeGerirPrecos, alunoAberto, extrato, children }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const [pilha, setPilha] = useState<EcraFinanceiro[]>([]);
  const [turmaACobrar, setTurmaACobrar] = useState<string | null>(null);
  const [soGratuitas, setSoGratuitas] = useState(false);
  const [fecho, setFecho] = useState<string | null>(null);
  const [novaSaida, setNovaSaida] = useState(false);
  const [pedido, setPedido] = useState<string | null>(null);
  const [aluno, setAluno] = useState(alunoAberto);
  const [aviso, setAviso] = useState<{ tipo: "busy" | "draft"; seguir: () => void } | null>(null);
  const guarda = useRef<Guarda | null>(null);
  const corpo = useRef<HTMLDivElement>(null);
  const mesDasPropinas = useRef<MesEscolhido | null>(null);
  const actual = pilha[pilha.length - 1] ?? null;

  useEffect(() => setAluno(alunoAberto), [alunoAberto]);

  const sair = useCallback((seguir: () => void) => {
    const estado = guarda.current?.() ?? null;
    // Uma operação aberta por cima do ecrã resolve-se antes de o fechar.
    const ocupado = estado === true || estado === "busy" || Boolean(corpo.current?.querySelector(".fixed.inset-0"));
    if (ocupado || estado === "draft") { setAviso({ tipo: ocupado ? "busy" : "draft", seguir }); return; }
    setAviso(null);
    seguir();
  }, []);

  const abrir = useCallback((ecra: EcraFinanceiro, foco?: string) => sair(() => {
    if (ecra === "cobrancas") setTurmaACobrar(foco ?? null);
    if (ecra === "recebimentos") setPedido(foco ?? null);
    if (ecra === "saidas") setNovaSaida(foco === "nova");
    if (ecra === "fecho-diario") setFecho(foco ?? null);
    if (ecra === "tabelas-mensalidade") setSoGratuitas(foco === "gratuidade");
    setPilha((antes) => antes[antes.length - 1] === ecra ? antes : [...antes, ecra]);
  }), [sair]);
  const voltar = () => sair(() => setPilha((antes) => antes.slice(0, -1)));
  const fechar = useCallback(() => sair(() => { setPilha([]); router.refresh(); }), [router, sair]);

  const irParaAluno = useCallback((id: string | null) => {
    setAluno(id);
    const query = new URLSearchParams(search?.toString());
    if (id) query.set("aluno", id); else query.delete("aluno");
    const destino = `${pathname}${query.size ? `?${query}` : ""}`;
    if (id) router.push(destino, { scroll: false }); else router.replace(destino, { scroll: false });
  }, [pathname, router, search]);

  const contexto = useMemo<Contexto>(() => ({ actual, aluno, abrir, abrirAluno: irParaAluno, podeGerirPrecos, mesDasPropinas }), [actual, aluno, abrir, irParaAluno, podeGerirPrecos]);

  const interceptar = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest?.("a");
    const href = link?.getAttribute("href");
    if (!link || !href || link.target === "_blank" || link.hasAttribute("download")) return;
    const destino = ecraDoLink(href);
    if (!destino) return;
    if (destino.tipo === "painel" && !actual && !aluno) return;
    event.preventDefault();
    if (destino.tipo === "ecra") abrir(destino.ecra, destino.foco);
    else if (destino.tipo === "aluno") irParaAluno(destino.id);
    else if (aluno) irParaAluno(null);
    else fechar();
  };

  return (
    <ModaisFinanceiros.Provider value={contexto}>
      <div role="presentation" className="contents" onClickCapture={interceptar}>
        {children}

        <ModalShell
          open={actual !== null}
          size="wide"
          title={actual ? TITULOS[actual] : "Financeiro"}
          onClose={fechar}
          footer={aviso ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p>{aviso.tipo === "busy" ? "Conclua ou cancele a operação aberta antes de sair." : "Há alterações por guardar."}</p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setAviso(null)}>Continuar</Button>
                {aviso.tipo === "draft" && <Button type="button" variant="destructive" onClick={() => { const { seguir } = aviso; setAviso(null); seguir(); }}>Sair sem guardar</Button>}
              </div>
            </div>
          ) : undefined}
        >
          <div ref={corpo} className={CORPO}>
            {pilha.length > 1 && (
              <button type="button" onClick={voltar} className="mb-4 inline-flex min-h-10 items-center gap-2 rounded-xl text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ArrowLeft aria-hidden="true" className="h-4 w-4" /> {TITULOS[pilha[pilha.length - 2]!]}
              </button>
            )}
            {actual === "recebimentos" && <Fila key={pedido} escolaId={escolaId} initialEntity={pedido ? "matricula" : undefined} initialCandidaturaId={pedido && pedido !== "matriculas" ? pedido : undefined} closeGuardRef={guarda as { current: (() => boolean) | null }} />}
            {actual === "historico" && <Historico escolaId={escolaId} initialDays="1" />}
            {actual === "recebido-no-mes" && <Historico escolaId={escolaId} soMes />}
            {actual === "saidas" && <Saidas escolaId={escolaId} registarJa={novaSaida} closeGuardRef={guarda as { current: (() => "busy" | "draft" | null) | null }} />}
            {actual === "salarios" && <Salarios escolaId={escolaId} closeGuardRef={guarda as { current: (() => "busy" | "draft" | null) | null }} />}
            {actual === "fecho-diario" && <Expediente key={fecho} escolaId={escolaId} portal="financeiro" initialDate={fecho && fecho !== "pendencias" ? fecho : undefined} initialHistory={fecho === "pendencias"} embedded closeGuardRef={guarda as { current: (() => "busy" | "draft" | null) | null }} />}
            {actual === "cobrancas" && <Cobrancas key={turmaACobrar} turmaInicial={turmaACobrar} />}
            {actual === "turmas-alunos" && <Turmas />}
            {actual === "conciliacao" && <Conciliacao />}
            {actual === "tabelas-mensalidade" && <Taxas escolaId={escolaId} initialSessionId={anoLetivoId} canManageCatalog={podeGerirPrecos} soGratuitas={soGratuitas} closeGuardRef={guarda as { current: (() => "busy" | "draft" | null) | null }} />}
            {actual === "inicio-cobrancas" && <Inicio escolaId={escolaId} closeGuardRef={guarda as { current: (() => "busy" | "draft" | null) | null }} />}
            {actual === "relatorios" && (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {RELATORIOS_FINANCEIROS.map(({ path, label, detalhe, icon: Icon }) => (
                  <AcaoRapidaCard key={path} dashboardCompact icon={<Icon />} label={label} sublabel={detalhe} onClick={() => abrir(path === "extratos-alunos" ? "turmas-alunos" : `relatorios/${path}`)} />
                ))}
              </div>
            )}
            {actual === "relatorios/mensal-escolar" && <PropinasMes escolaId={escolaId} />}
            {actual === "relatorios/reconciliacao-mensalidades" && <PropinasCorrigir />}
          </div>
        </ModalShell>

        <ModalShell open={aluno !== null} size="wide" title="Extracto do aluno" onClose={() => irParaAluno(null)}>
          {aluno !== null && aluno === alunoAberto ? extrato : <ACarregar />}
        </ModalShell>
      </div>
    </ModaisFinanceiros.Provider>
  );
}
