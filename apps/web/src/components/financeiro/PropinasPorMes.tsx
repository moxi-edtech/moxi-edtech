"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { AlertTriangle, CalendarRange, ChevronRight, Download, HandCoins, Printer } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { useFinanceiroModais, type MesEscolhido } from "@/components/financeiro/FinanceiroModais";
import { OperationalMetricCard } from "@/components/shared/OperationalMetricCard";
import { Button } from "@/components/ui/Button";
import { imprimirTabela } from "@/lib/financeiro/imprimir-tabela";
import { COLUNAS_PROPINAS_MES, linhasPropinasMes, nomeDoMes, somarTurmas, type TotalDoMes, type TurmaDoMes } from "@/lib/financeiro/propinas-mes";
import { formatKwanza } from "@/lib/formatters";
import { buildFinancialWorkspaceHref } from "@/lib/navigation";

type Resposta = {
  ok: boolean;
  error?: string;
  escola: string | null;
  ano: { id: string; ano: number };
  meses: string[];
  mes: string | null;
  turmas: TurmaDoMes[];
  total: TotalDoMes;
};

const SELECT = "h-10 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground outline-none focus:ring-2 focus:ring-klasse-gold";

/** Um mês de propinas: quanto era, quanto entrou e que turmas é preciso cobrar. */
export function PropinasPorMes({ escolaId }: { escolaId?: string }) {
  const escolaParam = useParams<{ id: string }>()?.id ?? escolaId ?? "";
  const pathname = usePathname();
  const anoLetivoId = useSearchParams()?.get("ano_letivo_id") ?? "";
  const modais = useFinanceiroModais();
  const { error: avisarErro } = useToast();
  const contexto = `${escolaParam}:${anoLetivoId}`;
  const [escolhido, setEscolhido] = useState<MesEscolhido | null>(modais?.mesDasPropinas.current ?? null);
  const mes = escolhido?.ano === contexto ? escolhido.mes : null;
  const escolher = (novo: string) => {
    const valor = { ano: contexto, mes: novo };
    if (modais) modais.mesDasPropinas.current = valor;
    setEscolhido(valor);
  };
  const [classe, setClasse] = useState("");
  const [situacao, setSituacao] = useState<"" | "atraso" | "em-dia">("");
  const [dados, setDados] = useState<Resposta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aCarregar, setACarregar] = useState(true);

  const carregar = useCallback(async (signal?: AbortSignal) => {
    setACarregar(true);
    setErro(null);
    const query = new URLSearchParams({ escola_id: escolaId ?? escolaParam });
    if (anoLetivoId) query.set("ano_letivo_id", anoLetivoId);
    if (mes) query.set("mes", mes);
    try {
      const resposta = await fetch(`/api/financeiro/relatorios/propinas-mes?${query}`, { cache: "no-store", signal });
      const corpo = (await resposta.json()) as Resposta;
      if (!resposta.ok || !corpo.ok) throw new Error(corpo.error || "Não foi possível carregar as propinas.");
      if (signal?.aborted) return;
      setDados(corpo);
    } catch (falha) {
      if (signal?.aborted) return;
      setDados(null);
      setErro(falha instanceof Error ? falha.message : "Não foi possível carregar as propinas.");
    } finally {
      if (!signal?.aborted) setACarregar(false);
    }
  }, [anoLetivoId, escolaId, escolaParam, mes]);

  useEffect(() => {
    const controlador = new AbortController();
    void carregar(controlador.signal);
    return () => controlador.abort();
  }, [carregar]);

  if (erro) return (
    <div role="alert" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-foreground">
      <p>{erro}</p>
      <Button type="button" variant="outline" className="mt-3" onClick={() => void carregar()}>Tentar novamente</Button>
    </div>
  );
  if (!dados) return (
    <div role="status" className="space-y-4 motion-safe:animate-pulse">
      <div className="h-10 w-56 rounded-xl bg-muted" />
      <div className="h-28 rounded-xl bg-muted" />
      <div className="h-64 rounded-xl bg-muted" />
      <span className="sr-only">A carregar…</span>
    </div>
  );
  if (!dados.mes) return <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Este ano lectivo ainda não tem propinas.</p>;

  const { ano } = dados;
  const classes = [...new Set(dados.turmas.flatMap((turma) => turma.classe ?? []))].sort((a, b) => a.localeCompare(b, "pt", { numeric: true }));
  // Uma classe sem propinas no mês escolhido deixa de filtrar.
  const classeVista = classes.includes(classe) ? classe : "";
  const turmas = dados.turmas.filter((turma) => (!classeVista || turma.classe === classeVista)
    && (!situacao || (situacao === "atraso") === (turma.emAtraso > 0)));
  const total = somarTurmas(turmas);
  const filtro = [classeVista, situacao === "atraso" ? "Com atraso" : situacao === "em-dia" ? "Sem atraso" : ""].filter(Boolean);
  const mesVisto = dados.mes;
  const meses = dados.meses.includes(mesVisto) ? dados.meses : [...dados.meses, mesVisto].sort();
  const titulo = `Propinas de ${nomeDoMes(mesVisto)}`;
  const semLinhas = aCarregar || turmas.length === 0;

  const imprimir = () => {
    try {
      imprimirTabela({
        titulo,
        subtitulo: [dados.escola, `Ano lectivo ${ano.ano}/${ano.ano + 1}`, ...filtro].filter(Boolean).join(" · "),
        colunas: COLUNAS_PROPINAS_MES,
        linhas: linhasPropinasMes(turmas, total).map((linha) => linha.map((valor, i) => i >= 4 ? formatKwanza(Number(valor)) : String(valor))),
        numericas: 5,
      });
    } catch { avisarErro("Não foi possível imprimir."); }
  };
  const exportar = async () => {
    try {
      const { utils, writeFile } = await import("xlsx");
      const folha = utils.aoa_to_sheet([[...COLUNAS_PROPINAS_MES], ...linhasPropinasMes(turmas, total)]);
      folha["!cols"] = [{ wch: 24 }, { wch: 16 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 16 }];
      const livro = utils.book_new();
      utils.book_append_sheet(livro, folha, mesVisto);
      writeFile(livro, `propinas-${mesVisto}.xlsx`);
    } catch { avisarErro("Não foi possível criar o Excel."); }
  };

  return (
    <div className="space-y-6" aria-busy={aCarregar}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <select aria-label="Mês" value={mes ?? mesVisto} onChange={(event) => escolher(event.target.value)} className={SELECT}>
            {meses.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
          </select>
          <select aria-label="Classe" value={classeVista} onChange={(event) => setClasse(event.target.value)} className={SELECT}>
            <option value="">Todas as classes</option>
            {classes.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <select aria-label="Situação" value={situacao} onChange={(event) => setSituacao(event.target.value as typeof situacao)} className={SELECT}>
            <option value="">Todas as turmas</option>
            <option value="atraso">Com atraso</option>
            <option value="em-dia">Sem atraso</option>
          </select>
          {filtro.length > 0 && <Button type="button" variant="ghost" size="lg" onClick={() => { setClasse(""); setSituacao(""); }}>Limpar filtros</Button>}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="lg" disabled={semLinhas} onClick={imprimir}><Printer /> Imprimir</Button>
          <Button type="button" variant="outline" size="lg" disabled={semLinhas} onClick={() => void exportar()}><Download /> Excel</Button>
        </div>
      </div>

      <div className={`space-y-6 ${aCarregar ? "opacity-50" : ""}`}>
        <div className="grid gap-4 md:grid-cols-3">
          <OperationalMetricCard label="Previsto" value={formatKwanza(total.previsto)} icon={CalendarRange} />
          <OperationalMetricCard label="Pago" value={formatKwanza(total.pago)} icon={HandCoins} />
          <OperationalMetricCard label="Em atraso" value={formatKwanza(total.emAtraso)} icon={AlertTriangle} critical={total.emAtraso > 0} />
        </div>

        {turmas.length === 0 ? (
          <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Nenhuma turma encontrada.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
            <table className="w-full text-sm">
              <caption className="sr-only">{titulo}, por turma</caption>
              <thead>
                <tr className="border-b-2 border-klasse-gold bg-klasse-green/5 text-left text-xs text-klasse-green dark:text-klasse-green-300">
                  <th scope="col" className="px-4 py-3 font-medium">Turma</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Alunos em atraso</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Previsto</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Pago</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Em atraso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {turmas.map((turma) => (
                  <tr key={turma.id ?? "sem-turma"} className="hover:bg-muted/50">
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      <TurmaACobrar turma={turma} onAbrir={modais ? (id) => modais.abrir("cobrancas", id) : undefined}
                        href={`${buildFinancialWorkspaceHref(escolaParam, "cobrancas", pathname, ano.id)}&turma_id=${turma.id}`} />
                      {turma.classe && <span className="block text-xs text-muted-foreground">{turma.classe}</span>}
                    </th>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{turma.alunosEmAtraso} de {turma.alunos}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-foreground">{formatKwanza(turma.previsto)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${turma.pago > 0 ? "text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground"}`}>{formatKwanza(turma.pago)}</td>
                    <td className={`px-4 py-3 text-right font-semibold tabular-nums ${turma.emAtraso > 0 ? "text-destructive" : "text-muted-foreground"}`}>{formatKwanza(turma.emAtraso)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/** Só as turmas com atraso levam a Cobranças; nas outras não há o que cobrar. */
function TurmaACobrar({ turma, href, onAbrir }: { turma: TurmaDoMes; href: string; onAbrir?: (id: string) => void }) {
  const { id } = turma;
  if (!id || turma.emAtraso <= 0) return <span className="font-medium text-foreground">{turma.nome}</span>;
  const classe = "inline-flex items-center gap-1 font-semibold text-klasse-green underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold dark:text-klasse-green-300";
  const conteudo = <>{turma.nome}<ChevronRight aria-hidden="true" className="h-4 w-4 text-klasse-gold" /></>;
  const nome = `Cobrar a turma ${turma.nome}`;
  return onAbrir
    ? <button type="button" aria-label={nome} className={classe} onClick={() => onAbrir(id)}>{conteudo}</button>
    : <Link aria-label={nome} className={classe} href={href}>{conteudo}</Link>;
}
