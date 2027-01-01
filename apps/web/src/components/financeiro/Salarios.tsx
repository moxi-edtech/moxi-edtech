"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type MutableRefObject } from "react";
import { Plus } from "lucide-react";
import { CAMPO, dataCurta, erroDe, kz, lerResposta, mesAPagar } from "@/components/financeiro/formulario";
import { PagarSalarios } from "@/components/financeiro/PagarSalarios";
import { Button } from "@/components/ui/Button";
import { FILTROS_FUNCIONARIOS, funcaoDe, TAXA_INSS, TIPOS_SALARIO, type FiltroFuncionarios, type Funcionario, type ListaFuncionarios, type Salario } from "@/lib/financeiro/funcionarios";
import { nomeDoMes, ultimosMeses } from "@/lib/financeiro/propinas-mes";

type Guarda = MutableRefObject<(() => "busy" | "draft" | null) | null>;
const chave = (pessoa: Funcionario) => pessoa.id ?? pessoa.userId;
const quanto = (salario: Salario) => `${kz(salario.valor)} ${salario.tipo === "mes" ? "por mês" : "por hora"}`;

/** Quem trabalha na escola e quanto recebe. Quem pode ver ou alterar decide-se na base. */
export function Salarios({ escolaId, closeGuardRef }: { escolaId: string; closeGuardRef?: Guarda }) {
  const [dados, setDados] = useState<ListaFuncionarios | null>(null);
  const [pesquisa, setPesquisa] = useState("");
  const [filtro, setFiltro] = useState<FiltroFuncionarios>("actuais");
  const [aCarregar, setACarregar] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ficha, setFicha] = useState<Funcionario | "nova" | null>(null);
  const [aPagar, setAPagar] = useState(false);
  const leitura = useRef(0);
  const ultimaPagina = useRef(0);

  const carregar = useCallback(async (pagina = 0) => {
    const numero = ++leitura.current;
    setACarregar(true);
    setErro(null);
    try {
      const query = new URLSearchParams({ escolaId, q: pesquisa.trim(), filtro, pagina: String(pagina) });
      const novo = await lerResposta(await fetch(`/api/financeiro/funcionarios?${query}`, { cache: "no-store" }), "Não foi possível carregar os funcionários.") as ListaFuncionarios;
      if (numero !== leitura.current) return;
      ultimaPagina.current = pagina;
      setDados((antes) => pagina && antes ? { ...novo, linhas: [...antes.linhas, ...novo.linhas.filter((linha) => !antes.linhas.some((outra) => chave(outra) === chave(linha)))] } : novo);
    } catch (falha) {
      if (numero === leitura.current) setErro(erroDe(falha, "Não foi possível carregar os funcionários."));
    } finally {
      if (numero === leitura.current) setACarregar(false);
    }
  }, [escolaId, filtro, pesquisa]);

  useEffect(() => {
    const espera = setTimeout(() => void carregar(), pesquisa ? 300 : 0);
    return () => { clearTimeout(espera); leitura.current++; };
  }, [carregar, pesquisa]);

  if (aPagar) return <PagarSalarios escolaId={escolaId} closeGuardRef={closeGuardRef} onVoltar={() => setAPagar(false)} />;
  if (ficha) return (
    <Ficha escolaId={escolaId} pessoa={ficha === "nova" ? null : ficha} closeGuardRef={closeGuardRef} onCancelar={() => setFicha(null)}
      onGuardada={() => { setFicha(null); setAviso("Guardado."); void carregar(); }} />
  );

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" aria-label="Procurar funcionário" placeholder="Nome ou função" maxLength={100} value={pesquisa} onChange={(event) => { setAviso(null); setPesquisa(event.target.value); }} className={`${CAMPO} min-w-48 flex-1`} />
        <select aria-label="Mostrar" value={filtro} onChange={(event) => { setAviso(null); setFiltro(event.target.value as FiltroFuncionarios); }} className={`${CAMPO} sm:w-56`}>
          {FILTROS_FUNCIONARIOS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        {dados?.gere && <Button type="button" variant="outline" onClick={() => { setAviso(null); setFicha("nova"); }}><Plus /> Novo funcionário</Button>}
        {dados && <Button type="button" tone="gold" onClick={() => { setAviso(null); setAPagar(true); }}>{dados.gere ? "Pagar salários" : "Salários pagos"}</Button>}
      </div>

      {aviso && <p role="status" className="rounded-xl bg-klasse-green/10 px-4 py-3 text-sm font-medium text-klasse-green dark:text-klasse-green-300">{aviso}</p>}
      {erro && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-sm text-destructive">{erro}<Button type="button" variant="outline" onClick={() => void carregar()}>Tentar novamente</Button></div>}
      {!dados && !erro && <div role="status" className="h-64 rounded-xl bg-muted motion-safe:animate-pulse"><span className="sr-only">A carregar…</span></div>}

      {dados && <>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Numero rotulo="Funcionários" valor={dados.pessoas.toLocaleString("pt-AO")} />
          <Numero rotulo="Salários por mês" valor={kz(dados.porMes)} nota={dados.porHora ? `Mais ${dados.porHora} ${dados.porHora === 1 ? "pago" : "pagos"} à hora` : undefined} />
          <Numero rotulo="Sem salário definido" valor={dados.porDefinir.toLocaleString("pt-AO")} />
        </dl>
        {dados.linhas.length === 0
          ? <p className="rounded-xl border border-border px-5 py-10 text-center text-sm text-muted-foreground">Nenhum funcionário encontrado.</p>
          : (
            <ul aria-label="Funcionários" aria-busy={aCarregar} className="divide-y divide-border rounded-xl border border-border bg-card">
              {dados.linhas.map((pessoa) => (
                <li key={chave(pessoa)} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words text-sm font-medium text-foreground">{pessoa.nome}</p>
                    <p className="text-xs text-muted-foreground">{[funcaoDe(pessoa), pessoa.entrada && `Entrou em ${dataCurta(pessoa.entrada)}`, pessoa.saida && `Saída em ${dataCurta(pessoa.saida)}`].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span className={`text-sm tabular-nums ${pessoa.salario ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{pessoa.salario ? quanto(pessoa.salario) : pessoa.historico.length ? `Começa em ${nomeDoMes(pessoa.historico[pessoa.historico.length - 1]!.desde.slice(0, 7))}` : "Por definir"}</span>
                  {dados.gere && <Button type="button" variant="outline" size="sm" aria-label={`Editar ${pessoa.nome}`} onClick={() => { setAviso(null); setFicha(pessoa); }}>{pessoa.historico.length ? "Editar" : "Definir"}</Button>}
                </li>
              ))}
            </ul>
          )}
        {(ultimaPagina.current + 1) * 50 < dados.encontrados && <Button type="button" variant="outline" disabled={aCarregar} onClick={() => void carregar(ultimaPagina.current + 1)}>Ver mais</Button>}
      </>}
    </section>
  );
}

function Numero({ rotulo, valor, nota }: { rotulo: string; valor: string; nota?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <dt className="text-sm text-muted-foreground">{rotulo}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-foreground">{valor}{nota && <span className="block text-xs font-normal text-muted-foreground">{nota}</span>}</dd>
    </div>
  );
}

/** Os 12 meses passados e os 3 seguintes, para aumentos já combinados. */
function mesesDeInicio() {
  const passados = ultimosMeses();
  const [ano, mes] = passados[0]!.split("-").map(Number);
  return [...[3, 2, 1].map((mais) => new Date(Date.UTC(ano!, mes! - 1 + mais, 1)).toISOString().slice(0, 7)), ...passados];
}

function Ficha({ escolaId, pessoa, closeGuardRef, onCancelar, onGuardada }: { escolaId: string; pessoa: Funcionario | null; closeGuardRef?: Guarda; onCancelar: () => void; onGuardada: () => void }) {
  const [meses] = useState(mesesDeInicio);
  const [inicial] = useState(() => {
    const salario = pessoa?.salario ?? pessoa?.historico[0] ?? null;
    return { nome: pessoa?.nome ?? "", funcao: pessoa?.funcao ?? "", entrada: pessoa?.entrada ?? "", saida: pessoa?.saida ?? "", valor: salario ? String(salario.valor) : "", tipo: salario?.tipo ?? "mes", desde: salario?.desde.slice(0, 7) ?? "",
      nif: pessoa?.nif ?? "", inss: pessoa?.inss ?? "", alimentacao: String(pessoa?.alimentacao ?? ""), transporte: String(pessoa?.transporte ?? ""), descontaInss: pessoa?.id ? pessoa.descontaInss : true };
  });
  const [campos, setCampos] = useState(inicial);
  const [aGuardar, setAGuardar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // O mesmo número em cada tentativa: repetir não cria outra pessoa.
  const [id] = useState(() => pessoa?.id ?? crypto.randomUUID());
  const emCurso = useRef(false);
  const mudou = (Object.keys(inicial) as (keyof typeof inicial)[]).some((campo) => campos[campo] !== inicial[campo]);
  const outroValor = campos.valor !== inicial.valor || campos.tipo !== inicial.tipo;
  // O primeiro salário conta já para o mês que se vai pagar. Um aumento começa neste mês, salvo escolha. Mudar só o mês, ou um salário que ainda não começou, é corrigi-lo.
  const porComecar = inicial.desde > ultimosMeses()[0]!;
  const desde = campos.desde !== inicial.desde || porComecar || (inicial.desde && !outroValor) ? campos.desde : inicial.desde ? ultimosMeses()[0]! : mesAPagar(ultimosMeses());
  const corrige = inicial.desde && (porComecar || !outroValor) ? inicial.desde : null;
  const salarioMudou = outroValor || desde !== inicial.desde;
  const mudar = (campo: Exclude<keyof typeof inicial, "descontaInss">) => (event: { target: { value: string } }) => { setCampos((antes) => ({ ...antes, [campo]: event.target.value })); setErro(null); };

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => aGuardar ? "busy" : mudou ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [aGuardar, closeGuardRef, mudou]);

  async function guardar(event: FormEvent) {
    event.preventDefault();
    if (emCurso.current) return;
    emCurso.current = true;
    setAGuardar(true);
    setErro(null);
    try {
      await lerResposta(await fetch("/api/financeiro/funcionarios", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          escolaId, id, userId: pessoa?.userId ?? null, versao: pessoa?.versao ?? 0, nome: campos.nome.trim(), funcao: campos.funcao,
          entrada: campos.entrada || null, saida: campos.saida || null,
          nif: campos.nif, inss: campos.inss, descontaInss: campos.descontaInss, alimentacao: campos.alimentacao, transporte: campos.transporte,
          salario: campos.valor && salarioMudou ? { tipo: campos.tipo, valor: campos.valor, desde, corrige } : null,
        }),
      }), "Não foi possível guardar. Tente novamente.");
      onGuardada();
    } catch (falha) {
      setErro(erroDe(falha, "Não foi possível guardar. Tente novamente."));
    } finally {
      emCurso.current = false;
      setAGuardar(false);
    }
  }

  const rotulo = "space-y-1.5 text-sm font-medium text-foreground";
  return (
    <form onSubmit={guardar} aria-label={pessoa ? `Ficha de ${pessoa.nome}` : "Novo funcionário"} aria-busy={aGuardar} className="mx-auto max-w-2xl space-y-5">
      {pessoa?.userId
        ? <p className="text-base font-semibold text-foreground">{pessoa.nome}</p>
        : <label className={`block ${rotulo}`}>Nome<input autoFocus={!pessoa} required minLength={3} maxLength={160} value={campos.nome} disabled={aGuardar} onChange={mudar("nome")} className={CAMPO} /></label>}
      <div className="grid gap-5 sm:grid-cols-3">
        <label className={rotulo}>Função<input minLength={2} maxLength={80} placeholder={pessoa ? funcaoDe({ funcao: null, papel: pessoa.papel }) ?? "Ex.: guarda" : "Ex.: guarda"} value={campos.funcao} disabled={aGuardar} onChange={mudar("funcao")} className={CAMPO} /></label>
        <label className={rotulo}>Entrada<input type="date" value={campos.entrada} disabled={aGuardar} onChange={mudar("entrada")} className={CAMPO} /></label>
        {pessoa && <label className={rotulo}>Saída<input type="date" min={campos.entrada || undefined} value={campos.saida} disabled={aGuardar} onChange={mudar("saida")} className={CAMPO} /></label>}
      </div>
      <div className="grid gap-5 sm:grid-cols-3">
        <label className={rotulo}>Salário (Kz)<input autoFocus={Boolean(pessoa)} required={Boolean(inicial.valor)} type="number" inputMode="decimal" min="0.01" max="9999999999.99" step="0.01" placeholder="0,00" value={campos.valor} disabled={aGuardar} onChange={mudar("valor")} className={CAMPO} /></label>
        <label className={rotulo}>Pago<select value={campos.tipo} disabled={aGuardar} onChange={mudar("tipo")} className={CAMPO}>{TIPOS_SALARIO.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label className={rotulo}>A partir de<select value={desde} disabled={aGuardar} onChange={mudar("desde")} className={CAMPO}>{[...new Set([...meses, desde])].map((mes) => <option key={mes} value={mes}>{nomeDoMes(mes)}</option>)}</select></label>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className={rotulo}>Alimentação por dia (Kz)<input type="number" inputMode="decimal" min="0.01" max="999999.99" step="0.01" placeholder="Não recebe" value={campos.alimentacao} disabled={aGuardar} onChange={mudar("alimentacao")} className={CAMPO} /></label>
        <label className={rotulo}>Transporte por dia (Kz)<input type="number" inputMode="decimal" min="0.01" max="999999.99" step="0.01" placeholder="Não recebe" value={campos.transporte} disabled={aGuardar} onChange={mudar("transporte")} className={CAMPO} /></label>
        <label className={rotulo}>N.º da Segurança Social<input pattern="[0-9A-Za-z]{5,20}" maxLength={20} value={campos.inss} disabled={aGuardar} onChange={mudar("inss")} className={CAMPO} /></label>
        <label className={rotulo}>NIF<input pattern="[0-9A-Za-z]{5,20}" maxLength={20} value={campos.nif} disabled={aGuardar} onChange={mudar("nif")} className={CAMPO} /></label>
      </div>
      <label className="flex items-center gap-3 text-sm font-medium text-foreground"><input type="checkbox" checked={campos.descontaInss} disabled={aGuardar} onChange={(event) => { const { checked } = event.target; setCampos((antes) => ({ ...antes, descontaInss: checked })); setErro(null); }} className="h-5 w-5 accent-klasse-green" />Descontar {TAXA_INSS}% para a Segurança Social</label>
      {pessoa && pessoa.historico.length > 0 && (
        <ul aria-label="Salários registados" className="divide-y divide-border rounded-xl border border-border text-sm">
          {pessoa.historico.map((salario) => <li key={salario.desde} className="flex justify-between gap-3 px-4 py-2"><span className="text-muted-foreground">Desde {nomeDoMes(salario.desde.slice(0, 7))}</span><span className="tabular-nums text-foreground">{quanto(salario)}</span></li>)}
        </ul>
      )}
      {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={aGuardar} onClick={onCancelar}>Cancelar</Button>
        <Button type="submit" tone="gold" disabled={aGuardar || !mudou}>{aGuardar ? "A guardar…" : "Guardar"}</Button>
      </div>
    </form>
  );
}
