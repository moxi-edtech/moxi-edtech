import { CheckCircle2, Clock, Circle, AlertCircle } from "lucide-react";
import { buildDocumentProgress, type DocumentProgressInput } from "@/lib/financeiro/receiving-experience";
const dateFormatter = new Intl.DateTimeFormat("pt-AO", {timeZone:"Africa/Luanda",dateStyle:"short",timeStyle:"short"});

export function DocumentProgressTimeline({input}:{input:DocumentProgressInput}) {
  const steps=buildDocumentProgress(input);
  if(!steps.length)return null;
  return <section aria-label="Acompanhamento do pedido" className="rounded-xl border border-border bg-card p-3">
    <h3 className="mb-3 text-sm font-semibold text-primary">Acompanhamento do pedido</h3>
    <ol className="space-y-3">
      {steps.map(step=>{
        const Icon=step.state==="complete"?CheckCircle2:step.state==="current"?Clock:step.state==="error"?AlertCircle:Circle;
        const tone=step.state==="complete"?"text-primary":step.state==="current"?"text-foreground":step.state==="error"?"text-destructive":"text-muted-foreground";
        return <li key={step.id} className="flex items-start gap-3 text-sm" aria-current={step.state==="current"?"step":undefined}>
          <Icon aria-hidden className={"mt-0.5 h-5 w-5 shrink-0 "+tone}/>
          <div className="min-w-0"><p className={"break-words font-medium "+tone}>{step.label}</p>
            <span className="sr-only">{step.state==="complete"?"Concluído":step.state==="current"?"Em curso":step.state==="error"?"Não concluído":"Por concluir"}</span>
            {step.at && <time dateTime={step.at} className="block text-xs text-muted-foreground">{dateFormatter.format(new Date(step.at))}</time>}
          </div>
        </li>;
      })}
    </ol>
  </section>;
}
