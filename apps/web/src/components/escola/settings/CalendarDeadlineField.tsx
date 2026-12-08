"use client";
import { fromLuandaDeadline,toLuandaDeadline } from "@/lib/academico/calendar-deadline-client";
export function CalendarDeadlineField({ value, onChange, disabled }: {value?:string|null; onChange:(value:string|null)=>void;disabled?:boolean}) {
  return <label className="block space-y-1 text-xs font-medium">Prazo de lançamento de notas (Luanda)
    <input type="datetime-local" className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20 focus:border-klasse-gold" value={toLuandaDeadline(value)} disabled={disabled}
      onChange={e=>onChange(fromLuandaDeadline(e.target.value))}/>
  </label>;
}
