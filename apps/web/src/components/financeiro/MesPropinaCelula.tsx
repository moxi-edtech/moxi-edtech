import { Check, Minus } from "lucide-react";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";
import type { MesPropina } from "@/lib/financeiro/propinas-aluno-mes";
import { formatKwanza } from "@/lib/formatters";

const MARCA = "mx-auto flex size-6 items-center justify-center rounded-lg";

/** Um mês de um aluno: pago, em atraso, por vencer ou isento. */
export function MesPropinaCelula({ mes, propina }: { mes: string; propina?: MesPropina }) {
  if (!propina) return <td className="px-1 py-3 text-center text-muted-foreground"><span aria-hidden="true">–</span><span className="sr-only">Sem propina</span></td>;
  const { estado, pago, falta } = propina;
  const parcial = pago > 0 && falta > 0;
  const texto = estado === "pago" ? `Pago, ${formatKwanza(pago)}`
    : estado === "isento" ? "Isento"
    : `${estado === "atraso" ? "Em atraso" : "Por vencer"}, ${parcial ? "falta " : ""}${formatKwanza(falta)}`;
  return (
    <td className="px-1 py-3 text-center" title={`${nomeDoMes(mes)}: ${texto}`}>
      <span className="sr-only">{texto}</span>
      <Marca estado={estado} parcial={parcial} />
    </td>
  );
}

function Marca({ estado, parcial = false }: { estado: MesPropina["estado"]; parcial?: boolean }) {
  if (estado === "pago") return <span aria-hidden="true" className={`${MARCA} bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300`}><Check className="size-4" /></span>;
  if (estado === "atraso") return <span aria-hidden="true" className={`${MARCA} bg-destructive/10 font-bold text-destructive`}>{parcial ? "½" : "!"}</span>;
  if (estado === "isento") return <span aria-hidden="true" className={`${MARCA} text-muted-foreground`}><Minus className="size-4" /></span>;
  return <span aria-hidden="true" className={`${MARCA} border border-border text-xs text-muted-foreground`}>{parcial ? "½" : ""}</span>;
}

export function LegendaMeses({ parcial, isento }: { parcial: boolean; isento: boolean }) {
  return (
    <div aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-2 px-6 py-3 text-xs text-muted-foreground [&>span]:flex [&>span]:items-center [&>span]:gap-1.5">
      <span><Marca estado="pago" /> Pago</span>
      <span><Marca estado="atraso" /> Em atraso</span>
      <span><Marca estado="aberto" /> Por vencer</span>
      {parcial && <span>½ Pago em parte</span>}
      {isento && <span><Marca estado="isento" /> Isento</span>}
    </div>
  );
}
