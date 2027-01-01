import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage } from "pdf-lib";
import { funcaoDe, TAXA_INSS } from "./funcionarios";
import { nomeDoMes } from "./propinas-mes";
import { METODOS_SAIDA } from "./saidas";
import { ASSINATURA_PLATAFORMA } from "../pdf/rodapeDocumento";
import { safeLogoData } from "../provas/branding";

/** `tipo` e `valor` são o salário definido quando se pagou; `salario` é o que contou nesse mês; `pago` é o que a pessoa recebeu. */
export type ReciboSalario = {
  id: string; nome: string; funcao: string | null; papel: string | null; nif: string | null; inss: string | null;
  tipo: "mes" | "hora" | null; valor: number | null; horas: number | null; dias: number; dia: string; metodo: string;
  salario: number; alimentacao: number; transporte: number; seguranca_social: number; imposto: number; pago: number;
};
export type EscolaDoRecibo = { nome: string; nif?: string | null; endereco?: string | null; logo?: string | null };

const numero = (valor: number, casas = 2) => new Intl.NumberFormat("pt-AO", { minimumFractionDigits: casas, maximumFractionDigits: 2 }).format(valor);
const somar = (...valores: number[]) => valores.reduce((total, valor) => total + Math.round(valor * 100), 0) / 100;
// As fontes do PDF não têm todos os caracteres; um nome raro não pode impedir o recibo.
const seguro = (texto: string) => texto.replace(/[\u00A0\u202F]/g, " ").replace(/\u2212/g, "-").replace(/[^\x20-\x7E\xA1-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, "?");

type Linha = { texto: string; valor: number };
export function contasDoRecibo(recibo: ReciboSalario): { ganhos: Linha[]; descontos: Linha[]; ganho: number; descontado: number } {
  const dias = `${recibo.dias} ${recibo.dias === 1 ? "dia" : "dias"}`;
  const ganhos = [
    { texto: recibo.horas !== null ? `Salário (${numero(recibo.horas, 0)} horas)` : "Salário", valor: recibo.salario },
    { texto: `Subsídio de alimentação (${dias})`, valor: recibo.alimentacao },
    { texto: `Subsídio de transporte (${dias})`, valor: recibo.transporte },
  ].filter((linha) => linha.valor > 0);
  const descontos = [
    { texto: `Segurança Social (${TAXA_INSS}%)`, valor: recibo.seguranca_social },
    { texto: "Imposto sobre o rendimento", valor: recibo.imposto },
  ].filter((linha) => linha.valor > 0);
  return { ganhos, descontos, ganho: somar(...ganhos.map((linha) => linha.valor)), descontado: somar(...descontos.map((linha) => linha.valor)) };
}

export function dadosDoRecibo(recibo: ReciboSalario, mes: string): [string, string][] {
  const dados: [string, string | null][] = [
    ["Funcionário", recibo.nome],
    ["Mês", nomeDoMes(mes)],
    ["Função", funcaoDe(recibo)],
    ["Data do pagamento", recibo.dia.split("-").reverse().join("/")],
    ["N.º Segurança Social", recibo.inss],
    ["Pago com", METODOS_SAIDA.find((item) => item.id === recibo.metodo)?.label ?? recibo.metodo],
    ["NIF", recibo.nif],
    ["Salário definido", recibo.valor === null ? null : `${numero(recibo.valor)} Kz ${recibo.tipo === "hora" ? "por hora" : "por mês"}`],
  ];
  return dados.filter((linha): linha is [string, string] => Boolean(linha[1]));
}

/** Uma folha por pessoa, com o original em cima e o duplicado em baixo. */
export async function pdfRecibosSalario({ recibos, mes, escola }: { recibos: ReciboSalario[]; mes: string; escola: EscolaDoRecibo }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Recibo de salário");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const forte = await pdf.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  try {
    const dados = safeLogoData(escola.logo);
    logo = !dados ? null : dados.startsWith("data:image/png;") ? await pdf.embedPng(dados) : dados.startsWith("data:image/jpeg;") ? await pdf.embedJpg(dados) : null;
  } catch { /* Sem logótipo, o recibo sai na mesma com o nome da escola. */ }
  const verde = rgb(0.1216, 0.4196, 0.2314), tinta = rgb(0.059, 0.09, 0.165), cinza = rgb(0.392, 0.455, 0.545), traco = rgb(0.796, 0.835, 0.882);
  const [largura, altura, margem] = [595.28, 841.89, 40];
  const direita = largura - margem;

  for (const recibo of recibos) {
    const folha = pdf.addPage([largura, altura]);
    const caber = (texto: string, espaco: number, fonte: PDFFont, tamanho: number) => {
      let certo = seguro(texto);
      if (fonte.widthOfTextAtSize(certo, tamanho) <= espaco) return certo;
      while (certo.length > 1 && fonte.widthOfTextAtSize(`${certo}...`, tamanho) > espaco) certo = certo.slice(0, -1);
      return `${certo.trimEnd()}...`;
    };
    const escrever = (texto: string, x: number, y: number, { espaco = largura, fonte = normal, tamanho = 9, cor = tinta, aDireita = false } = {}) => {
      const certo = caber(texto, espaco, fonte, tamanho);
      folha.drawText(certo, { x: aDireita ? x - fonte.widthOfTextAtSize(certo, tamanho) : x, y, size: tamanho, font: fonte, color: cor });
    };
    const regua = (y: number, x = margem, ate = direita, grossura = 0.5, cor = traco) => folha.drawLine({ start: { x, y }, end: { x: ate, y }, thickness: grossura, color: cor });
    const dados = dadosDoRecibo(recibo, mes);
    const { ganhos, descontos, ganho, descontado } = contasDoRecibo(recibo);

    for (const [posicao, via] of ["Original", "Duplicado"].entries()) {
      let y = altura - posicao * (altura / 2) - 46;
      let x = margem;
      if (logo) {
        const medida = logo.scale(Math.min(34 / logo.height, 70 / logo.width));
        folha.drawImage(logo, { x, y: y - 20, width: medida.width, height: medida.height });
        x += medida.width + 10;
      }
      const espacoEscola = direita - 150 - x;
      escrever(escola.nome, x, y, { espaco: espacoEscola, fonte: forte, tamanho: 11 });
      escrever([escola.nif && `NIF ${escola.nif}`, escola.endereco].filter(Boolean).join(" • "), x, y - 13, { espaco: espacoEscola, tamanho: 8, cor: cinza });
      escrever("Recibo de salário", direita, y, { fonte: forte, tamanho: 13, aDireita: true });
      escrever(via, direita, y - 13, { tamanho: 8, cor: cinza, aDireita: true });
      y -= 28;
      regua(y, margem, direita, 1.2, verde);
      y -= 16;

      const metade = (direita - margem) / 2;
      dados.forEach(([rotulo, valor], indice) => {
        const coluna = margem + (indice % 2) * metade;
        const linha = y - Math.floor(indice / 2) * 14;
        escrever(rotulo, coluna, linha, { tamanho: 8, cor: cinza });
        escrever(valor, coluna + 92, linha, { espaco: metade - 100, fonte: forte });
      });
      y -= Math.ceil(dados.length / 2) * 14 + 8;

      const colunaDesconto = direita, colunaGanho = direita - 110;
      escrever("Descrição", margem, y, { fonte: forte, tamanho: 8 });
      escrever("Ganhos (Kz)", colunaGanho, y, { fonte: forte, tamanho: 8, aDireita: true });
      escrever("Descontos (Kz)", colunaDesconto, y, { fonte: forte, tamanho: 8, aDireita: true });
      regua(y -= 5);
      for (const linha of ganhos) { escrever(linha.texto, margem, y -= 13); escrever(numero(linha.valor), colunaGanho, y, { aDireita: true }); }
      for (const linha of descontos) { escrever(linha.texto, margem, y -= 13); escrever(numero(linha.valor), colunaDesconto, y, { aDireita: true }); }
      regua(y -= 6);
      escrever("Total", margem, y -= 12, { fonte: forte });
      escrever(numero(ganho), colunaGanho, y, { fonte: forte, aDireita: true });
      escrever(numero(descontado), colunaDesconto, y, { fonte: forte, aDireita: true });
      escrever("Total recebido", margem, y -= 26, { fonte: forte, tamanho: 11 });
      escrever(`${numero(recibo.pago)} Kz`, direita, y, { fonte: forte, tamanho: 15, aDireita: true });

      const assinatura = altura - posicao * (altura / 2) - 374;
      for (const [coluna, quem] of ["Pela escola", "O funcionário"].entries()) {
        const inicio = margem + coluna * (metade + 10);
        regua(assinatura, inicio, inicio + metade - 10, 0.75, cinza);
        escrever(quem, inicio, assinatura - 11, { tamanho: 8, cor: cinza });
      }
      escrever(ASSINATURA_PLATAFORMA, direita, assinatura - 30, { tamanho: 6, cor: cinza, aDireita: true });
    }
    folha.drawLine({ start: { x: 0, y: altura / 2 }, end: { x: largura, y: altura / 2 }, thickness: 0.5, color: traco, dashArray: [4, 4] });
  }
  return pdf.save();
}
