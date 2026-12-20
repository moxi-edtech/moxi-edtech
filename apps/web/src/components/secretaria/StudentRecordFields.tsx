"use client";

import type { StudentRecordField, StudentRecordForm } from "@/lib/student-records/contract";

const fields: { key: StudentRecordField; label: string; type: "date" | "text" }[] = [
  { key: "documento_data_emissao", label: "Data de emissão do documento", type: "date" },
  { key: "documento_data_validade", label: "Validade do documento", type: "date" },
  { key: "documento_local_emissao", label: "Local de emissão do documento", type: "text" },
  { key: "encarregado_profissao", label: "Profissão do encarregado", type: "text" },
];

export function StudentRecordFields({ value, onChange, disabled = false }: {
  value: StudentRecordForm;
  onChange?: (field: StudentRecordField, value: string) => void;
  disabled?: boolean;
}) {
  if (!onChange) return (
    <dl className="grid gap-3 md:grid-cols-2">
      {fields.map(field => (
        <div key={field.key}>
          <dt className="mb-1 text-xs text-muted-foreground">{field.label}</dt>
          <dd className="break-words text-sm font-medium text-foreground">
            {value[field.key] ? (field.type === "date" ? value[field.key].split("-").reverse().join("/") : value[field.key]) : "Não preenchido"}
          </dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {fields.map(field => (
        <label key={field.key} className="space-y-1.5">
          <span className="block text-xs font-semibold text-foreground">{field.label}</span>
          <input
            type={field.type}
            value={value[field.key]}
            onChange={event => onChange(field.key, event.target.value)}
            disabled={disabled}
            maxLength={field.type === "text" ? 120 : undefined}
            min={field.type === "date" ? "1900-01-01" : undefined}
            className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-60"
          />
        </label>
      ))}
    </div>
  );
}
