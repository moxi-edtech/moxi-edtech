"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import type { FinanceModel, SchoolSector } from "@/lib/school-profile/types";

type Profile = { id: string; schoolSector: SchoolSector; financeModel: FinanceModel; emolumentsAuthorized: boolean };
type Choice = "tuition" | "services" | "none";

const choiceOf = (profile: Profile | null): Choice | "" => !profile ? ""
  : profile.financeModel === "tuition" ? "tuition"
  : profile.financeModel === "budget" && !profile.emolumentsAuthorized ? "none" : "services";

/** The stored model is kept when it already means the same thing, so opening and saving never rewrites it. */
function modelFor(sector: SchoolSector, choice: Choice, saved: Profile | null): { financeModel: FinanceModel; emolumentsAuthorized: boolean } {
  if (saved && saved.schoolSector === sector && choiceOf(saved) === choice) {
    return { financeModel: saved.financeModel, emolumentsAuthorized: saved.emolumentsAuthorized };
  }
  if (choice === "tuition") return { financeModel: "tuition", emolumentsAuthorized: false };
  if (choice === "none") return { financeModel: "budget", emolumentsAuthorized: false };
  return sector === "public"
    ? { financeModel: "budget", emolumentsAuthorized: true }
    : { financeModel: "emoluments_only", emolumentsAuthorized: false };
}

const sectors: Array<{ value: SchoolSector; label: string }> = [
  { value: "private", label: "Privada" },
  { value: "public", label: "Pública" },
];
const choices: Array<{ value: Choice; label: string; detail: string }> = [
  { value: "tuition", label: "Mensalidades e serviços", detail: "Propinas mensais, matrícula e documentos." },
  { value: "services", label: "Só serviços pontuais", detail: "Matrícula, documentos e outros emolumentos. Sem mensalidades." },
  { value: "none", label: "Não cobra aos alunos", detail: "Matrícula e rematrícula sem pagamento." },
];
const option = "flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-klasse-gold has-[:checked]:bg-klasse-gold/10 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-klasse-gold/20 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

export default function SchoolOperatingProfileSettings({ schoolId }: { schoolId: string }) {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<Profile | null>(null);
  const [canAuthorize, setCanAuthorize] = useState(false);
  const [sector, setSector] = useState<SchoolSector | "">("");
  const [choice, setChoice] = useState<Choice | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const url = `/api/super-admin/escolas/${schoolId}/operating-profile`;
  const changed = sector !== (saved?.schoolSector ?? "") || choice !== choiceOf(saved);
  useWorkspaceGuard("institutional-profile", busy, loaded && (changed || !!reason.trim()));

  function apply(profile: Profile | null) {
    setSaved(profile);
    setSector(profile?.schoolSector ?? "");
    setChoice(choiceOf(profile));
    setReason("");
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error();
        if (controller.signal.aborted) return;
        apply(result.profile);
        setCanAuthorize(result.canAuthorizeEmoluments === true);
        setLoaded(true);
      } catch {
        if (!controller.signal.aborted) setError("Não foi possível carregar o perfil.");
      }
    })();
    return () => controller.abort();
  }, [url, revision]);

  function pickSector(value: SchoolSector) {
    setSector(value);
    if (value === "public" && choice === "tuition") setChoice("");
    setNotice(""); setError("");
  }

  async function save() {
    if (!sector || !choice || !changed || reason.trim().length < 3 || lock.current) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: saved?.id ?? null, schoolSector: sector, ...modelFor(sector, choice, saved), reason }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error ?? "Não foi possível guardar o perfil. Tente novamente.");
      apply(result.profile);
      setNotice("Perfil guardado.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível guardar o perfil. Tente novamente.");
    } finally {
      lock.current = false; setBusy(false);
    }
  }

  const reload = <button type="button" className="underline" onClick={() => { setError(""); setLoaded(false); setRevision((value) => value + 1); }}>{loaded ? "Actualizar" : "Tentar novamente"}</button>;
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      <h2 className="text-base font-semibold text-foreground">Perfil da escola</h2>
      {error && <p role="alert" className="text-sm text-destructive">{error} {reload}</p>}
      {notice && <p role="status" className="text-sm text-klasse-green">{notice}</p>}
      {!loaded && !error && <p role="status" className="text-sm text-muted-foreground">A carregar…</p>}
      {loaded && <>
        {!saved && <p className="text-sm text-muted-foreground">Por definir</p>}
        <fieldset disabled={busy} className="space-y-2">
          <legend className="text-sm font-medium text-foreground">Tipo de escola</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {sectors.map((item) => <label key={item.value} className={`${option} border-border`}>
              <input type="radio" className="mt-0.5 accent-klasse-gold" name={`sector-${schoolId}`} checked={sector === item.value} onChange={() => pickSector(item.value)} />
              <span className="font-medium text-foreground">{item.label}</span>
            </label>)}
          </div>
        </fieldset>
        <fieldset disabled={busy || !sector} className="space-y-2">
          <legend className="text-sm font-medium text-foreground">O que a escola cobra</legend>
          <div className="grid gap-2 md:grid-cols-3">
            {choices.filter((item) => !(sector === "public" && item.value === "tuition")).map((item) => {
              const unavailable = item.value === "services" && sector === "public" && !canAuthorize && choiceOf(saved) !== "services";
              return <label key={item.value} className={`${option} border-border`}>
                <input type="radio" className="mt-0.5 accent-klasse-gold" name={`charge-${schoolId}`} disabled={unavailable} checked={choice === item.value} onChange={() => { setChoice(item.value); setNotice(""); setError(""); }} />
                <span><span className="block font-medium text-foreground">{item.label}</span><span className="block text-xs text-muted-foreground">{unavailable ? "Ainda não disponível." : item.detail}</span></span>
              </label>;
            })}
          </div>
        </fieldset>
        {changed && <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex-1 space-y-1 text-sm text-foreground">Motivo da alteração
            <input className="min-h-10 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm" maxLength={500} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} />
          </label>
          <Button tone="gold" disabled={busy || !sector || !choice || reason.trim().length < 3} onClick={() => void save()}>{busy ? "A guardar…" : "Guardar perfil"}</Button>
        </div>}
      </>}
    </section>
  );
}
