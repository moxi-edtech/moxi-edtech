"use client";

/**
 * Seletor partilhado do dia de vencimento (1–28), sem dia pré-seleccionado.
 * Usado pelo onboarding; o preçário canónico (PropinasPrecosClient) deve
 * adoptá-lo quando a branch dele estiver livre, em vez de duplicar o select.
 */
export default function DueDaySelect({
  id,
  label,
  value,
  onChange,
  help,
  error,
  disabled,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (day: number | null) => void;
  help?: string;
  error?: string | null;
  disabled?: boolean;
}) {
  const helpId = help ? `${id}-ajuda` : undefined;
  const errorId = error ? `${id}-erro` : undefined;
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground"
      >
        {label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={[helpId, errorId].filter(Boolean).join(" ") || undefined}
        onChange={(event) => onChange(event.target.value === "" ? null : Number(event.target.value))}
        className="min-h-11 w-full rounded-xl border border-border bg-background px-4 py-2.5 text-sm font-bold text-foreground outline-none transition-all focus:border-klasse-gold focus:ring-1 focus:ring-klasse-gold focus-visible:ring-4 focus-visible:ring-klasse-gold/30 disabled:opacity-50"
      >
        <option value="">Seleccione o dia</option>
        {Array.from({ length: 28 }, (_, index) => index + 1).map((dia) => (
          <option key={dia} value={dia}>
            Dia {dia} de cada mês
          </option>
        ))}
      </select>
      {help && (
        <p id={helpId} className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-2 text-[11px] font-semibold leading-relaxed text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
