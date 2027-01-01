"use client";

import { useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useEffect, useRef, useState } from "react";
import { ASSESSMENT_POLICIES, FINANCE_MODELS, SCHOOL_SECTORS, type AssessmentPolicyKey, type FinanceModel, type SchoolSector } from "@/lib/school-profile/types";

type Profile = {
  status?: string;
  school_sector: SchoolSector | "";
  regulatory_profile: string;
  finance_model: FinanceModel | "";
  assessment_policy: AssessmentPolicyKey | "";
  document_profile: string;
  effective_from: string;
};

const emptyProfile = (): Profile => ({
  school_sector: "", regulatory_profile: "", finance_model: "",
  assessment_policy: "", document_profile: "", effective_from: "",
});

const labels: Record<string, string> = {
  private: "Privada",
  public: "Pública",
  tuition: "Propinas / mensalidades",
  budget: "Orçamento",
  emoluments_only: "Emolumentos pontuais",
  mixed: "Misto",
  custom: "Custom atual",
  med_angola_pending: "MED Angola (pendente)",
  med_angola_primary_pending: "MED Angola primário (pendente)",
  med_angola_secondary_pending: "MED Angola secundário (pendente)",
};

export default function SchoolOperatingProfileSettings({ schoolId }: { schoolId: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [savedProfile, setSavedProfile] = useState<Profile | null>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const saveLock = useRef(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMessage(null);
    void fetch(`/api/super-admin/escolas/${schoolId}/operating-profile`, { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok || payload?.ok !== true || !Array.isArray(payload.profiles)) {
          throw new Error("Não foi possível carregar o perfil.");
        }
        return payload;
      })
      .then((payload) => {
        if (!active) return;
        const current = payload.profiles.find((item: Profile) => item.status === "active") ?? null;
        setProfile(current ?? emptyProfile());
        setSavedProfile(current ?? emptyProfile());
      })
      .catch(() => active && setMessage({ kind: "error", text: "Não foi possível carregar o perfil. Tente novamente." }))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [schoolId, revision]);

  useWorkspaceGuard("institutional-profile", saving, JSON.stringify(profile) !== JSON.stringify(savedProfile) || !!reason.trim() || confirm);

  const valid = !!profile && !!profile.school_sector && !!profile.finance_model &&
    !!profile.assessment_policy && !!profile.regulatory_profile.trim() &&
    !!profile.document_profile.trim() && !!profile.effective_from;
  const initial = savedProfile?.status !== "active";
  async function save() {
    if (saveLock.current || loading || !profile || !valid || reason.trim().length < 3 || !confirm) return;
    saveLock.current = true;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/super-admin/escolas/${schoolId}/operating-profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolSector: profile.school_sector,
          regulatoryProfile: profile.regulatory_profile,
          financeModel: profile.finance_model,
          assessmentPolicy: profile.assessment_policy,
          documentProfile: profile.document_profile,
          effectiveFrom: profile.effective_from,
          reason,
          confirm: true,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "Falha ao guardar perfil.");
      const confirmedProfile = { ...profile, status: "active" };
      setProfile(confirmedProfile);
      setSavedProfile(confirmedProfile);
      setReason("");
      setConfirm(false);
      setMessage({ kind: "success", text: initial ? "Perfil criado." : "Perfil actualizado." });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Não foi possível guardar o perfil. Tente novamente." });
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  if (loading) return <div className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">A carregar perfil institucional…</div>;
  if (!profile) return <div role="alert" className="rounded-xl border border-destructive/30 bg-card p-5 text-sm text-foreground">{message?.text ?? "Perfil institucional indisponível."} <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Tentar novamente</button></div>;

  return (
    <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="mb-4">
        <h3 className="text-sm font-bold uppercase tracking-wider text-foreground">Perfil institucional</h3>
        {initial && <p className="mt-1 text-sm text-muted-foreground">Esta escola ainda não tem um perfil activo. Preencha os dados para criar o primeiro perfil.</p>}
      </div>
      <fieldset disabled={saving} className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-foreground">Setor
          <select className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" aria-label="Setor" value={profile.school_sector} onChange={(event) => setProfile({ ...profile, school_sector: event.target.value as SchoolSector })}>
            <option value="" disabled>Seleccione</option>
            {SCHOOL_SECTORS.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-foreground">Modelo financeiro
          <select className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" aria-label="Modelo financeiro" value={profile.finance_model} onChange={(event) => setProfile({ ...profile, finance_model: event.target.value as FinanceModel })}>
            <option value="" disabled>Seleccione</option>
            {FINANCE_MODELS.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-foreground">Perfil regulatório
          <input className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" value={profile.regulatory_profile} onChange={(event) => setProfile({ ...profile, regulatory_profile: event.target.value })} />
        </label>
        <label className="text-sm font-medium text-foreground">Política de avaliação
          <select className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" aria-label="Política de avaliação" value={profile.assessment_policy} onChange={(event) => setProfile({ ...profile, assessment_policy: event.target.value as AssessmentPolicyKey })}>
            <option value="" disabled>Seleccione</option>
            {ASSESSMENT_POLICIES.map((value) => <option key={value} value={value}>{labels[value]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-foreground">Perfil documental
          <input className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" value={profile.document_profile} onChange={(event) => setProfile({ ...profile, document_profile: event.target.value })} />
        </label>
        <label className="text-sm font-medium text-foreground">Data de vigência
          <input type="date" className="mt-1 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" value={profile.effective_from} onChange={(event) => setProfile({ ...profile, effective_from: event.target.value })} />
        </label>
      </fieldset>
      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
        <label className="text-sm font-medium text-foreground">Motivo obrigatório
          <textarea className="mt-1 min-h-20 w-full rounded-xl border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 focus-visible:border-klasse-gold" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo da alteração" />
        </label>
        <div className="space-y-3">
          <label className="flex max-w-xs gap-2 text-xs text-foreground"><input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} /> Confirmo a alteração institucional.</label>
          <button type="button" disabled={saving || !valid || !confirm || reason.trim().length < 3} onClick={() => void save()} className="w-full rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">{saving ? "A guardar…" : initial ? "Criar perfil" : "Guardar perfil"}</button>
        </div>
      </div>
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-3 text-sm ${message.kind === "error" ? "text-destructive" : "text-foreground"}`}>{message.text}</p>}
    </section>
  );
}
