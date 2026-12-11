"use client";
import { angolanPhoneInput, formatAngolanPhone } from "@/lib/phone/angola";

export function AngolanPhoneInput({ value, onChange, disabled }: {
  value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium text-foreground">Telefone</span>
      <div className="flex items-center rounded-xl border border-border bg-background focus-within:border-klasse-gold focus-within:ring-4 focus-within:ring-klasse-gold/20">
        <span className="shrink-0 border-r border-border px-3 py-2.5 text-muted-foreground" aria-hidden="true">🇦🇴 +244</span>
        <input type="tel" inputMode="tel" autoComplete="tel-national" placeholder="923 456 789"
          value={formatAngolanPhone(value)} onChange={event => onChange(angolanPhoneInput(event.target.value))}
          disabled={disabled} className="min-w-0 flex-1 rounded-r-xl bg-transparent px-3 py-2.5 outline-none disabled:opacity-50" />
      </div>
    </label>
  );
}
