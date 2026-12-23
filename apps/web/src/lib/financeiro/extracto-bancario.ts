import { createHash } from "node:crypto";
import * as XLSX from "xlsx";

type Celula = string | number | boolean | null | undefined;

export type MovimentoExtracto = {
  data: string;
  descricao: string;
  referencia: string;
  valor: number;
  tipo: "credito" | "debito";
  saldo: number | null;
  original: Record<string, unknown>;
};

export type ExtractoLido =
  | { ok: true; movimentos: MovimentoExtracto[]; linhasNaoLidas: number[] }
  | { ok: false; erro: string };

const COLUNAS = {
  data: ["data", "date", "dt", "data movimento", "data do movimento", "data mov", "data da transacao", "data transacao", "data operacao", "data valor"],
  descricao: ["descricao", "description", "narrative", "detalhes", "historico", "descritivo", "movimento"],
  referencia: ["referencia", "ref", "reference", "nr doc", "n doc", "no doc", "documento", "n documento", "numero documento"],
  valor: ["valor", "amount", "montante", "importancia", "valor do movimento"],
  credito: ["credito", "creditos", "credit", "entradas", "valor credito"],
  debito: ["debito", "debitos", "debit", "saidas", "valor debito"],
  saldo: ["saldo", "balance", "saldo contabilistico", "saldo apos movimento"],
} as const;
type Coluna = keyof typeof COLUNAS;

const normalizar = (v: Celula) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\((kz|aoa|akz)\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const vazia = (v: Celula) => v === null || v === undefined || String(v).trim() === "";

/** `25.000,00`, `25 000,00`, `25,000.00`, `25.000` e `(500,00)`. Devolve null se for ambíguo ou inválido. */
export function lerValor(v: Celula): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  let s = String(v ?? "").replace(/[\s\u00a0\u202f]/g, "").replace(/^(kz|aoa|akz)|(kz|aoa|akz)$/gi, "");
  let negativo = false;
  if (/^\(.+\)$/.test(s)) {
    negativo = true;
    s = s.slice(1, -1);
  }
  if (/^[-\u2212]/.test(s) || /[-\u2212]$/.test(s)) {
    negativo = true;
    s = s.replace(/^[-\u2212]|[-\u2212]$/g, "");
  }
  s = s.replace(/^\+/, "");
  let n: number;
  if (/^\d+$/.test(s)) n = Number(s);
  else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) n = Number(s.replace(/\./g, "").replace(",", "."));
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(s)) n = Number(s.replace(/,/g, ""));
  else if (/^\d+[.,]\d{1,2}$/.test(s)) n = Number(s.replace(",", "."));
  else return null;
  return negativo ? -n : n;
}

/** Dia antes do mês, como nos bancos angolanos. Aceita também AAAA-MM-DD e datas do Excel. */
export function lerData(v: Celula): string | null {
  let a: number, m: number, d: number;
  if (typeof v === "number") {
    // O Excel conta os dias a partir de 30/12/1899.
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    if (Number.isNaN(t.getTime())) return null;
    [a, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  } else {
    const s = String(v ?? "").trim();
    const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
    const pt = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:\s.*)?$/.exec(s);
    if (iso) [a, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    else if (pt) [d, m, a] = [Number(pt[1]), Number(pt[2]), Number(pt[3]) + (pt[3].length === 2 ? 2000 : 0)];
    else return null;
  }
  const t = new Date(Date.UTC(a, m - 1, d));
  if (a < 2000 || a > 2100 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

/** Escolhe o separador pela linha dos títulos: as descrições também podem ter `;` ou `,`. */
function separadorCsv(texto: string): string {
  const topo = texto.split(/\r\n|\n|\r/, 60).join("\n");
  let melhor = { FS: ";", colunas: 0 };
  for (const FS of [";", "\t", ","]) {
    const livro = XLSX.read(topo, { type: "string", raw: true, FS });
    const linhas = XLSX.utils.sheet_to_json<Celula[]>(livro.Sheets[livro.SheetNames[0]], { header: 1, raw: true, defval: null });
    for (const linha of linhas.slice(0, 40)) {
      const colunas = Object.keys(localizarColunas(linha) ?? {}).length;
      if (colunas > melhor.colunas) melhor = { FS, colunas };
    }
  }
  return melhor.FS;
}

function lerCelulas(ficheiro: Uint8Array, extensao: string): Celula[][] {
  let livro: XLSX.WorkBook;
  if (extensao === "csv") {
    let texto: string;
    try {
      texto = new TextDecoder("utf-8", { fatal: true }).decode(ficheiro);
    } catch {
      texto = new TextDecoder("windows-1252").decode(ficheiro);
    }
    texto = texto.replace(/^\uFEFF/, "");
    // raw: sem isto a biblioteca lê "25.000" como 25 e troca o dia com o mês.
    livro = XLSX.read(texto, { type: "string", raw: true, FS: separadorCsv(texto) });
  } else {
    livro = XLSX.read(ficheiro, { type: "array" });
  }
  const folha = livro.Sheets[livro.SheetNames[0]];
  return folha ? XLSX.utils.sheet_to_json<Celula[]>(folha, { header: 1, raw: true, blankrows: true, defval: null }) : [];
}

function localizarColunas(linha: Celula[]): Partial<Record<Coluna, number>> | null {
  const nomes = Array.from(linha, normalizar);
  const cols: Partial<Record<Coluna, number>> = {};
  for (const chave of Object.keys(COLUNAS) as Coluna[]) {
    for (const nome of COLUNAS[chave]) {
      const i = nomes.indexOf(nome);
      if (i >= 0) {
        cols[chave] = i;
        break;
      }
    }
  }
  const temValor = cols.valor !== undefined || cols.credito !== undefined;
  return cols.data !== undefined && temValor ? cols : null;
}

export function lerExtracto(ficheiro: Uint8Array, extensao: string): ExtractoLido {
  let linhas: Celula[][];
  try {
    linhas = lerCelulas(ficheiro, extensao);
  } catch {
    return { ok: false, erro: "Não foi possível abrir o ficheiro." };
  }
  // Os bancos costumam colocar o nome da conta e o período antes da tabela.
  let cols: ReturnType<typeof localizarColunas> = null;
  let inicio = 0;
  for (; inicio < Math.min(linhas.length, 40) && !cols; inicio++) cols = localizarColunas(linhas[inicio]);
  if (!cols) return { ok: false, erro: "Não encontrei as colunas de data e valor no ficheiro." };

  const cabecalho = linhas[inicio - 1];
  const movimentos: MovimentoExtracto[] = [];
  const linhasNaoLidas: number[] = [];
  const c = cols;
  const celula = (l: Celula[], k: Coluna) => (c[k] === undefined ? null : l[c[k]!]);

  for (let i = inicio; i < linhas.length; i++) {
    const l = linhas[i];
    const brutos = [celula(l, "valor"), celula(l, "credito"), celula(l, "debito")];
    if (brutos.every(vazia)) continue; // sem movimento: separador, saldo ou rodapé
    if (localizarColunas(l)) continue; // cabeçalho repetido em cada página

    const data = lerData(celula(l, "data"));
    let valor: number | null;
    if (!vazia(brutos[0])) valor = lerValor(brutos[0]);
    else {
      const credito = vazia(brutos[1]) ? 0 : lerValor(brutos[1]);
      const debito = vazia(brutos[2]) ? 0 : lerValor(brutos[2]);
      // Uma linha tem crédito ou débito; ambos preenchidos é ambíguo.
      valor = credito === null || debito === null || (credito !== 0 && debito !== 0) ? null : credito !== 0 ? Math.abs(credito) : -Math.abs(debito);
    }
    if (!data || !valor) {
      linhasNaoLidas.push(i + 1);
      continue;
    }
    const original: Record<string, unknown> = {};
    cabecalho.forEach((h, k) => {
      if (!vazia(h) && !vazia(l[k])) original[String(h).trim().toLowerCase()] = l[k];
    });
    movimentos.push({
      data,
      descricao: String(celula(l, "descricao") ?? "").trim(),
      referencia: String(celula(l, "referencia") ?? "").trim(),
      valor,
      tipo: valor > 0 ? "credito" : "debito",
      saldo: lerValor(celula(l, "saldo")),
      original,
    });
  }
  return { ok: true, movimentos, linhasNaoLidas };
}

export type MovimentoComChave = MovimentoExtracto & { chave: string };

/**
 * Compara o extracto com as chaves já guardadas. Só o saldo igual prova que é o mesmo movimento;
 * sem essa prova, um movimento parecido fica em `duvidas` para a escola decidir.
 */
export function planearImportacao(movimentos: MovimentoExtracto[], existentes: string[], banco: string, conta: string) {
  const usadas = new Set(existentes);
  // Por movimento: quantos já existem com cada saldo ("" quando o extracto não o trazia).
  const guardados = new Map<string, Map<string, number>>();
  for (const chave of existentes) {
    const partes = chave.split(":");
    const saldo = partes.length === 3 ? partes[1] : "";
    const porSaldo = guardados.get(partes[0]) ?? new Map<string, number>();
    porSaldo.set(saldo, (porSaldo.get(saldo) ?? 0) + 1);
    guardados.set(partes[0], porSaldo);
  }

  let repetidos = 0;
  const restantes: Array<{ m: MovimentoExtracto; base: string; prefixo: string }> = [];
  for (const m of movimentos) {
    const base = createHash("sha256")
      .update(JSON.stringify([banco, conta, m.data, m.valor, m.referencia, m.descricao]))
      .digest("hex");
    const saldo = m.saldo === null ? "" : String(m.saldo);
    const porSaldo = guardados.get(base);
    const iguais = porSaldo?.get(saldo) ?? 0;
    if (saldo && iguais > 0) {
      porSaldo!.set(saldo, iguais - 1);
      repetidos++;
    } else restantes.push({ m, base, prefixo: saldo ? `${base}:${saldo}` : base });
  }

  const porComparar = new Map([...guardados].map(([base, porSaldo]) => [base, [...porSaldo.values()].reduce((a, b) => a + b, 0)]));
  const novos: typeof restantes = [];
  const duvidas: typeof restantes = [];
  for (const r of restantes) {
    const n = porComparar.get(r.base) ?? 0;
    if (n > 0) {
      porComparar.set(r.base, n - 1);
      duvidas.push(r);
    } else novos.push(r);
  }

  const ultimo = new Map<string, number>();
  const comChave = ({ m, prefixo }: (typeof restantes)[number]): MovimentoComChave => {
    let n = (ultimo.get(prefixo) ?? 0) + 1;
    while (usadas.has(`${prefixo}:${n}`)) n++;
    ultimo.set(prefixo, n);
    return { ...m, chave: `${prefixo}:${n}` };
  };
  return { novos: novos.map(comChave), duvidas: duvidas.map(comChave), repetidos };
}

/** Respostas da escola às dúvidas. Devolve null se faltar alguma ou se os dados mudaram entretanto. */
export function aplicarDecisoes(duvidas: MovimentoComChave[], decisoes: unknown): MovimentoComChave[] | null {
  if (duvidas.length === 0) return [];
  if (typeof decisoes !== "object" || decisoes === null) return null;
  const respostas = new Map(Object.entries(decisoes));
  if (!duvidas.every((d) => typeof respostas.get(d.chave) === "boolean")) return null;
  return duvidas.filter((d) => respostas.get(d.chave) === true);
}
