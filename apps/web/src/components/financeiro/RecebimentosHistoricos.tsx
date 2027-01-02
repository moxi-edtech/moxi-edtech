"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { formatKwanza } from "@/lib/formatters";

type Linha = { id: string; aluno: string; processo: string; turma: string; competencia: string; valor: number };
type Mes = { competencia: string; itens: number; total: number };
type Ano = { id: string; ano: number };
type Resposta = { itens: number; total: number; linhas: Linha[]; meses: Mes[]; anos: Ano[]; pode_importar: boolean };
type Batch = { versao: number; fonte: string; sha256: string; competencia_final: string; linhas: { processo: string; competencia: string; valor: number; linha: number }[] };
type Resultado = { ok: boolean; itens: number; total: number; idempotente?: boolean; erros?: { processo: string; competencia: string; linha: number; erro: string }[] };

const PAGE_SIZE = 50;
const mesLabel = (v: string) => /^20\d{2}-(0[1-9]|1[0-2])-01$/.test(v) ? new Intl.DateTimeFormat("pt-AO", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(v + "T00:00:00Z")) : "—";
const inputClass = "h-10 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring";

export function RecebimentosHistoricos({ escolaId }: { escolaId: string }) {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [busca, setBusca] = useState("");
  const [q, setQ] = useState("");
  const [mes, setMes] = useState("");
  const [offset, setOffset] = useState(0);
  const [revisao, setRevisao] = useState(0);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState("");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [ano, setAno] = useState("");
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [busy, setBusy] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [erroImport, setErroImport] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(busca.trim()); setOffset(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [busca]);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setErro("");
    const params = new URLSearchParams({ escola_id: escolaId, offset: String(offset) });
    if (mes) params.set("mes", mes);
    if (q) params.set("q", q);
    fetch(`/api/financeiro/recebimentos-historicos?${params}`, { signal: abort.signal, cache: "no-store" })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || "Não foi possível carregar o histórico.");
        if (!abort.signal.aborted) {
          setDados(body);
          setAno((old) => body.anos.some((y: Ano) => y.id === old) ? old : body.anos[0]?.id || "");
        }
      })
      .catch((e) => { if (!abort.signal.aborted) setErro(e.message || "Não foi possível carregar o histórico."); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [escolaId, mes, offset, q, revisao]);

  async function escolher(file: File | undefined) {
    setBatch(null);
    setResultado(null);
    setMensagem("");
    setErroImport("");
    if (!file) return;
    if (file.size > 2_000_000) { setErroImport("O ficheiro é demasiado grande."); return; }
    try {
      const v = JSON.parse(await file.text()) as Batch;
      if (!v || v.versao !== 1 || typeof v.fonte !== "string" || typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256) || typeof v.competencia_final !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])-01$/.test(v.competencia_final) || !Array.isArray(v.linhas) || v.linhas.length < 1 || v.linhas.length > 12000) throw new Error("Formato inválido");
      setBatch(v);
    } catch { setErroImport("Escolha um ficheiro de recebimentos históricos válido."); }
  }

  async function importar(confirmar: boolean) {
    if (!batch || !ano || busy || (confirmar && (!resultado?.ok || resultado.idempotente))) return;
    setBusy(true); setErroImport(""); setMensagem("");
    try {
      const r = await fetch("/api/financeiro/recebimentos-historicos", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ escola_id: escolaId, ano_letivo_id: ano, fonte: batch.fonte, sha256: batch.sha256, competencia_final: batch.competencia_final, linhas: batch.linhas, confirmar }),
      });
      const body = await r.json();
      if (!r.ok && !Array.isArray(body.erros)) throw new Error(body.error || "Não foi possível validar o lote.");
      setResultado(body);
      if (confirmar && body.ok) {
        setMensagem(body.idempotente ? "Este lote já foi importado." : "Recebimentos históricos importados.");
        setBatch(null);
        if (fileInput.current) fileInput.current.value = "";
        setRevisao((v) => v + 1);
      }
    } catch (e) { setErroImport(e instanceof Error ? e.message : "Não foi possível importar."); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-border bg-card px-4 py-3">
        <p className="text-sm font-semibold text-foreground">Recebimentos anteriores</p>
        <p className="text-sm text-muted-foreground">Valores recebidos antes do início da cobrança no KLASSE, organizados por competência.</p>
      </div>
      {dados?.pode_importar && <details className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer text-sm font-semibold">Importar recebimentos anteriores</summary>
        <div className="mt-3 space-y-3">
          <label className="block space-y-1 text-sm"><span>Ano lectivo</span><select value={ano} disabled={busy} onChange={(e) => { setAno(e.target.value); setResultado(null); }} className={inputClass}>{dados.anos.map((a) => <option key={a.id} value={a.id}>{a.ano}/{a.ano + 1}</option>)}</select></label>
          <label className="block space-y-1 text-sm"><span>Ficheiro de importação (JSON)</span><input ref={fileInput} type="file" accept=".json,application/json" disabled={busy} onChange={(e) => void escolher(e.target.files?.[0])} className="block w-full text-sm" /></label>
          {batch && <p className="text-sm text-muted-foreground">{batch.fonte} • até {mesLabel(batch.competencia_final)} • {batch.linhas.length} registos</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!batch || !ano || busy} onClick={() => void importar(false)}>Pré-visualizar</Button>
            {resultado?.ok && !resultado.idempotente && batch && <Button type="button" disabled={busy} onClick={() => void importar(true)}>Confirmar importação</Button>}
          </div>
          {resultado && <div className="text-sm" role="status"><p>{resultado.itens} registos • {formatKwanza(resultado.total)}</p>{resultado.idempotente && <p>Lote já importado.</p>}{resultado.erros && resultado.erros.length>0 && <><p className="font-semibold text-destructive">{resultado.erros.length} registos por rever.</p><ul className="max-h-40 overflow-auto">{resultado.erros.slice(0,20).map((x) => <li key={`${x.linha}:${x.competencia}`}>Linha {x.linha} • {x.processo} • {mesLabel(x.competencia)}</li>)}</ul></>}</div>}
          {erroImport && <p role="alert" className="text-sm text-destructive">{erroImport}</p>}
          {mensagem && <p role="status" className="text-sm font-medium text-klasse-green">{mensagem}</p>}
        </div>
      </details>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span>Pesquisar aluno</span><input className={inputClass} type="search" value={busca} placeholder="Nome ou número de processo" onChange={(e) => setBusca(e.target.value)} /></label>
        <label className="space-y-1 text-sm"><span>Competência</span><select className={inputClass} value={mes} onChange={(e) => { setMes(e.target.value); setOffset(0); }}><option value="">Todos os meses</option>{dados?.meses.map((m) => <option key={m.competencia} value={m.competencia}>{mesLabel(m.competencia)}</option>)}</select></label>
      </div>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      {loading && <p role="status" className="text-xs text-muted-foreground">A actualizar…</p>}
      {dados && <><div className="flex items-center justify-between text-sm"><span>{dados.itens} registos</span><strong className="text-klasse-green">{formatKwanza(dados.total)}</strong></div>
        <div className="overflow-auto rounded-xl border border-border"><table className="w-full min-w-[580px] text-sm"><thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className="p-3">Aluno</th><th>Turma</th><th>Competência</th><th className="p-3 text-right">Recebido</th></tr></thead><tbody>{dados.linhas.map((x) => <tr key={x.id} className="border-t border-border"><td className="p-3 font-medium">{x.aluno}<span className="block text-xs text-muted-foreground">{x.processo}</span></td><td>{x.turma}</td><td>{mesLabel(x.competencia)}</td><td className="p-3 text-right font-medium">{formatKwanza(x.valor)}</td></tr>)}</tbody></table>{dados.linhas.length===0 && <p className="p-6 text-center text-sm text-muted-foreground">Ainda não há recebimentos anteriores nesta selecção.</p>}</div>
        <div className="flex justify-between"><Button type="button" variant="outline" disabled={loading || offset===0} onClick={() => setOffset(Math.max(0,offset-PAGE_SIZE))}>Anterior</Button><Button type="button" variant="outline" disabled={loading || offset+PAGE_SIZE>=dados.itens} onClick={() => setOffset(offset+PAGE_SIZE)}>Seguinte</Button></div>
      </>}
    </section>
  );
}
