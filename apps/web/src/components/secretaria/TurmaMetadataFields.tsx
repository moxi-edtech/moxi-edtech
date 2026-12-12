"use client";
const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
export function TurmaMetadataField({
  name,
  label,
  value,
  onChange,
  type = "text",
  disabled = false,
  max,
}: {
  name: string;
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: "text" | "number";
  disabled?: boolean;
  max?: number;
}) {
  return (
    <label className="block space-y-1 text-sm font-medium">
      <span>{label}</span>
      <input
        name={name}
        aria-label={label}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={name !== "sala"}
        maxLength={type === "text" ? 120 : undefined}
        min={type === "number" ? 1 : undefined}
        max={max}
        disabled={disabled}
        className={field}
      />
    </label>
  );
}
