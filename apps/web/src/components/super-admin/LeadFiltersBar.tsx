"use client";
import { useState } from "react";
import { leadOrigins, PROVINCE_NAMES, schoolTypes, type LeadFilters } from "@/lib/crm/lead-filters";

const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
const button = "inline-flex items-center justify-center rounded-xl border border-border bg-card px-3 py-2 text-sm disabled:opacity-50";

export default function LeadFiltersBar({ value, onChange }: { value: LeadFilters; onChange: (next: LeadFilters) => void }) {
  const [campaign, setCampaign] = useState(value.campanha ?? "");
  const set = (key: keyof LeadFilters, next: string) => onChange({ ...value, [key]: next || undefined });
  const applyCampaign = () => { if (campaign.trim() !== (value.campanha ?? "")) set("campanha", campaign.trim()); };
  const select = (key: "segmento" | "provincia" | "origem", label: string, all: string, options: Array<[string, string]>) =>
    <label className="space-y-1 text-xs text-muted-foreground">{label}<select className={field} value={value[key] ?? ""} onChange={e => set(key, e.target.value)}><option value="">{all}</option>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>;
  return <form role="search" aria-label="Filtrar escolas" className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-5" onSubmit={e => { e.preventDefault(); applyCampaign(); }}>
    {select("segmento", "Tipo de escola", "Todos", Object.entries(schoolTypes))}
    {select("provincia", "Província", "Todas", PROVINCE_NAMES.map(name => [name, name]))}
    {select("origem", "Origem", "Todas", Object.entries(leadOrigins))}
    <label className="space-y-1 text-xs text-muted-foreground">Campanha (nome ou ID exacto)<input className={field} value={campaign} maxLength={256} onChange={e => setCampaign(e.target.value)} onBlur={applyCampaign} /></label>
    <button type="button" className={button} disabled={!campaign && !Object.values(value).some(Boolean)} onClick={() => { setCampaign(""); onChange({}); }}>Limpar filtros</button>
  </form>;
}
