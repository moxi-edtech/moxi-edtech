import { klasseColors } from "@moxi/design-tokens";

/**
 * Um Excel com o aspecto KLASSE. A biblioteca `xlsx` não grava cores, por isso o conteúdo é escrito aqui. O texto entra sempre como texto, nunca como fórmula.
 */
type Visual = { cor?: string; negrito?: boolean; tamanho?: number; fundo?: string; borda?: "fina" | "ouro" | "verde"; alinhar?: "left" | "center" | "right"; dinheiro?: boolean };

const VERDE = klasseColors.green.DEFAULT;
const VISUAIS = {
  normal: {},
  escola: { negrito: true, tamanho: 16, cor: VERDE },
  titulo: { negrito: true, tamanho: 12 },
  nota: { tamanho: 9, cor: "#64748B" },
  cabecalho: { negrito: true, cor: "#FFFFFF", fundo: VERDE, borda: "ouro", alinhar: "center" },
  cabecalhoTexto: { negrito: true, cor: "#FFFFFF", fundo: VERDE, borda: "ouro" },
  texto: { borda: "fina" },
  numero: { borda: "fina", alinhar: "center" },
  valor: { borda: "fina", alinhar: "right", dinheiro: true },
  vazio: { borda: "fina" },
  pago: { borda: "fina", alinhar: "right", dinheiro: true, fundo: klasseColors.green[50], cor: klasseColors.green[700] },
  parcial: { borda: "fina", alinhar: "right", dinheiro: true, fundo: klasseColors.gold[50], cor: klasseColors.gold[700] },
  atraso: { borda: "fina", alinhar: "center", fundo: "#FEE2E2", cor: "#B91C1C" },
  isento: { borda: "fina", alinhar: "center", cor: "#64748B" },
  divida: { borda: "fina", alinhar: "right", dinheiro: true, negrito: true, cor: "#B91C1C" },
  total: { negrito: true, fundo: klasseColors.green[100], borda: "verde" },
  totalValor: { negrito: true, fundo: klasseColors.green[100], borda: "verde", alinhar: "right", dinheiro: true },
  totalNumero: { negrito: true, fundo: klasseColors.green[100], borda: "verde", alinhar: "center" },
} satisfies Record<string, Visual>;

export type EstiloCelula = keyof typeof VISUAIS;
/** `somaDesde`: o valor é a soma da coluna, dessa linha até à anterior a esta, e recalcula se a escola editar. */
export type Celula = { v?: string | number; s?: EstiloCelula; somaDesde?: number };
export type Folha = {
  nome: string;
  colunas: number[];
  linhas: Celula[][];
  /** Linha do cabeçalho (1 = primeira): fica presa ao deslizar e repete-se em cada página. */
  cabecalho: number;
  /** Colunas presas à esquerda. */
  presas: number;
};

const CABECA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const ESTILOS = Object.keys(VISUAIS) as EstiloCelula[];
const BORDAS = ["nenhuma", "fina", "ouro", "verde"] as const;

const xml = (texto: string) => texto
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const argb = (cor: string) => `FF${cor.slice(1).toUpperCase()}`;

/** 1 → "A", 27 → "AA". */
export function letraDaColuna(numero: number): string {
  let letra = "";
  for (let n = numero; n > 0; n = Math.floor((n - 1) / 26)) letra = String.fromCharCode(65 + ((n - 1) % 26)) + letra;
  return letra;
}

function estilosXml(): string {
  const visuais: Visual[] = ESTILOS.map((nome) => VISUAIS[nome]);
  const lado = (nome: string, estilo: string, cor: string) => `<${nome} style="${estilo}"><color rgb="${argb(cor)}"/></${nome}>`;
  const borda = (tipo: (typeof BORDAS)[number]) => tipo === "nenhuma" ? "<border><left/><right/><top/><bottom/><diagonal/></border>"
    : `<border>${lado("left", "thin", "#E2E8F0")}${lado("right", "thin", "#E2E8F0")}${tipo === "verde" ? lado("top", "medium", VERDE) : lado("top", "thin", "#E2E8F0")}${tipo === "ouro" ? lado("bottom", "medium", klasseColors.gold.DEFAULT) : lado("bottom", "thin", "#E2E8F0")}<diagonal/></border>`;
  return `${CABECA}<styleSheet xmlns="${NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;-#,##0;&quot;–&quot;"/></numFmts>`
    + `<fonts count="${visuais.length}">${visuais.map((v) => `<font>${v.negrito ? "<b/>" : ""}<sz val="${v.tamanho ?? 10}"/><color rgb="${argb(v.cor ?? "#0F172A")}"/><name val="Calibri"/><family val="2"/></font>`).join("")}</fonts>`
    + `<fills count="${visuais.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${visuais.map((v) => v.fundo ? `<fill><patternFill patternType="solid"><fgColor rgb="${argb(v.fundo)}"/><bgColor indexed="64"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>').join("")}</fills>`
    + `<borders count="${BORDAS.length}">${BORDAS.map(borda).join("")}</borders>`
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${visuais.length}">${visuais.map((v, i) => `<xf numFmtId="${v.dinheiro ? 164 : 0}" fontId="${i}" fillId="${v.fundo ? i + 2 : 0}" borderId="${BORDAS.indexOf(v.borda ?? "nenhuma")}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${v.alinhar === "center" ? ' horizontal="center"' : v.borda ? ` horizontal="${v.alinhar ?? "left"}" indent="1"` : ""}/></xf>`).join("")}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

function folhaXml(folha: Folha, primeira: boolean): string {
  const canto = `${letraDaColuna(folha.presas + 1)}${folha.cabecalho + 1}`;
  const celula = ({ v, s = "normal", somaDesde }: Celula, coluna: number, linha: number) => {
    const ref = `${letraDaColuna(coluna)}${linha}`;
    const estilo = ` s="${ESTILOS.indexOf(s)}"`;
    if (v === undefined || v === "") return `<c r="${ref}"${estilo}/>`;
    if (typeof v === "string") return `<c r="${ref}"${estilo} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    const letra = letraDaColuna(coluna);
    return `<c r="${ref}"${estilo}>${somaDesde ? `<f>SUM(${letra}${somaDesde}:${letra}${linha - 1})</f>` : ""}<v>${v}</v></c>`;
  };
  const altura = (linha: number) => linha === 1 ? 24 : linha === folha.cabecalho ? 22 : 18;
  return `${CABECA}<worksheet xmlns="${NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`
    + `<sheetViews><sheetView showGridLines="0"${primeira ? ' tabSelected="1"' : ""} workbookViewId="0"><pane xSplit="${folha.presas}" ySplit="${folha.cabecalho}" topLeftCell="${canto}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="${canto}" sqref="${canto}"/></sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="18"/><cols>${folha.colunas.map((largura, i) => `<col min="${i + 1}" max="${i + 1}" width="${largura}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${folha.linhas.map((linha, i) => `<row r="${i + 1}" ht="${altura(i + 1)}" customHeight="1">${linha.map((c, j) => celula(c, j + 1, i + 1)).join("")}</row>`).join("")}</sheetData>`
    + '<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;A&amp;RPágina &amp;P de &amp;N</oddFooter></headerFooter>'
    + `<ignoredErrors><ignoredError sqref="A1:${letraDaColuna(folha.colunas.length)}${folha.linhas.length}" numberStoredAsText="1"/></ignoredErrors></worksheet>`;
}

/** Os ficheiros que vão dentro do .xlsx. */
export function partesDoLivro(folhas: Folha[]): Record<string, string> {
  const tipo = (parte: string, nome: string) => `<Override PartName="/${parte}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${nome}+xml"/>`;
  const repetidas = folhas.map((folha, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(`'${folha.nome.replace(/'/g, "''")}'!$${folha.cabecalho}:$${folha.cabecalho}`)}</definedName>`).join("");
  return {
    "[Content_Types].xml": `${CABECA}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${tipo("xl/workbook.xml", "sheet.main")}${tipo("xl/styles.xml", "styles")}${folhas.map((_, i) => tipo(`xl/worksheets/sheet${i + 1}.xml`, "worksheet")).join("")}</Types>`,
    "_rels/.rels": `${CABECA}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${CABECA}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${folhas.map((folha, i) => `<sheet name="${xml(folha.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><definedNames>${repetidas}</definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": `${CABECA}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${folhas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${folhas.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": estilosXml(),
    ...Object.fromEntries(folhas.map((folha, i) => [`xl/worksheets/sheet${i + 1}.xml`, folhaXml(folha, i === 0)])),
  };
}

export async function criarExcel(folhas: Folha[]): Promise<Uint8Array<ArrayBuffer>> {
  const { strToU8, zipSync } = await import("fflate");
  return zipSync(Object.fromEntries(Object.entries(partesDoLivro(folhas)).map(([caminho, conteudo]) => [caminho, strToU8(conteudo)]))) as Uint8Array<ArrayBuffer>;
}

export async function descarregarExcel(folhas: Folha[], ficheiro: string) {
  const conteudo = await criarExcel(folhas);
  const endereco = URL.createObjectURL(new Blob([conteudo], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const ligacao = document.createElement("a");
  ligacao.href = endereco;
  ligacao.download = ficheiro;
  ligacao.click();
  window.setTimeout(() => URL.revokeObjectURL(endereco), 1000);
}
