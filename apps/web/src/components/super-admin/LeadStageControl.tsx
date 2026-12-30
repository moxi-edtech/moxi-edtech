import { ArrowRight } from "lucide-react";
import { commercialStages } from "@/lib/crm/commercial-labels";

type Stage = keyof typeof commercialStages;
// "Adesão confirmada" exige as condições comerciais e continua na ficha.
const movable = (Object.keys(commercialStages) as Stage[]).filter(stage => stage !== "ganho");
const next: Partial<Record<Stage, Stage>> = { prospeccao: "contacto", contacto: "apresentacao", apresentacao: "negociacao" };

export default function LeadStageControl({ school, stage, disabled, onMove }: { school: string; stage: Stage; disabled: boolean; onMove: (stage: Stage) => void }) {
  const following = next[stage];
  return <div className="flex flex-wrap items-center gap-2">
    {following && <button type="button" disabled={disabled} onClick={() => onMove(following)} className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{commercialStages[following]}<ArrowRight size={16} /></button>}
    <select aria-label={`Etapa de ${school}`} value={stage} disabled={disabled} onChange={event => onMove(event.target.value as Stage)} className="min-w-0 max-w-full rounded-xl border border-border bg-background px-3 py-2 text-sm disabled:opacity-50">
      {movable.map(value => <option key={value} value={value}>{commercialStages[value]}</option>)}
    </select>
  </div>;
}
