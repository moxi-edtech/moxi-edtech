"use client";

import { useEffect, useState, type MutableRefObject } from "react";
import { CAMPO, erroDe, kz, lerResposta } from "@/components/financeiro/formulario";
import { Button } from "@/components/ui/Button";
import { POR_COMECAR, type InicioCobranca } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";

type Props = { escolaId: string; closeGuardRef?: MutableRefObject<(() => "busy" | "draft" | null) | null>; onGuardado?: () => void };

const DIAS = Array.from({ length: 28 }, (_, indice) => String(indice + 1));
const quantas = (n: number, uma: string, varias: string) => `${n.toLocaleString("pt-AO")} ${n === 1 ? uma : varias}`;

/** A escola diz em que mês começa a cobrar, em que dia vence e até quando pagam as classes de exame; antes de guardar vê o que muda. */
export function InicioCobrancas({ escolaId, closeGuardRef, onGuardado }: Props) {
  const [dados, setDados] = useState<InicioCobranca | null>(null);
  const [mes, setMes] = useState("");
  const [dia, setDia] = useState("");
  const [ultimo, setUltimo] = useState("");
  const [conta, setConta] = useState<Pick<InicioCobranca, "conta" | "contaDia" | "contaUltimo"> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const diaActual = dados?.dias.length === 1 ? String(dados.dias[0]) : "";
  const mudouMes = Boolean(mes) && mes !== dados?.inicio;
  const mudouDia = Boolean(dia) && dia !== diaActual;
  const mudouUltimo = Boolean(ultimo) && ultimo !== dados?.ultimo;
  const mudou = mudouMes || mudouDia || mudouUltimo;
  const escolha = new URLSearchParams({ ...(mudouMes ? { mes } : {}), ...(mudouDia ? { dia } : {}), ...(mudouUltimo ? { ultimo } : {}) }).toString();

  const inicio = mudouMes ? conta?.conta ?? null : null;
  const vencimento = mudouDia ? conta?.contaDia ?? null : null;
  const exame = mudouUltimo ? conta?.contaUltimo ?? null : null;
  // Só se guarda depois de ver a conta da escolha que está no ecrã.
  const contaCerta = Boolean(conta) && (!mudouMes || inicio?.mes === mes) && (!mudouDia || String(vencimento?.dia) === dia) && (!mudouUltimo || exame?.mes === ultimo);

  useEffect(() => {
    let vivo = true;
    setErro(null);
    setConta(null);
    fetch(`/api/financeiro/inicio-cobranca?escolaId=${encodeURIComponent(escolaId)}&${escolha}`, { cache: "no-store" })
      .then((resposta) => lerResposta(resposta, "Não foi possível carregar o início das cobranças."))
      .then((lido: InicioCobranca) => {
        if (!vivo) return;
        setDados(lido);
        setConta({ conta: lido.conta, contaDia: lido.contaDia, contaUltimo: lido.contaUltimo });
        setMes((escolhido) => escolhido || lido.inicio || "");
        setDia((escolhido) => escolhido || (lido.dias.length === 1 ? String(lido.dias[0]) : ""));
        setUltimo((escolhido) => escolhido || lido.ultimo || "");
      })
      .catch((falha) => { if (vivo) setErro(erroDe(falha, "Não foi possível carregar o início das cobranças.")); });
    return () => { vivo = false; };
  }, [escolaId, escolha, tentativa]);

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => aGuardar ? "busy" : mudou ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [aGuardar, closeGuardRef, mudou]);

  async function guardar() {
    if (aGuardar || !contaCerta) return;
    setAGuardar(true);
    setErro(null);
    try {
      const novo = await lerResposta(await fetch("/api/financeiro/inicio-cobranca", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ escolaId, mes: mudouMes ? mes : null, dia: mudouDia ? Number(dia) : null, ultimo: mudouUltimo ? ultimo : null }),
      }), "Não foi possível guardar. Tente novamente.") as InicioCobranca;
      setDados(novo);
      setConta(null);
      setGuardado(true);
      onGuardado?.();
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
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5 text-sm font-medium text-foreground">Começar a cobrar propinas em
            <select value={mes} disabled={aGuardar} onChange={(event) => { setGuardado(false); setMes(event.target.value); }} className={CAMPO}>
              <option value="" disabled>Escolha o mês</option>
              {(dados.podeEsperar || dados.inicio === POR_COMECAR) && <option value={POR_COMECAR}>Ainda não começou</option>}
              {dados.meses.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm font-medium text-foreground">Vencem no
            <select value={dia} disabled={aGuardar || !dados.podeMudarDia} onChange={(event) => { setGuardado(false); setDia(event.target.value); }} className={CAMPO}>
              {!diaActual && <option value="">{dados.dias.length > 1 ? `Dia de cada classe (${dados.dias.join(", ")})` : "Escolha o dia"}</option>}
              {DIAS.map((item) => <option key={item} value={item}>Dia {item}</option>)}
            </select>
          </label>
          {dados.ultimos.length > 0 && (
            <label className="block space-y-1.5 text-sm font-medium text-foreground">Último mês das classes de exame
              <select value={ultimo} disabled={aGuardar} onChange={(event) => { setGuardado(false); setUltimo(event.target.value); }} className={CAMPO}>
                {ultimo && !dados.ultimos.includes(ultimo) && <option value={ultimo}>{nomeDoMes(ultimo)}</option>}
                {dados.ultimos.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}

      {mudou && contaCerta && (
        <ul aria-label="O que muda" className="divide-y divide-border rounded-xl border border-border bg-card text-sm text-foreground">
          {inicio && inicio.deixam > 0 && <Linha texto={mes === POR_COMECAR ? quantas(inicio.deixam, "propina deixa de se cobrar", "propinas deixam de se cobrar") : quantas(inicio.deixam, "propina anterior deixa de se cobrar", "propinas anteriores deixam de se cobrar")} valor={kz(inicio.deixamValor)} />}
          {inicio && inicio.voltam > 0 && <Linha texto={quantas(inicio.voltam, "propina volta a cobrar-se", "propinas voltam a cobrar-se")} />}
          {inicio && inicio.mantidas > 0 && <Linha texto={quantas(inicio.mantidas, "já tem pagamento e fica como está", "já têm pagamento e ficam como estão")} />}
          {vencimento && vencimento.mudam > 0 && <Linha texto={quantas(vencimento.mudam, `propina por pagar passa para o dia ${dia}`, `propinas por pagar passam para o dia ${dia}`)} />}
          {vencimento && vencimento.mantidas > 0 && <Linha texto={quantas(vencimento.mantidas, "mantém a data que já tinha", "mantêm a data que já tinham")} />}
          {exame && exame.deixam > 0 && <Linha texto={quantas(exame.deixam, `propina depois de ${nomeDoMes(ultimo)} deixa de se cobrar`, `propinas depois de ${nomeDoMes(ultimo)} deixam de se cobrar`)} valor={kz(exame.deixamValor)} />}
          {exame && exame.voltam > 0 && <Linha texto={quantas(exame.voltam, `propina de ${nomeDoMes(ultimo)} volta a cobrar-se`, `propinas de ${nomeDoMes(ultimo)} voltam a cobrar-se`)} />}
          {exame && exame.mantidas > 0 && <Linha texto={quantas(exame.mantidas, `depois de ${nomeDoMes(ultimo)} já tem pagamento e fica como está`, `depois de ${nomeDoMes(ultimo)} já têm pagamento e ficam como estão`)} />}
          {!(exame && exame.deixam + exame.voltam + exame.mantidas) && !(inicio && inicio.deixam + inicio.voltam + inicio.mantidas) && !(vencimento && vencimento.mudam + vencimento.mantidas) && <Linha texto="Nenhuma propina muda." />}
        </ul>
      )}

      {guardado && !mudou && (
        <p role="status" className="rounded-xl bg-klasse-green/10 px-4 py-3 text-sm font-medium text-klasse-green dark:text-klasse-green-300">
          {mes === POR_COMECAR ? "A escola ainda não cobra propinas. Escolha o mês quando for começar." : mes ? `A escola cobra a partir de ${nomeDoMes(mes)}.` : "Guardado."}{dia && ` Vencem no dia ${dia}.`}{dados?.ultimos.length ? ` As classes de exame pagam até ${nomeDoMes(ultimo)}.` : ""}
        </p>
      )}
      {erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">{erro}{!contaCerta && <Button type="button" variant="outline" onClick={() => setTentativa((n) => n + 1)}>Tentar novamente</Button>}</div>}
      {dados && !guardado && (
        <Button type="button" tone="gold" disabled={!mudou || !contaCerta || aGuardar} onClick={() => void guardar()}>
          {aGuardar ? "A guardar…" : "Guardar"}
        </Button>
      )}
    </section>
  );
}

function Linha({ texto, valor }: { texto: string; valor?: string }) {
  return <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"><span>{texto}</span>{valor && <span className="font-semibold tabular-nums">{valor}</span>}</li>;
}
