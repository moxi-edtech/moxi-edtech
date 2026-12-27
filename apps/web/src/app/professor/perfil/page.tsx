"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import AcademicWhatsappPreference from "@/components/professor/AcademicWhatsappPreference";
import {
  canSaveProfessorProfile,
  emptyProfessorProfile,
  failureMessage,
  type ProfessorProfile,
} from "@/lib/academico/experience-presentation";

type DisciplinaItem = { id: string; nome: string };

type ProfilePayload = ProfessorProfile;

export default function ProfessorPerfilPage() {
  const routeParams = useParams<{ id?: string }>();
  const schoolParam = typeof routeParams?.id === "string" ? routeParams.id : null;
  const endpoint = schoolParam
    ? `/api/professor/profile?escola_id=${encodeURIComponent(schoolParam)}`
    : "/api/professor/profile";
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [disciplinas, setDisciplinas] = useState<DisciplinaItem[]>([]);
  const { success, error } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<ProfilePayload>(emptyProfessorProfile);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch(endpoint, { cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (!active) return;
        if (res.ok && json?.ok && json.profile) {
          setForm({ ...emptyProfessorProfile(), ...json.profile });
          setDisciplinas(json.disciplinas || []);
          setLoaded(true);
        } else {
          setLoaded(false);
          setLoadError(failureMessage(res.status, "Não foi possível carregar o perfil."));
        }
      } catch {
        if (active) {
          setLoaded(false);
          setLoadError("Não foi possível carregar o perfil. Verifique a ligação e tente novamente.");
        }
      }
      if (active) setLoading(false);
    };
    load();
    return () => {
      active = false;
    };
  }, [endpoint, retry]);

  const savePersonal = async () => {
    if (!canSaveProfessorProfile({ loaded, saving })) return;
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          telefone_principal: form.telefone_principal || null,
          bio: form.bio || null,
          naturalidade: form.naturalidade || null,
          provincia: form.provincia || null,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error || "Falha ao guardar os dados");
      setForm((previous) => ({ ...previous, ...data.profile }));
      success("Dados pessoais guardados.");
    } catch (cause) {
      error(cause instanceof Error ? cause.message : "Falha ao guardar os dados");
    } finally {
      setSaving(false);
    }
  };

  const knownDisciplinas = disciplinas.filter((disc) => form.disciplinas_habilitadas.includes(disc.id));
  const inputClass = "min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full min-w-0 max-w-6xl space-y-6 md:p-6 max-md:space-y-4">
        <div>
          <DashboardHeader
            title="Perfil do Professor"
            description="Consulte o cadastro e atualize os seus contactos pessoais."
            breadcrumbs={[
              { label: "Início", href: "/" },
              { label: "Professor", href: "/professor" },
              { label: "Perfil" },
            ]}
          />
        </div>

        {loading ? (
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4 animate-pulse space-y-2">
            <div className="h-4 w-40 rounded-md bg-muted" />
            <div className="h-3 w-full rounded-md bg-muted" />
            <div className="h-3 w-5/6 rounded-md bg-muted" />
          </div>
        ) : loadError || !loaded ? (
          <div role="alert" className="space-y-3 rounded-xl border border-border bg-card p-5 text-sm max-md:p-3">
            <p className="font-semibold text-foreground">Perfil não carregado</p>
            <p className="text-muted-foreground">{loadError || "Não foi possível carregar o perfil."} Sem os dados carregados, nada é mostrado nem pode ser guardado.</p>
            <button type="button" onClick={() => setRetry((value) => value + 1)}
              className="min-h-11 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-primary">
              Tentar novamente
            </button>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_1fr] max-md:gap-3">
            <section className="rounded-xl border border-border bg-card p-5 space-y-4 max-md:p-3 max-md:space-y-3">
              <div className="text-sm font-semibold text-foreground">Dados pessoais</div>
              <div className="grid gap-3 md:grid-cols-2 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground">Nome completo</div>
                  <div className="text-sm font-semibold text-foreground">{form.nome_completo || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">BI</div>
                  <div className="text-sm font-semibold text-foreground">{form.numero_bi || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Gênero</div>
                  <div className="text-sm font-semibold text-foreground">{form.genero || "—"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Nascimento</div>
                  <div className="text-sm font-semibold text-foreground">{form.data_nascimento || "—"}</div>
                </div>
              </div>
              <div className="space-y-3 border-t border-border pt-4">
                <p className="text-sm font-semibold text-foreground">Pode atualizar</p>
                <label className="block space-y-1">
                  <span className="text-xs text-muted-foreground">Telefone</span>
                  <input className={inputClass} type="tel" maxLength={40} value={form.telefone_principal || ""}
                    onChange={(event) => setForm((previous) => ({ ...previous, telefone_principal: event.target.value }))} />
                </label>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">Naturalidade</span>
                    <input className={inputClass} maxLength={120} value={form.naturalidade || ""}
                      onChange={(event) => setForm((previous) => ({ ...previous, naturalidade: event.target.value }))} />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">Província</span>
                    <input className={inputClass} maxLength={120} value={form.provincia || ""}
                      onChange={(event) => setForm((previous) => ({ ...previous, provincia: event.target.value }))} />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs text-muted-foreground">Apresentação pessoal</span>
                  <textarea className={inputClass} rows={3} maxLength={1000} value={form.bio || ""}
                    onChange={(event) => setForm((previous) => ({ ...previous, bio: event.target.value }))} />
                </label>
                <div className="text-xs text-muted-foreground">E-mail de acesso: {form.email || "—"}. Para alterá-lo, contacte a gestão da escola. Nome, BI, género e nascimento são dados de cadastro validados pela escola; se estiverem errados, peça a correcção à secretaria.</div>
                <button type="button" disabled={!canSaveProfessorProfile({ loaded, saving })} onClick={savePersonal}
                  className="min-h-11 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:brightness-95 disabled:opacity-60">
                  {saving ? "A guardar…" : "Guardar os meus dados"}
                </button>
              </div>
            </section>

            <section className="rounded-xl border border-border bg-card p-5 space-y-4 max-md:p-3 max-md:space-y-3">
              <div className="text-sm font-semibold text-foreground">Disponibilidade</div>
              <p className="text-xs text-muted-foreground">Apenas leitura neste ecrã. A carga horária, os turnos, as habilitações e o vínculo são registados pela escola; para pedir uma alteração, contacte a secretaria.</p>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <div className="text-xs text-muted-foreground">Carga horária máxima</div>
                  <div className="text-sm font-semibold text-foreground">
                    {form.carga_horaria_maxima ?? "Não registada"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Turnos disponíveis</div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {form.turnos_disponiveis.length > 0 ? (
                      form.turnos_disponiveis.map((turno) => (
                        <span
                          key={turno}
                          className="rounded-full border border-primary/20 bg-accent px-3 py-1 text-xs font-medium text-accent-foreground"
                        >
                          {turno}
                        </span>
                      ))
                    ) : (
                      <span className="text-sm text-muted-foreground">Não registados</span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Habilitações</div>
                  <div className="text-sm font-semibold text-foreground">{form.habilitacoes || "Não registadas"}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Vínculo contratual</div>
                  <div className="text-sm font-semibold text-foreground">{form.vinculo_contratual || "Não registado"}</div>
                </div>
                <div className="md:col-span-2">
                  <div className="text-xs text-muted-foreground">Área de formação</div>
                  <div className="text-sm font-semibold text-foreground">{form.area_formacao || "Não registada"}</div>
                </div>
              </div>
            </section>

            <AcademicWhatsappPreference schoolParam={schoolParam} />
            <section className="rounded-xl border border-border bg-card p-5 space-y-4 max-md:p-3 max-md:space-y-3 lg:col-span-2">
              <div className="text-sm font-semibold text-foreground">Disciplinas habilitadas</div>
              <p className="text-xs text-muted-foreground">Apenas leitura neste ecrã. As disciplinas habilitadas são registadas pela escola; para pedir uma alteração, contacte a secretaria.</p>
              <div className="flex flex-wrap gap-2 text-sm">
                {knownDisciplinas.length > 0 ? (
                  knownDisciplinas
                    .map((disc) => (
                      <span
                        key={disc.id}
                        className="rounded-full border border-border bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground"
                      >
                        {disc.nome}
                      </span>
                    ))
                ) : (
                  <span className="text-sm text-muted-foreground">{form.disciplinas_habilitadas.length > 0 ? "Há disciplinas habilitadas registadas, mas os nomes não vieram nesta consulta." : "Nenhuma disciplina habilitada registada."}</span>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
