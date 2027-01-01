"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarCheck, Check } from "lucide-react";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { createClient } from "@/lib/supabaseClient";

type Overview = { active_year: number | null; options: { ano_base: number; released: boolean }[] };

export default function AcademicYearReleaseSettings({ schoolId }: { schoolId: string }) {
  const db = useMemo(() => createClient(), []);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setOverview(null); setYear(null); setReason(""); setError("");
    void (async () => {
      const { data, error } = await (db as any).rpc("academic_year_release_overview", { p_escola_id: schoolId });
      if (!current) return;
      if (error || !data) { setError("Não foi possível consultar a autorização do ano lectivo."); return; }
      setOverview(data);
      setYear(data.options[0]?.ano_base ?? null);
    })().catch(() => { if (current) setError("Não foi possível consultar a autorização do ano lectivo."); });
    return () => { current = false; };
  }, [db, schoolId]);
  useWorkspaceGuard("academic-year-release", busy, reason.trim().length > 0);
  const selected = overview?.options.find(option => option.ano_base === year);
  async function release() {
    if (!selected || selected.released || busy || reason.trim().length < 5) return;
    setBusy(true); setError("");
    try {
      const { data, error } = await (db as any).rpc("release_academic_year_transition", {
        p_escola_id: schoolId, p_ano_base: selected.ano_base, p_reason: reason.trim(),
      });
      if (error || data?.ok !== true) throw new Error(error?.message || "Autorização não confirmada.");
      setOverview(current => current ? { ...current, options: current.options.map(option =>
        option.ano_base === selected.ano_base ? { ...option, released: true } : option) } : current);
      setReason("");
    } catch {
      setError("Não foi possível autorizar o ano lectivo. Confirme o calendário publicado e actualize a página.");
    } finally { setBusy(false); }
  }
  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center gap-2">
        <CalendarCheck className="h-5 w-5 text-klasse-green" />
        <h2 className="text-base font-semibold text-foreground">Ano lectivo</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Autorize a preparação e a virada de um calendário oficial. A escola continua responsável pelas validações académicas.
      </p>
      {overview && <p className="text-sm font-medium text-foreground">
        {overview.active_year ? `Activo: ${overview.active_year}/${overview.active_year + 1}` : "Sem ano lectivo activo"}
      </p>}
      {!overview && !error && <p className="text-sm text-muted-foreground" role="status">A consultar…</p>}
      {overview && !overview.options.length && <p className="text-sm text-muted-foreground">Nenhum ano de destino publicado e elegível.</p>}
      {overview && overview.options.length > 0 && (
        <div className="space-y-3">
          <label className="block text-sm font-medium" htmlFor="academic-release-year">Ano de destino</label>
          <select id="academic-release-year" className="w-full max-w-xs rounded-xl border-border bg-card text-sm" value={year ?? ""} disabled={busy} onChange={e => { setYear(Number(e.target.value)); setReason(""); }}>
            {overview.options.map(option => <option key={option.ano_base} value={option.ano_base}>{option.ano_base}/{option.ano_base + 1}</option>)}
          </select>
          {selected?.released ? (
            <p className="flex items-center gap-2 text-sm font-medium text-klasse-green" role="status"><Check className="h-4 w-4" /> Autorizado pelo KLASSE</p>
          ) : (
            <>
              <label className="block text-sm font-medium" htmlFor="academic-release-reason">Motivo da autorização</label>
              <textarea id="academic-release-reason" className="w-full rounded-xl border-border bg-card text-sm" rows={2} maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
              <button type="button" className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-50" disabled={busy || reason.trim().length < 5 || !selected} onClick={release}>
                <Check className="h-4 w-4" /> {busy ? "A autorizar…" : "Autorizar preparação e virada"}
              </button>
            </>
          )}
        </div>
      )}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </section>
  );
}
