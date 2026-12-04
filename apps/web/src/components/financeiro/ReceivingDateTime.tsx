import { receivingDateTime } from "@/lib/financeiro/manual-history";
export function ReceivingDateTime({value}:{value:string|null|undefined}) {
  const parts=receivingDateTime(value);
  if(!parts)return <span className="text-xs text-muted-foreground">Não registado</span>;
  return <time dateTime={value!} className="inline-flex flex-col tabular-nums"><span className="whitespace-nowrap font-medium text-foreground">{parts.date}</span><span className="text-xs text-muted-foreground">{parts.time}</span></time>;
}
