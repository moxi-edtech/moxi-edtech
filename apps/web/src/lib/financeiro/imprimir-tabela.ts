import { klasseColors } from "@moxi/design-tokens";

type Documento = { titulo: string; subtitulo: string; colunas: readonly string[]; linhas: string[][]; numericas: number };

const VERDE = klasseColors.green.DEFAULT;
const DOURADO = klasseColors.gold.DEFAULT;

const ESTILO = "@page{size:A4;margin:15mm}body{font:12px system-ui,sans-serif;color:black}h1{font-size:18px;margin:0}p{margin:4px 0 16px}"
  + `h1,th{color:${VERDE}}thead th{border-bottom:2px solid ${DOURADO}}`
  + "table{width:100%;border-collapse:collapse}th,td{padding:6px 4px;border-bottom:1px solid silver;text-align:left}"
  + ".n{text-align:right;font-variant-numeric:tabular-nums}tr:last-child td{font-weight:700}thead{display:table-header-group}tr{break-inside:avoid}";

/** Imprime só a tabela, num documento à parte. O texto entra por textContent, nunca como HTML. */
export function imprimirTabela({ titulo, subtitulo, colunas, linhas, numericas }: Documento) {
  const moldura = document.createElement("iframe");
  moldura.setAttribute("aria-hidden", "true");
  moldura.title = titulo;
  moldura.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(moldura);
  const doc = moldura.contentDocument;
  const janela = moldura.contentWindow;
  if (!doc || !janela) { moldura.remove(); throw new Error("Não foi possível imprimir."); }
  doc.title = titulo;
  const novo = (tag: string, texto?: string, pai: HTMLElement = doc.body) => {
    const elemento = doc.createElement(tag);
    if (texto !== undefined) elemento.textContent = texto;
    pai.appendChild(elemento);
    return elemento;
  };
  novo("style", ESTILO, doc.head);
  novo("h1", titulo);
  novo("p", subtitulo);
  const tabela = novo("table");
  const linha = (pai: HTMLElement, tag: "th" | "td", valores: readonly string[]) => {
    const tr = novo("tr", undefined, pai);
    valores.forEach((valor, i) => { if (i >= valores.length - numericas) novo(tag, valor, tr).className = "n"; else novo(tag, valor, tr); });
  };
  linha(novo("thead", undefined, tabela), "th", colunas);
  const corpo = novo("tbody", undefined, tabela);
  for (const valores of linhas) linha(corpo, "td", valores);
  janela.addEventListener("afterprint", () => window.setTimeout(() => moldura.remove(), 0));
  janela.focus();
  janela.print();
}
