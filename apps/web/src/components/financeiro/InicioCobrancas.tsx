"use client";

import { useEffect, useState, type MutableRefObject } from "react";
import { CAMPO, erroDe, kz, lerResposta } from "@/components/financeiro/formulario";
import { Button } from "@/components/ui/Button";
import { POR_COMECAR, type InicioCobranca } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

type Props = { escolaId: string; closeGuardRef?: MutableRefObject<(() => "busy" | "draft" | null) | null>; onGuardado?: (mes: string) => void };

const quantas = (n: number, uma: string, varias: string) => `${n.toLocaleString("pt-AO")} ${n === 1 ? uma : varias}`;

/** A escola diz em que mês começa a cobrar; antes de guardar vê o que muda. */
export function InicioCobrancas({ escolaId, closeGuardRef, onGuardado }: Props) {
  const [dados, setDados] = useState<InicioCobranca | null>(null);
  const [mes, setMes] = useState("");
  const [conta, setConta] = useState<InicioCobranca["conta"]>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const mudou = Boolean(mes) && mes !== dados?.inicio;

  useEffect(() => {
    let vivo = true;
    const query = new URLSearchParams({ escolaId });
    if (mes) query.set("mes", mes);
    setErro(null);
    setConta(null);
    fetch(`/api/financeiro/inicio-cobranca?${query}`, { cache: "no-store" })
      .then((resposta) => lerResposta(resposta, "Não foi possível carregar o início das cobranças."))
      .then((lido: InicioCobranca) => {
        if (!vivo) return;
        setDados(lido);
        setConta(lido.conta);
        if (!mes && lido.inicio) setMes(lido.inicio);
      })
      .catch((falha) => { if (vivo) setErro(erroDe(falha, "Não foi possível carregar o início das cobranças.")); });
    return () => { vivo = false; };
  }, [escolaId, mes, tentativa]);

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => aGuardar ? "busy" : mudou ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [aGuardar, closeGuardRef, mudou]);

  async function guardar() {
    if (aGuardar || !conta) return;
    setAGuardar(true);
    setErro(null);
    try {
      const novo = await lerResposta(await fetch("/api/financeiro/inicio-cobranca", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ escolaId, mes }),
      }), "Não foi possível guardar. Tente novamente.") as InicioCobranca;
      setDados(novo);
      setConta(null);
      setGuardado(true);
      onGuardado?.(mes);
    } catch (falha) {
      setErro(erroDe(falha, "Não foi possível guardar. Tente novamente."));
    } finally {
      setAGuardar(false);
    }
  }

  if (!dados && !erro) return <div role="status" className="h-40 rounded-xl bg-muted motion-safe:animate-pulse"><span className="sr-only">A carregar…</span></div>;

  return (
    <section aria-busy={aGuardar} className="mx-auto max-w-xl space-y-5">
      {dados && (
        <label className="block space-y-1.5 text-sm font-medium text-foreground">Começar a cobrar propinas em
          <select value={mes} disabled={aGuardar} onChange={(event) => { setGuardado(false); setMes(event.target.value); }} className={CAMPO}>
            <option value="" disabled>Escolha o mês</option>
            {(dados.podeEsperar || dados.inicio === POR_COMECAR) && <option value={POR_COMECAR}>Ainda não começou</option>}
            {dados.meses.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
          </select>
        </label>
      )}

      {mudou && conta && conta.mes === mes && (
        <ul aria-label="O que muda" className="divide-y divide-border rounded-xl border border-border bg-card text-sm text-foreground">
          {conta.deixam > 0 && <Linha texto={mes === POR_COMECAR ? quantas(conta.deixam, "propina deixa de se cobrar", "propinas deixam de se cobrar") : quantas(conta.deixam, "propina anterior deixa de se cobrar", "propinas anteriores deixam de se cobrar")} valor={kz(conta.deixamValor)} />}
          {conta.voltam > 0 && <Linha texto={quantas(conta.voltam, "propina volta a cobrar-se", "propinas voltam a cobrar-se")} />}
          {conta.mantidas > 0 && <Linha texto={quantas(conta.mantidas, "já tem pagamento e fica como está", "já têm pagamento e ficam como estão")} />}
          {conta.deixam + conta.voltam + conta.mantidas === 0 && <Linha texto="Nenhuma propina muda." />}
        </ul>
      )}

      {guardado && !mudou && <p role="status" className="rounded-xl bg-klasse-green/10 px-4 py-3 text-sm font-medium text-klasse-green dark:text-klasse-green-300">{mes === POR_COMECAR ? "A escola ainda não cobra propinas. Escolha o mês quando for começar." : `A escola cobra a partir de ${nomeDoMes(mes)}.`}</p>}
      {erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">{erro}{!conta && <Button type="button" variant="outline" onClick={() => setTentativa((n) => n + 1)}>Tentar novamente</Button>}</div>}
      {dados && !guardado && (
        <Button type="button" tone="gold" disabled={!mudou || !conta || aGuardar} onClick={() => void guardar()}>
          {aGuardar ? "A guardar…" : "Guardar"}
        </Button>
      )}
    </section>
  );
}

function Linha({ texto, valor }: { texto: string; valor?: string }) {
  return <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><span>{texto}</span>{valor && <span className="font-semibold tabular-nums">{valor}</span>}</li>;
}
