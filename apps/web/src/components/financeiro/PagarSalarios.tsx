"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type MutableRefObject } from "react";
import { CAMPO, dataCurta, erroDe, hoje, kz, lerResposta, mesAPagar } from "@/components/financeiro/formulario";
import { Button } from "@/components/ui/Button";
import { downloadPautaPdf } from "@/lib/documentos/downloadPautaPdf";
import { aPagar, contasDoSalario, funcaoDe, SALARIOS_POR_PAGAMENTO, SALARIOS_POR_PAGINA, type FolhaDoMes, type SalarioDoMes } from "@/lib/financeiro/funcionarios";
import { nomeDoMes, ultimosMeses } from "@/lib/financeiro/propinas-mes";
import { METODOS_SAIDA } from "@/lib/financeiro/saidas";

type Guarda = MutableRefObject<(() => "busy" | "draft" | null) | null>;
type Linha = SalarioDoMes & { escolhida: boolean; horasEscritas: string; diasEscritos: string; salario: string; imposto: string };

const numero = (texto: string) => /^\d{1,10}(\.\d{1,2})?$/.test(texto) && Number(texto) > 0 ? Number(texto) : null;
const temSubsidio = (pessoa: SalarioDoMes) => Boolean(pessoa.alimentacao || pessoa.transporte);
const preparar = (pessoa: SalarioDoMes): Linha => {
  const valor = aPagar(pessoa, pessoa.horas);
  const diasEscritos = String(pessoa.dias);
  // O imposto do mês anterior só serve se a pessoa ganhar o mesmo.
  const ganho = valor === null ? null : contasDoSalario({ ...pessoa, salario: valor, imposto: 0 }).ganho;
  const imposto = pessoa.anterior?.imposto && pessoa.anterior.ganho === ganho ? String(pessoa.anterior.imposto) : "";
  return { ...pessoa, diasEscritos, imposto, escolhida: !pessoa.pago && valor !== null, horasEscritas: pessoa.horas ? String(pessoa.horas) : "", salario: valor === null ? "" : String(valor) };
};
const recebe = (linha: Linha) => {
  const salario = numero(linha.salario);
  return salario === null ? null : contasDoSalario({ ...linha, salario, dias: temSubsidio(linha) ? Number(linha.diasEscritos) : 0, imposto: Number(linha.imposto) });
};
/** Só se exige um valor certo a quem vai ser pago. */
const limites = (escolhida: boolean, max: number) => escolhida ? { min: 0.01, max, step: 0.01 } : { step: "any" };
const somar = (valores: number[]) => valores.reduce((total, valor) => total + Math.round(valor * 100), 0) / 100;

/** Pagar os salários de um mês. Fica registado como uma só saída; anulá-la volta a deixá-los por pagar. */
export function PagarSalarios({ escolaId, closeGuardRef, onVoltar }: { escolaId: string; closeGuardRef?: Guarda; onVoltar: () => void }) {
  const [meses] = useState(ultimosMeses);
  const [mes, setMes] = useState(() => mesAPagar(meses));
  const [dia, setDia] = useState(hoje);
  const [metodo, setMetodo] = useState("transfer");
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [gere, setGere] = useState(false);
  const [mexido, setMexido] = useState(false);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<{ texto: string; leitura: boolean } | null>(null);
  const [aoSair, setAoSair] = useState<{ seguir: () => void } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** Quem está a descarregar o recibo; "todos" quando são os do mês. */
  const [aBaixar, setABaixar] = useState<string | null>(null);
  const leitura = useRef(0);
  const pedido = useRef<string | null>(null);
  const emCurso = useRef(false);

  const carregar = useCallback(async () => {
    const vez = ++leitura.current;
    setLinhas(null);
    setErro(null);
    setMexido(false);
    pedido.current = null;
    try {
      const todas = new Map<string, SalarioDoMes>();
      for (let pagina = 0; ; pagina++) {
        const folha = await lerResposta(await fetch(`/api/financeiro/funcionarios/pagar?${new URLSearchParams({ escolaId, mes, pagina: String(pagina) })}`, { cache: "no-store" }), "Não foi possível carregar os salários.") as FolhaDoMes;
        if (vez !== leitura.current) return;
        for (const pessoa of folha.linhas) todas.set(pessoa.id, pessoa);
        if (folha.linhas.length < SALARIOS_POR_PAGINA || (pagina + 1) * SALARIOS_POR_PAGINA >= folha.total) { setGere(folha.gere); break; }
      }
      let vagas = SALARIOS_POR_PAGAMENTO;
      setLinhas([...todas.values()].map(preparar).map((linha) => linha.escolhida && vagas-- <= 0 ? { ...linha, escolhida: false } : linha));
    } catch (falha) {
      if (vez === leitura.current) setErro({ texto: erroDe(falha, "Não foi possível carregar os salários."), leitura: true });
    }
  }, [escolaId, mes]);

  useEffect(() => {
    void carregar();
    return () => { leitura.current++; };
  }, [carregar]);

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => aGuardar ? "busy" : mexido ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [aGuardar, closeGuardRef, mexido]);

  /** Mudar de mês ou de ecrã não deita fora, sem avisar, o que já foi escrito. */
  const sair = (seguir: () => void) => { if (mexido) setAoSair({ seguir }); else seguir(); };
  const mudou = () => { pedido.current = null; setAviso(null); setErro(null); setMexido(true); };
  const mudar = (id: string, novo: (linha: Linha) => Partial<Linha>) => { mudou(); setLinhas((antes) => antes?.map((linha) => linha.id === id ? { ...linha, ...novo(linha) } : linha) ?? null); };
  const mudarHoras = (id: string, texto: string) => mudar(id, (linha) => {
    const valor = aPagar(linha, numero(texto));
    return { horasEscritas: texto, salario: valor === null ? "" : String(valor), escolhida: valor !== null };
  });

  const porPagar = linhas?.filter((linha) => !linha.pago) ?? [];
  const escolhidas = porPagar.filter((linha) => linha.escolhida);
  const contas = escolhidas.map(recebe);
  const total = somar(contas.map((conta) => conta?.liquido ?? 0));
  const descontosAMais = contas.some((conta) => conta !== null && conta.liquido <= 0);
  const pago = somar((linhas ?? []).map((linha) => linha.pago?.valor ?? 0));

  async function pagar(event: FormEvent) {
    event.preventDefault();
    if (emCurso.current || !escolhidas.length) return;
    emCurso.current = true;
    setAGuardar(true);
    setErro(null);
    try {
      // Repetir o mesmo envio usa o mesmo número: nunca paga duas vezes.
      pedido.current ??= crypto.randomUUID();
      await lerResposta(await fetch("/api/financeiro/funcionarios/pagar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ escolaId, pedido: pedido.current, mes, dia, metodo, linhas: escolhidas.map((linha) => ({
          id: linha.id, valor: String(recebe(linha)?.liquido ?? ""), horas: linha.tipo === "hora" ? linha.horasEscritas : null,
          salario: linha.salario, dias: temSubsidio(linha) ? Number(linha.diasEscritos) : 0, imposto: linha.imposto,
        })) }),
      }), "Não foi possível registar o pagamento. Tente novamente.");
      setAviso("Pagamento registado. Está nas saídas do mês.");
      void carregar();
    } catch (falha) {
      setErro({ texto: erroDe(falha, "Não foi possível registar o pagamento. Tente novamente."), leitura: false });
    } finally {
      emCurso.current = false;
      setAGuardar(false);
    }
  }

  async function baixar(id: string | null) {
    if (aBaixar) return;
    setABaixar(id ?? "todos");
    setErro(null);
    try {
      await downloadPautaPdf(`/api/financeiro/funcionarios/recibos?${new URLSearchParams({ escolaId, mes, ...(id && { id }) })}`, `recibo-salario-${mes}.pdf`, new AbortController().signal);
    } catch (falha) {
      setErro({ texto: erroDe(falha, "Não foi possível preparar o recibo. Tente novamente."), leitura: false });
    } finally {
      setABaixar(null);
    }
  }

  return (
    <form onSubmit={pagar} aria-label="Pagar salários" aria-busy={aGuardar} className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select aria-label="Mês dos salários" value={mes} disabled={aGuardar} onChange={(event) => { const { value } = event.target; sair(() => { setAviso(null); setMes(value); }); }} className={`${CAMPO} sm:w-56`}>
          {meses.map((item) => <option key={item} value={item}>{nomeDoMes(item)}</option>)}
        </select>
        <Button type="button" variant="outline" disabled={aGuardar} onClick={() => sair(onVoltar)}>Ver funcionários</Button>
      </div>

      {aoSair && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-foreground">Há alterações por guardar.
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setAoSair(null)}>Continuar</Button>
            <Button type="button" variant="destructive" onClick={() => { const { seguir } = aoSair; setAoSair(null); seguir(); }}>Sair sem guardar</Button>
          </div>
        </div>
      )}

      {aviso && <p role="status" className="rounded-xl bg-klasse-green/10 px-4 py-3 text-sm font-medium text-klasse-green dark:text-klasse-green-300">{aviso}</p>}
      {erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">{erro.texto}{erro.leitura && <Button type="button" variant="outline" onClick={() => void carregar()}>Tentar novamente</Button>}</div>}
      {!linhas && !erro && <div role="status" className="h-64 rounded-xl bg-muted motion-safe:animate-pulse"><span className="sr-only">A carregar…</span></div>}
      {linhas?.length === 0 && <p className="rounded-xl border border-border px-5 py-10 text-center text-sm text-muted-foreground">Ninguém com salário definido neste mês.</p>}

      {linhas && linhas.length > 0 && <>
        <ul aria-label="Salários do mês" className="divide-y divide-border rounded-xl border border-border bg-card">
          {linhas.map((linha) => (
            <li key={linha.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              {gere && !linha.pago && <input type="checkbox" aria-label={`Pagar a ${linha.nome}`} checked={linha.escolhida} disabled={aGuardar} onChange={(event) => { const { checked } = event.target; mudar(linha.id, () => ({ escolhida: checked })); }} className="h-5 w-5 shrink-0 accent-klasse-green" />}
              <div className="min-w-0 flex-1 basis-40">
                <p className="break-words text-sm font-medium text-foreground">{linha.nome}</p>
                <p className="text-xs text-muted-foreground">{[funcaoDe(linha), linha.valor !== null && `${kz(linha.valor)} ${linha.tipo === "hora" ? "por hora" : "por mês"}`].filter(Boolean).join(" · ")}</p>
              </div>
              {linha.pago
                ? <><p className="text-right text-sm"><span className="block font-semibold tabular-nums text-foreground">{kz(linha.pago.valor)}</span><span className="text-xs text-klasse-green dark:text-klasse-green-300">Pago em {dataCurta(linha.pago.dia)}</span></p><Button type="button" variant="outline" size="sm" aria-label={`Recibo de ${linha.nome}`} disabled={aBaixar !== null} onClick={() => void baixar(linha.id)}>{aBaixar === linha.id ? "A preparar…" : "Recibo"}</Button></>
                : gere && <>
                  {linha.tipo === "hora" && <Campo rotulo="Horas" nome={`Horas de ${linha.nome}`} largura="w-24" limites={limites(linha.escolhida, 744)} obrigatorio={linha.escolhida} valor={linha.horasEscritas} parado={aGuardar} onMudar={(texto) => mudarHoras(linha.id, texto)} />}
                  {temSubsidio(linha) && <Campo rotulo="Dias" nome={`Dias de ${linha.nome}`} largura="w-20" limites={{ min: 0, max: 31, step: 1 }} obrigatorio={linha.escolhida} valor={linha.diasEscritos} parado={aGuardar} onMudar={(texto) => mudar(linha.id, () => ({ diasEscritos: texto }))} />}
                  <Campo rotulo="Salário" nome={`Salário de ${linha.nome}`} largura="w-36" limites={limites(linha.escolhida, 9999999999.99)} obrigatorio={linha.escolhida} valor={linha.salario} parado={aGuardar} onMudar={(texto) => mudar(linha.id, () => ({ salario: texto }))} />
                  <Campo rotulo="Imposto" nome={`Imposto de ${linha.nome}`} largura="w-28" limites={linha.escolhida ? { min: 0, max: 9999999999.99, step: 0.01 } : { step: "any" }} valor={linha.imposto} parado={aGuardar} onMudar={(texto) => mudar(linha.id, () => ({ imposto: texto }))} />
                  <Recebe conta={recebe(linha)} />
                </>}
              {!linha.pago && !gere && <span className="text-sm text-muted-foreground">Por pagar</span>}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">{porPagar.length ? pago > 0 && `Já pago: ${kz(pago)}` : `Tudo pago: ${kz(pago)}`}</p>
            {linhas.length - porPagar.length > 1 && <Button type="button" variant="outline" size="sm" disabled={aBaixar !== null} onClick={() => void baixar(null)}>{aBaixar === "todos" ? "A preparar…" : "Todos os recibos"}</Button>}
          </div>
          {gere && porPagar.length > 0 && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1.5 text-sm font-medium text-foreground">Pago com<select value={metodo} disabled={aGuardar} onChange={(event) => { mudou(); setMetodo(event.target.value); }} className={CAMPO}>{METODOS_SAIDA.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <label className="space-y-1.5 text-sm font-medium text-foreground">Data<input required type="date" min={`${meses[meses.length - 1]}-01`} max={hoje()} value={dia} disabled={aGuardar} onChange={(event) => { mudou(); setDia(event.target.value); }} className={CAMPO} /></label>
              <Button type="submit" tone="gold" disabled={aGuardar || !escolhidas.length || escolhidas.length > SALARIOS_POR_PAGAMENTO || descontosAMais}>{aGuardar ? "A registar…" : escolhidas.length > SALARIOS_POR_PAGAMENTO ? `Escolha até ${SALARIOS_POR_PAGAMENTO}` : descontosAMais ? "Os descontos passam o salário" : escolhidas.length ? `Pagar ${escolhidas.length} · ${kz(total)}` : "Escolha quem pagar"}</Button>
            </div>
          )}
        </div>
      </>}
    </form>
  );
}

function Campo({ rotulo, nome, largura, limites, obrigatorio = false, valor, parado, onMudar }: { rotulo: string; nome: string; largura: string; limites: InputHTMLAttributes<HTMLInputElement>; obrigatorio?: boolean; valor: string; parado: boolean; onMudar: (texto: string) => void }) {
  return <label className={`${largura} space-y-1 text-xs text-muted-foreground`}>{rotulo}<input type="number" inputMode="decimal" {...limites} aria-label={nome} required={obrigatorio} value={valor} disabled={parado} onChange={(event) => onMudar(event.target.value)} className={CAMPO} /></label>;
}

function Recebe({ conta }: { conta: ReturnType<typeof contasDoSalario> | null }) {
  return (
    <p className="w-44 whitespace-nowrap text-right text-xs text-muted-foreground">Recebe
      <span className={`block text-sm font-semibold tabular-nums ${conta && conta.liquido <= 0 ? "text-destructive" : "text-foreground"}`}>{conta ? kz(conta.liquido) : "—"}</span>
      {conta !== null && conta.segurancaSocial > 0 && <span className="block tabular-nums">Seg. Social −{kz(conta.segurancaSocial)}</span>}
    </p>
  );
}
