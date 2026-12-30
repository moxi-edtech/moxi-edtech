"use client";

import { useState } from "react";
import { normalizeAcquirerDeclaration, type AcquirerDeclaration, type AcquirerRole, type AcquirerSelection, type SavedAcquirer } from "@/lib/fiscal/providers/acquirer-selection";

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";

type Props = {
  // Parent must supply only authorized, school-scoped records. Use a key
  // containing school + student + checkout scope to discard stale local input.
  saved: readonly SavedAcquirer[];
  disabled?: boolean;
  onChange: (selection: AcquirerSelection | null) => void;
};

export function AcquirerSelectionField({ saved, disabled, onChange }: Props) {
  const [source, setSource] = useState("");
  const [role, setRole] = useState<AcquirerRole>("responsible_person");
  const [name, setName] = useState("");
  const [nif, setNif] = useState("");
  const [saveDefault, setSaveDefault] = useState(false);
  function update(nextSource: string, nextRole: AcquirerRole, nextName: string, nextNif: string, nextDefault: boolean) {
    setSource(nextSource); setRole(nextRole); setName(nextName); setNif(nextNif); setSaveDefault(nextDefault);
    const existing = saved.find(item => item.id === nextSource);
    if (existing) {
      onChange({ source: "existing", acquirerId: existing.id, role: existing.kind === "organization" ? "sponsor" : nextRole, saveDefault: nextDefault });
      return;
    }
    if (nextSource !== "person" && nextSource !== "organization") { onChange(null); return; }
    const declaration: AcquirerDeclaration = { kind: nextSource, role: nextSource === "organization" ? "sponsor" : nextRole, name: nextName, nif: nextNif };
    const valid = normalizeAcquirerDeclaration(declaration);
    onChange(valid ? { source: "manual", declaration: valid, saveDefault: nextDefault } : null);
  }
  const manual = source === "person" || source === "organization";
  const organization = source === "organization" || saved.find(item => item.id === source)?.kind === "organization";
  return (
    <fieldset disabled={disabled} className="space-y-3 rounded-xl border border-slate-200 p-3 text-sm">
      <legend className="px-1 font-semibold text-klasse-green">Emitir factura em nome de</legend>
      <label className="block space-y-1">
        <span>Adquirente fiscal</span>
        <select className={inputClass} value={source} onChange={event => update(event.target.value, "responsible_person", "", "", false)}>
          <option value="">Seleccionar adquirente</option>
          {saved.map(item => <option key={item.id} value={item.id}>{item.name} · {item.nif}</option>)}
          <option value="person">Outra pessoa</option>
          <option value="organization">Empresa ou instituição</option>
        </select>
      </label>
      {source && !organization && <label className="block space-y-1">
        <span>Responsabilidade pela despesa</span>
        <select className={inputClass} value={role} onChange={event => update(source, event.target.value as AcquirerRole, name, nif, saveDefault)}>
          <option value="responsible_person">Responsável pela despesa</option>
          <option value="self">Próprio aluno</option>
          <option value="sponsor">Patrocinador</option>
        </select>
      </label>}
      {manual && <>
        <label className="block space-y-1">
          <span>{organization ? "Denominação social" : "Nome completo"}</span>
          <input className={inputClass} value={name} maxLength={200} onChange={event => update(source, role, event.target.value, nif, saveDefault)} autoComplete="off" />
        </label>
        <label className="block space-y-1">
          <span>NIF</span>
          <input className={inputClass} value={nif} maxLength={32} onChange={event => update(source, role, name, event.target.value, saveDefault)} autoComplete="off" />
        </label>
      </>}
      {source && <label className="flex items-start gap-2">
        <input type="checkbox" checked={saveDefault} onChange={event => update(source, role, name, nif, event.target.checked)} className="mt-0.5 accent-klasse-gold" />
        <span>Guardar como adquirente habitual do aluno</span>
      </label>}
    </fieldset>
  );
}
