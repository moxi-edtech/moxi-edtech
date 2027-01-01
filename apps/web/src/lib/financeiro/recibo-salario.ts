import { rgb, type PDFFont } from "pdf-lib";
import { funcaoDe } from "./funcionarios";
import { nomeDoMes } from "./propinas-mes";
import { METODOS_SAIDA } from "./saidas";
import { createInstitutionalPdf, type InstitutionalPdfOptions } from "../pdf/documentTemplate";

/** O salário (`tipo`, `valor`) é o que estava definido quando se pagou. */
export type ReciboSalario = {
  id: string; nome: string; funcao: string | null; papel: string | null; pago: number; horas: number | null; dia: string; metodo: string;
  tipo: "mes" | "hora" | null; valor: number | null;
};

const kz = (valor: number) => `${new Intl.NumberFormat("pt-AO", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valor)} Kz`;
// As fontes do PDF não têm todos os caracteres; um nome raro não pode impedir o recibo.
const seguro = (texto: string) => texto.replace(/[\u00A0\u202F]/g, " ").replace(/[^\x20-\x7E\xA1-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, "?");

export function linhasDoRecibo(recibo: ReciboSalario, mes: string): [string, string][] {
  const funcao = funcaoDe(recibo);
  return [
    ["Funcionário", recibo.nome],
    ...(funcao ? [["Função", funcao] as [string, string]] : []),
    ["Mês", nomeDoMes(mes)],
    ...(recibo.valor !== null ? [["Salário", `${kz(recibo.valor)} ${recibo.tipo === "hora" ? "por hora" : "por mês"}`] as [string, string]] : []),
    ...(recibo.horas !== null ? [["Horas", new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 }).format(recibo.horas)] as [string, string]] : []),
    ["Pago com", METODOS_SAIDA.find((item) => item.id === recibo.metodo)?.label ?? recibo.metodo],
    ["Data do pagamento", recibo.dia.split("-").reverse().join("/")],
  ];
}

function quebrar(texto: string, largura: number, fonte: PDFFont, tamanho: number) {
  const linhas = [""];
  for (const letra of seguro(texto)) {
    const actual = linhas[linhas.length - 1]!;
    if (fonte.widthOfTextAtSize(actual + letra, tamanho) <= largura) { linhas[linhas.length - 1] = actual + letra; continue; }
    const espaco = actual.lastIndexOf(" ");
    if (espaco > 0) { linhas[linhas.length - 1] = actual.slice(0, espaco); linhas.push(actual.slice(espaco + 1) + letra); } else linhas.push(letra);
  }
  return linhas;
}

/** Uma página por pessoa, com o cabeçalho da escola em todas. */
export async function pdfRecibosSalario({ recibos, mes, escola }: { recibos: ReciboSalario[]; mes: string; escola: InstitutionalPdfOptions["school"] }) {
  return createInstitutionalPdf({
    title: "Recibo de salário",
    school: escola,
    repeatFullHeader: true,
    content: async ({ page, pdfDoc, width, height, margin, contentStartY, font, boldFont }) => {
      const cinza = rgb(0.392, 0.455, 0.545);
      const tinta = rgb(0.059, 0.09, 0.165);
      const linha = rgb(0.796, 0.835, 0.882);
      recibos.forEach((recibo, indice) => {
        const folha = indice ? pdfDoc.addPage([width, height]) : page;
        let y = contentStartY - 16;
        for (const [rotulo, valor] of linhasDoRecibo(recibo, mes)) {
          folha.drawText(rotulo, { x: margin, y, size: 10, font, color: cinza });
          for (const parte of quebrar(valor, width - 2 * margin - 140, boldFont, 11)) {
            folha.drawText(parte, { x: margin + 140, y, size: 11, font: boldFont, color: tinta });
            y -= 15;
          }
          y -= 9;
        }
        folha.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, thickness: 0.75, color: linha });
        y -= 30;
        const total = seguro(kz(recibo.pago));
        folha.drawText("Valor recebido", { x: margin, y, size: 12, font: boldFont, color: tinta });
        folha.drawText(total, { x: width - margin - boldFont.widthOfTextAtSize(total, 18), y: y - 2, size: 18, font: boldFont, color: tinta });
        y -= 90;
        const meia = (width - 2 * margin - 40) / 2;
        for (const [coluna, quem] of ["Pela escola", "O funcionário"].entries()) {
          const x = margin + coluna * (meia + 40);
          folha.drawLine({ start: { x, y }, end: { x: x + meia, y }, thickness: 0.75, color: cinza });
          folha.drawText(quem, { x: x + (meia - font.widthOfTextAtSize(quem, 9)) / 2, y: y - 14, size: 9, font, color: cinza });
        }
      });
    },
  });
}
