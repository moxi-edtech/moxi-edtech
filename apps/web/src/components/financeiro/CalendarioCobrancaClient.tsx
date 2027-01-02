"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Pencil, Search } from "lucide-react";
import { InicioCobrancas } from "@/components/financeiro/InicioCobrancas";
import { CAMPO } from "@/components/financeiro/formulario";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { agruparCalendario, type TurmaCalendario } from "@/lib/financeiro/calendario-cobranca";
import { mesesEntre, POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

type Calendario = { turmas: TurmaCalendario[]; ano: { data_inicio: string; data_fim: string; ativo: boolean }; inicio: string | null; ultimo: string | null };
type Tipo = "todas" | "exame" | "regulares";
const TIPOS: [Tipo, string][] = [["todas", "Todas"], ["regulares", "Regulares"], ["exame", "De exame"]];
const mesCurto = (mes: string) => new Intl.DateTimeFormat("pt-PT", { month: "short", timeZone: "UTC" }).format(new Date(`${mes}-01T00:00:00Z`)).replace(".", "").replace(/^./, (letra) => letra.toUpperCase());

/** Os meses que cada classe paga no ano lectivo, e a decisão da escola de onde eles vêm. */
export default function CalendarioCobrancaClient({ escolaId, sessionId, diaComum, onAlterado }: { escolaId: string; sessionId: string; diaComum?: number | null; onAlterado?: () => void }) {
  const [dados, setDados] = useState<Calendario | null>(null);
  const [erro, setErro] = useState(false);
  const [leitura, setLeitura] = useState(0);
  const [aberto, setAberto] = useState(false);
  const [procura, setProcura] = useState("");
  const [tipo, setTipo] = useState<Tipo>("todas");
  const guarda = useRef<(() => "busy" | "draft" | null) | null>(null);
  const alterado = useRef(false);

  useEffect(() => {
    const controlo = new AbortController();
    setErro(false);
    void (async () => {
      try {
        const turmas: TurmaCalendario[] = [];
        for (let pagina: number | null = 0; pagina !== null;) {
          const resposta: Response = await fetch(`/api/financeiro/mensalidades/gerar?${new URLSearchParams({ escolaId, sessionId, page: String(pagina) })}`, { cache: "no-store", signal: controlo.signal });
          const lido: any = await resposta.json().catch(() => null);
          if (!resposta.ok || !lido?.ok || (lido.next_page !== null && lido.next_page !== pagina + 1)) throw new Error();
          turmas.push(...lido.items);
          pagina = lido.next_page;
          if (pagina === null && !controlo.signal.aborted) setDados({ turmas, ano: lido.year, inicio: lido.inicio, ultimo: lido.ultimo });
        }
      } catch { if (!controlo.signal.aborted) setErro(true); }
    })();
    return () => controlo.abort();
  }, [escolaId, sessionId, leitura]);

  const linhas = useMemo(() => agruparCalendario(dados?.turmas ?? [], procura, tipo), [dados, procura, tipo]);
  const falha = erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">Não foi possível carregar o calendário.<Button type="button" variant="outline" onClick={() => setLeitura((n) => n + 1)}>Tentar novamente</Button></div>;
  if (!dados) return falha || <div role="status" className="h-64 rounded-xl bg-muted motion-safe:animate-pulse"><span className="sr-only">A carregar calendário…</span></div>;

  const meses = mesesEntre(dados.ano.data_inicio, dados.ano.data_fim);
  const anos = [...new Set(meses.map((mes) => mes.slice(0, 4)))].map((ano) => ({ ano, meses: meses.filter((mes) => mes.startsWith(ano)).length }));
  const temExame = dados.turmas.some((turma) => turma.isClasseExame);
  const temRegular = dados.turmas.some((turma) => !turma.isClasseExame);
  const porComecar = dados.inicio === POR_COMECAR;
  const fim = meses[meses.length - 1]!;
  const penultimo = meses[meses.length - 2] ?? fim;
  const resumo: [string, string][] = [
    ["Começa a cobrar em", porComecar ? "Ainda não começou" : nomeDoMes(dados.inicio ?? meses[0]!)],
    ["Vence no", diaComum ? `Dia ${diaComum}` : "Dia de cada classe"],
    ...(temRegular ? [["Classes regulares até", nomeDoMes(penultimo)] as [string, string]] : []),
    ...(temExame ? [["Classes de exame até", nomeDoMes(dados.ultimo ?? fim)] as [string, string]] : []),
  ];
  function fechar() {
    if (guarda.current?.() === "busy") return;
    setAberto(false);
    if (alterado.current) { alterado.current = false; setLeitura((n) => n + 1); onAlterado?.(); }
  }

  return <section aria-label="Calendário de cobrança" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
      <dl className="flex flex-wrap gap-x-10 gap-y-3">
        {resumo.map(([nome, valor]) => <div key={nome}><dt className="text-xs text-muted-foreground">{nome}</dt><dd className="mt-0.5 font-semibold text-foreground">{valor}</dd></div>)}
      </dl>
      {dados.ano.ativo && <Button type="button" tone="gold" aria-haspopup="dialog" onClick={() => setAberto(true)}><Pencil aria-hidden="true" className="size-4" /> Alterar</Button>}
    </div>
    {falha}
    {!dados.turmas.length ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">Nenhuma turma activa neste ano.</p> : <>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-60 flex-1"><span className="sr-only">Pesquisar classe ou turma</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={procura} onChange={(event) => setProcura(event.target.value)} placeholder="Pesquisar classe ou turma" className={`${CAMPO} pl-9`} />
        </label>
        {temExame && temRegular && <div role="group" aria-label="Tipo de classe" className="flex rounded-xl border border-border bg-card p-1">
          {TIPOS.map(([valor, nome]) => <button key={valor} type="button" aria-pressed={tipo === valor} onClick={() => setTipo(valor)} className={`min-h-9 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tipo === valor ? "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground hover:text-foreground"}`}>{nome}</button>)}
        </div>}
      </div>
      {!linhas.length ? <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">Nenhuma turma encontrada.</p> : <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Meses de propina de cada classe</caption>
          <thead className="text-xs text-muted-foreground">
            <tr><th rowSpan={2} scope="col" className="sticky left-0 z-10 bg-card px-4 py-2 text-left align-bottom font-medium">Classe</th>
              {anos.map(({ ano, meses: quantos }) => <th key={ano} colSpan={quantos} scope="colgroup" className="border-l border-border px-2 pt-2 text-left font-semibold text-foreground">{ano}</th>)}
              <th rowSpan={2} scope="col" className="border-l border-border px-4 py-2 text-right align-bottom font-medium">Propinas</th></tr>
            <tr>{meses.map((mes, indice) => <th key={mes} scope="col" className={`w-12 min-w-11 px-1 pb-2 text-center font-medium ${indice === 0 || mes.endsWith("-01") ? "border-l border-border" : ""}`}>{mesCurto(mes)}</th>)}</tr>
          </thead>
          <tbody>
            {linhas.map((linha) => <tr key={linha.chave} className="border-t border-border">
              <th scope="row" className="sticky left-0 z-10 min-w-56 max-w-80 bg-card px-4 py-3 text-left font-normal">
                <span className="flex flex-wrap items-center gap-2"><span className="font-semibold text-foreground">{linha.classe}</span>{linha.exame && <span className="rounded-full bg-klasse-gold/15 px-2 py-0.5 text-xs font-medium text-foreground">Exame</span>}</span>
                {linha.curso && <span className="block text-xs text-muted-foreground">{linha.curso}</span>}
                <span className="mt-0.5 block text-xs text-muted-foreground">{linha.turmas.map((turma) => turma.nome).join(" · ")}</span>
              </th>
              {meses.map((mes, indice) => { const cobra = linha.meses.includes(mes); return <td key={mes} className={`px-1 py-3 text-center ${indice === 0 || mes.endsWith("-01") ? "border-l border-border" : ""}`}>
                {cobra ? <span className="mx-auto flex size-7 items-center justify-center rounded-lg bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300"><Check aria-hidden="true" className="size-4" /><span className="sr-only">Cobra</span></span>
                  : <span className="text-muted-foreground"><span aria-hidden="true">–</span><span className="sr-only">Não cobra</span></span>}
              </td>; })}
              <td className="border-l border-border px-4 py-3 text-right font-semibold tabular-nums text-foreground">{linha.meses.length}</td>
            </tr>)}
          </tbody>
        </table>
      </div>}
    </>}
    <ModalShell open={aberto} title="Início das cobranças" onClose={fechar}><InicioCobrancas escolaId={escolaId} closeGuardRef={guarda} onGuardado={() => { alterado.current = true; }} /></ModalShell>
  </section>;
}
