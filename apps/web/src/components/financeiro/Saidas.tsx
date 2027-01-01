"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type MutableRefObject } from "react";
import { Paperclip, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { nomeDoMes, ultimosMeses } from "@/lib/financeiro/propinas-mes";
import { prepareProofFile } from "@/lib/financeiro/proof-client";
import { METODOS_SAIDA, saldoDoMes, type SaidasDoMes } from "@/lib/financeiro/saidas";
import { SCHOOL_TIME_ZONE } from "@/lib/formatters";

type Guarda = MutableRefObject<(() => "busy" | "draft" | null) | null>;
type Props = { escolaId: string; registarJa?: boolean; closeGuardRef?: Guarda };

const CAMPO = "h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-klasse-gold disabled:opacity-60";
const hoje = () => new Intl.DateTimeFormat("sv-SE", { timeZone: SCHOOL_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const kz = (valor: number) => `${new Intl.NumberFormat("pt-AO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valor)} Kz`;
const dataCurta = (dia: string) => dia.split("-").reverse().join("/");
const erroDe = (erro: unknown, alternativa: string) => erro instanceof Error && erro.message ? erro.message : alternativa;

async function lerResposta(resposta: Response, alternativa: string) {
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok || !corpo?.ok) throw new Error(corpo?.error ?? alternativa);
  return corpo;
}

/** Registar e consultar o dinheiro que sai. O que sai do caixa desconta-se sozinho no fecho diário. */
export function Saidas({ escolaId, registarJa = false, closeGuardRef }: Props) {
  const [meses] = useState(ultimosMeses);
  const [mes, setMes] = useState(meses[0]!);
  const [dados, setDados] = useState<SaidasDoMes | null>(null);
  const [aCarregar, setACarregar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [aRegistar, setARegistar] = useState(registarJa);
  const [aAnular, setAAnular] = useState<string | null>(null);
  const leitura = useRef(0);
  const ultimaPagina = useRef(0);

  const carregar = useCallback(async (pagina = 0) => {
    const numero = ++leitura.current;
    setACarregar(true);
    setErro(null);
    try {
      const query = new URLSearchParams({ escolaId, mes, pagina: String(pagina) });
      const novo = await lerResposta(await fetch(`/api/financeiro/saidas?${query}`, { cache: "no-store" }), "Não foi possível carregar as saídas.") as SaidasDoMes;
      if (numero !== leitura.current) return;
      ultimaPagina.current = pagina;
      setDados((antes) => pagina && antes ? { ...novo, saidas: [...antes.saidas, ...novo.saidas.filter((saida) => !antes.saidas.some((outra) => outra.id === saida.id))] } : novo);
    } catch (falha) {
      if (numero === leitura.current) setErro(erroDe(falha, "Não foi possível carregar as saídas."));
    } finally {
      if (numero === leitura.current) setACarregar(false);
    }
  }, [escolaId, mes]);

  useEffect(() => {
    void carregar();
    return () => { leitura.current++; };
  }, [carregar]);

  if (aRegistar) return (
    <NovaSaida escolaId={escolaId} primeiroDia={`${meses[meses.length - 1]}-01`} closeGuardRef={closeGuardRef} onCancelar={() => setARegistar(false)}
      onRegistada={(dia) => {
        setARegistar(false);
        setAviso("Saída registada.");
        if (dia.slice(0, 7) === mes) void carregar(); else { setDados(null); setMes(dia.slice(0, 7)); }
      }} />
  );

  const saldo = dados ? saldoDoMes(dados.entrou, dados.saiu) : null;
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select aria-label="Mês" value={mes} onChange={(event) => { setDados(null); setAviso(null); setAAnular(null); setMes(event.target.value); }} className={`${CAMPO} sm:w-56`}>
          {meses.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
        </select>
        {dados?.podeRegistar && <Button type="button" tone="gold" onClick={() => { setAviso(null); setARegistar(true); }}><Plus /> Registar saída</Button>}
      </div>

      {aviso && <p role="status" className="rounded-xl bg-klasse-green/10 px-4 py-3 text-sm font-medium text-klasse-green dark:text-klasse-green-300">{aviso}</p>}
      {erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">{erro}<Button type="button" variant="outline" onClick={() => void carregar()}>Tentar novamente</Button></div>}
      {!dados && !erro && <div role="status" className="h-64 rounded-xl bg-muted motion-safe:animate-pulse"><span className="sr-only">A carregar…</span></div>}

      {dados && (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Total rotulo="Entrou" valor={dados.entrou} />
            <Total rotulo="Saiu" valor={dados.saiu} />
            <Total rotulo="Saldo do mês" valor={saldo} negativo={saldo !== null && saldo < 0} />
          </dl>
          {dados.saidas.length === 0
            ? <p className="rounded-xl border border-border px-5 py-10 text-center text-sm text-muted-foreground">Sem saídas neste mês.</p>
            : (
              <ul aria-label="Saídas do mês" aria-busy={aCarregar} className="divide-y divide-border rounded-xl border border-border bg-card">
                {dados.saidas.map((saida) => (
                  <li key={saida.id} className="px-5 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-48">
                        <p className={`break-words text-sm font-medium ${saida.anulada ? "text-muted-foreground line-through" : "text-foreground"}`}>{saida.motivo}</p>
                        <p className="text-xs text-muted-foreground">
                          {[dataCurta(saida.dia), METODOS_SAIDA.find((item) => item.id === saida.metodo)?.label, saida.por].filter(Boolean).join(" · ")}
                        </p>
                        {saida.anulada && <p className="text-xs text-muted-foreground">Anulada: {saida.anulada}</p>}
                      </div>
                      <span className={`text-sm font-semibold tabular-nums ${saida.anulada ? "text-muted-foreground line-through" : "text-foreground"}`}>{kz(saida.valor)}</span>
                      <div className="flex gap-2 empty:hidden">
                        {saida.temRecibo && <Button asChild variant="outline" size="sm"><a href={`/api/financeiro/saidas/${saida.id}/comprovativo?escolaId=${encodeURIComponent(escolaId)}`} target="_blank" rel="noreferrer" aria-label={`Recibo de ${saida.motivo}`}>Recibo</a></Button>}
                        {dados.podeRegistar && !saida.anulada && aAnular !== saida.id && <Button type="button" variant="ghost" size="sm" aria-label={`Anular ${saida.motivo}`} onClick={() => { setAviso(null); setAAnular(saida.id); }}>Anular</Button>}
                      </div>
                    </div>
                    {aAnular === saida.id && <Anular escolaId={escolaId} saidaId={saida.id} onCancelar={() => setAAnular(null)} onAnulada={() => { setAAnular(null); setAviso("Saída anulada."); void carregar(); }} />}
                  </li>
                ))}
              </ul>
            )}
          {dados.haMais && <Button type="button" variant="outline" disabled={aCarregar} onClick={() => void carregar(ultimaPagina.current + 1)}>Ver mais</Button>}
        </>
      )}
    </section>
  );
}

function Total({ rotulo, valor, negativo = false }: { rotulo: string; valor: number | null; negativo?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <dt className="text-sm text-muted-foreground">{rotulo}</dt>
      <dd className={`mt-1 text-xl font-semibold tabular-nums ${negativo ? "text-destructive" : "text-foreground"}`}>{valor === null ? "Indisponível" : kz(valor)}</dd>
    </div>
  );
}

function NovaSaida({ escolaId, primeiroDia, closeGuardRef, onCancelar, onRegistada }: { escolaId: string; primeiroDia: string; closeGuardRef?: Guarda; onCancelar: () => void; onRegistada: (dia: string) => void }) {
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [metodo, setMetodo] = useState<string>("cash");
  const [dia, setDia] = useState(hoje);
  const [recibo, setRecibo] = useState<File | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Repetir o mesmo envio usa o mesmo número; mudar qualquer campo é outra saída.
  const pedido = useRef<string | null>(null);
  const emCurso = useRef(false);
  const mudou = () => { pedido.current = null; setErro(null); };
  const preenchido = Boolean(valor || motivo || recibo);

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => aGuardar ? "busy" : preenchido ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [aGuardar, closeGuardRef, preenchido]);

  async function guardar(event: FormEvent) {
    event.preventDefault();
    if (emCurso.current) return;
    emCurso.current = true;
    setAGuardar(true);
    setErro(null);
    try {
      const form = new FormData();
      pedido.current ??= crypto.randomUUID();
      for (const [campo, conteudo] of Object.entries({ escolaId, pedido: pedido.current, dia, valor, motivo: motivo.trim(), metodo })) form.set(campo, conteudo);
      if (recibo) form.set("recibo", await prepareProofFile(recibo));
      await lerResposta(await fetch("/api/financeiro/saidas", { method: "POST", body: form }), "Não foi possível registar a saída. Tente novamente.");
      onRegistada(dia);
    } catch (falha) {
      setErro(erroDe(falha, "Não foi possível registar a saída. Tente novamente."));
    } finally {
      emCurso.current = false;
      setAGuardar(false);
    }
  }

  return (
    <form onSubmit={guardar} aria-label="Registar saída" aria-busy={aGuardar} className="mx-auto max-w-xl space-y-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="space-y-1.5 text-sm font-medium text-foreground">Valor (Kz)
          <input autoFocus required type="number" inputMode="decimal" min="0.01" max="9999999999.99" step="0.01" placeholder="0,00" value={valor} disabled={aGuardar} onChange={(event) => { setValor(event.target.value); mudou(); }} className={CAMPO} />
        </label>
        <label className="space-y-1.5 text-sm font-medium text-foreground">Data
          <input required type="date" min={primeiroDia} max={hoje()} value={dia} disabled={aGuardar} onChange={(event) => { setDia(event.target.value); mudou(); }} className={CAMPO} />
        </label>
      </div>
      <label className="block space-y-1.5 text-sm font-medium text-foreground">Motivo
        <input required minLength={3} maxLength={160} placeholder="Ex.: papel para a secretaria" value={motivo} disabled={aGuardar} onChange={(event) => { setMotivo(event.target.value); mudou(); }} className={CAMPO} />
      </label>
      <label className="block space-y-1.5 text-sm font-medium text-foreground">Pago com
        <select value={metodo} disabled={aGuardar} onChange={(event) => { setMetodo(event.target.value); mudou(); }} className={CAMPO}>
          {METODOS_SAIDA.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-3 text-sm text-foreground focus-within:ring-2 focus-within:ring-klasse-gold hover:bg-muted">
        <Paperclip aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span className="min-w-0 truncate">{recibo ? recibo.name : "Juntar recibo (opcional)"}</span>
        <input type="file" aria-label="Recibo" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={aGuardar} onChange={(event) => { setRecibo(event.target.files?.[0] ?? null); mudou(); }} className="sr-only" />
      </label>
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={aGuardar} onClick={onCancelar}>Cancelar</Button>
        <Button type="submit" tone="gold" disabled={aGuardar}>{aGuardar ? "A registar…" : "Registar saída"}</Button>
      </div>
    </form>
  );
}

function Anular({ escolaId, saidaId, onCancelar, onAnulada }: { escolaId: string; saidaId: string; onCancelar: () => void; onAnulada: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function anular(event: FormEvent) {
    event.preventDefault();
    setAGuardar(true);
    setErro(null);
    try {
      await lerResposta(await fetch(`/api/financeiro/saidas/${saidaId}/anular`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ escolaId, motivo }) }), "Não foi possível anular. Tente novamente.");
      onAnulada();
    } catch (falha) {
      setErro(erroDe(falha, "Não foi possível anular. Tente novamente."));
      setAGuardar(false);
    }
  }

  return (
    <form onSubmit={anular} className="mt-3 flex flex-wrap items-center gap-2">
      <input autoFocus required minLength={3} maxLength={160} aria-label="Motivo da anulação" placeholder="Porque anula esta saída?" value={motivo} disabled={aGuardar} onChange={(event) => setMotivo(event.target.value)} className={`${CAMPO} min-w-48 flex-1`} />
      <Button type="button" variant="ghost" disabled={aGuardar} onClick={onCancelar}>Cancelar</Button>
      <Button type="submit" variant="destructive" disabled={aGuardar}>{aGuardar ? "A anular…" : "Anular saída"}</Button>
      {erro && <p role="alert" className="basis-full text-sm text-destructive">{erro}</p>}
    </form>
  );
}
