"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { WebsitePaletteSettings } from "@/components/escola/settings/WebsitePaletteSettings";
import { IdentitySettingsSkeleton } from "@/components/escola/settings/SettingsLoadingSkeletons";
import { useToast } from "@/components/feedback/FeedbackSystem";
import BankingDataForm from "./BankingDataForm";
import { PROVINCES, municipalitiesOfProvince } from "@/lib/documentos/territorialMunicipalities";
import { linhasCabecalhoDocumento } from "@/lib/pdf/cabecalhoDocumento";
import { Badge } from "@/components/ui/Badge";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";

type IdentidadeForm = {
  nome: string;
  nif: string | null;
  endereco: string | null;
  logo_url: string | null;
  cor_primaria: string | null;
  plano_atual: string | null;
  created_at: string | null;
  status: string | null;
  aluno_portal_enabled: boolean;
  provincia_codigo: string | null;
  municipio_codigo: string | null;
  territorio_disponivel: boolean;
  dados_pagamento: {
    banco: string;
    titular_conta: string;
    iban: string;
    numero_conta: string;
    kwik_chave: string;
  };
};

type PlanoLimites = {
  plan: string;
  price_mensal_kz: number;
  max_alunos: number | null;
  max_admin_users: number | null;
  max_storage_gb: number | null;
  professores_ilimitados: boolean;
  api_enabled: boolean;
  multi_campus: boolean;
  fin_recibo_pdf?: boolean;
  sec_upload_docs?: boolean;
  sec_matricula_online?: boolean;
  doc_qr_code?: boolean;
  app_whatsapp_auto?: boolean;
  suporte_prioritario?: boolean;
};

type AssinaturaResumo = {
  valor_kz: number | null;
  ciclo: "mensal" | "anual" | null;
  status: string | null;
};

type Props = {
  params: Promise<{ id: string }>;
};

export default function IdentidadePage({ params }: Props) {
  const { id: escolaId } = use(params);
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const { error, success } = useToast();

  const [loading, setLoading] = useState(true);
  const [formData, setFormData] = useState<IdentidadeForm>({
    nome: "",
    nif: null,
    endereco: null,
    logo_url: null,
    cor_primaria: null,
    plano_atual: null,
    created_at: null,
    status: null,
    aluno_portal_enabled: false,
    provincia_codigo: null,
    municipio_codigo: null,
    territorio_disponivel: false,
    dados_pagamento: {
      banco: "",
      titular_conta: "",
      iban: "",
      numero_conta: "",
      kwik_chave: "",
    },
  });
  const [planoLimites, setPlanoLimites] = useState<PlanoLimites | null>(null);
  const [assinatura, setAssinatura] = useState<AssinaturaResumo | null>(null);
  const [savingLogo, setSavingLogo] = useState(false);
  const [territorioGuardado, setTerritorioGuardado] = useState<{ provincia: string | null; municipio: string | null }>({ provincia: null, municipio: null });
  const [savingTerritorio, setSavingTerritorio] = useState(false);
  const beneficiosPlano = useMemo(() => {
    if (!planoLimites) return [];
    return [
      { label: "Recibos em PDF", enabled: Boolean(planoLimites.fin_recibo_pdf) },
      { label: "Upload de documentos", enabled: Boolean(planoLimites.sec_upload_docs) },
      { label: "Matrícula online", enabled: Boolean(planoLimites.sec_matricula_online) },
      { label: "Documentos com QR", enabled: Boolean(planoLimites.doc_qr_code) },
      { label: "WhatsApp automático", enabled: Boolean(planoLimites.app_whatsapp_auto) },
      { label: "Suporte prioritário", enabled: Boolean(planoLimites.suporte_prioritario) },
    ];
  }, [planoLimites]);

  const logoPreview = useMemo(() => formData.logo_url?.trim() || "", [formData.logo_url]);

  async function uploadLogo(file: File) {
    setSavingLogo(true);
    try {
      const fd = new FormData();
      fd.set("logo", file);
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/identidade`, {
        method: "PUT",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        error(json?.error || "Falha ao actualizar logo.");
        return;
      }
      setFormData((prev) => ({ ...prev, logo_url: json.data?.logo_url ?? prev.logo_url }));
      success("Logo atualizado com sucesso.");
    } catch {
      error("Erro ao carregar logo.");
    } finally {
      setSavingLogo(false);
    }
  }

  async function removeLogo() {
    setSavingLogo(true);
    try {
      const fd = new FormData();
      fd.set("removeLogo", "true");
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/identidade`, {
        method: "PUT",
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        error(json?.error || "Falha ao remover logo.");
        return;
      }
      setFormData((prev) => ({ ...prev, logo_url: null }));
      success("Logo removido com sucesso.");
    } catch {
      error("Erro ao remover logo.");
    } finally {
      setSavingLogo(false);
    }
  }

  async function guardarTerritorio() {
    const alterou = territorioGuardado.provincia &&
      (territorioGuardado.provincia !== formData.provincia_codigo ||
        territorioGuardado.municipio !== formData.municipio_codigo);
    if (alterou && !window.confirm("Alterar a província/município muda o cabeçalho de todos os documentos da escola. Continuar?")) return;
    setSavingTerritorio(true);
    try {
      const fd = new FormData();
      fd.set("provincia_codigo", formData.provincia_codigo ?? "");
      fd.set("municipio_codigo", formData.municipio_codigo ?? "");
      if (alterou) fd.set("confirmar_alteracao_territorio", "true");
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/identidade`, { method: "PUT", body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) { error(json?.error || "Falha ao guardar a localização."); return; }
      setFormData((prev) => ({ ...prev, provincia_codigo: json.data?.provincia_codigo ?? null, municipio_codigo: json.data?.municipio_codigo ?? null, territorio_disponivel: !!json.data?.territorio_disponivel }));
      setTerritorioGuardado({ provincia: json.data?.provincia_codigo ?? null, municipio: json.data?.municipio_codigo ?? null });
      success("Localização guardada. Os documentos passam a mostrar esta tutela.");
    } catch { error("Erro ao guardar a localização."); }
    finally { setSavingTerritorio(false); }
  }

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/identidade`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          error(json?.error ?? "Falha ao carregar identidade.");
          return;
        }
        setFormData({
          nome: json?.data?.nome ?? "",
          nif: json?.data?.nif ?? null,
          endereco: json?.data?.endereco ?? null,
          logo_url: json?.data?.logo_url ?? null,
          cor_primaria: json?.data?.cor_primaria ?? null,
          plano_atual: json?.data?.plano_atual ?? null,
          created_at: json?.data?.created_at ?? null,
          status: json?.data?.status ?? null,
          aluno_portal_enabled: !!json?.data?.aluno_portal_enabled,
          provincia_codigo: json?.data?.provincia_codigo ?? null,
          municipio_codigo: json?.data?.municipio_codigo ?? null,
          territorio_disponivel: !!json?.data?.territorio_disponivel,
          dados_pagamento: {
            banco: json?.data?.dados_pagamento?.banco ?? "",
            titular_conta: json?.data?.dados_pagamento?.titular_conta ?? "",
            iban: json?.data?.dados_pagamento?.iban ?? "",
            numero_conta: json?.data?.dados_pagamento?.numero_conta ?? "",
            kwik_chave: json?.data?.dados_pagamento?.kwik_chave ?? "",
          },
        });
        setTerritorioGuardado({ provincia: json?.data?.provincia_codigo ?? null, municipio: json?.data?.municipio_codigo ?? null });
        setPlanoLimites(json?.limites ?? null);
        setAssinatura(json?.assinatura ?? null);
      } catch (err) {
        console.error(err);
        error("Erro inesperado ao carregar identidade.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    if (escolaParam) load();
    return () => {
      cancelled = true;
    };
  }, [escolaParam]);

  const inputClass =
    "w-full rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-foreground outline-none transition-all focus:border-amber focus:ring-1 focus:ring-amber placeholder:text-muted-foreground bg-muted";

  return (
    <div className="min-h-screen bg-muted">
      <div className={`${PORTAL_PAGE_INSET} space-y-8`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href={base}
              className="group inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
            >
              <ArrowLeft className="h-3 w-3 transition-transform group-hover:-translate-x-1" />
              Voltar ao painel
            </Link>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground font-sora">Identidade da Escola</h1>
            <p className="text-sm text-muted-foreground">
              Dados oficiais definidos pelo super admin. Caso precise alterar,
              solicite ao suporte.
            </p>
          </div>
          {!loading && escolaSlug && formData.status === "ativa" && (
            <Link href={`/escolas/${encodeURIComponent(escolaSlug)}`} target="_blank" rel="noopener noreferrer" prefetch={false} className="inline-flex items-center gap-2 self-start rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted">
              <ExternalLink size={16} aria-hidden="true" /> Ver portal da escola
            </Link>
          )}
        </div>

      {loading ? (
        <IdentitySettingsSkeleton />
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="space-y-6">
              <WebsitePaletteSettings key={escolaParam} escolaParam={escolaParam} />
              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-b border-border pb-4 mb-2">
                  <h3 className="text-xs font-black text-foreground uppercase tracking-widest">Identidade Oficial</h3>
                  {formData.plano_atual && (
                    <span className="inline-flex items-center rounded-full bg-emerald px-3 py-1 text-[10px] font-black uppercase tracking-widest text-white shadow-sm">
                      Plano {formData.plano_atual}
                    </span>
                  )}
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Nome oficial</label>
                  <input
                    className={inputClass}
                    value={formData.nome}
                    readOnly
                    placeholder="Nome da escola"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">NIF</label>
                  <input
                    className={inputClass}
                    value={formData.nif ?? ""}
                    readOnly
                    placeholder="Número fiscal"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Endereço</label>
                  <input
                    className={inputClass}
                    value={formData.endereco ?? ""}
                    readOnly
                    placeholder="Rua, bairro, cidade"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                <h3 className="text-xs font-black text-foreground uppercase tracking-widest border-b border-border pb-4 mb-2">Localização</h3>
                <p className="text-sm text-muted-foreground">Província e município da escola. É esta localização que aparece no cabeçalho dos documentos.</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground" htmlFor="provincia-codigo">Província</label>
                    <select id="provincia-codigo" className={inputClass} value={formData.provincia_codigo ?? ""}
                      onChange={(e) => setFormData((prev) => ({ ...prev, provincia_codigo: e.target.value || null, municipio_codigo: null }))}>
                      <option value="">Seleccione a província</option>
                      {PROVINCES.map((prov) => <option key={prov.code} value={prov.code}>{prov.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground" htmlFor="municipio-codigo">Município</label>
                    <select id="municipio-codigo" className={inputClass} value={formData.municipio_codigo ?? ""} disabled={!formData.provincia_codigo}
                      onChange={(e) => setFormData((prev) => ({ ...prev, municipio_codigo: e.target.value || null }))}>
                      <option value="">Seleccione o município</option>
                      {municipalitiesOfProvince(formData.provincia_codigo).map((mun) => <option key={mun.code} value={mun.code}>{mun.municipality}</option>)}
                    </select>
                  </div>
                </div>
                <div className="rounded-xl bg-muted px-4 py-3 text-center" aria-label="Pré-visualização do cabeçalho dos documentos">
                  {linhasCabecalhoDocumento({ escola: formData.nome, documento: "Documento", natureza: "oficial", tutela: "ministerio", provinciaCodigo: formData.provincia_codigo, municipioCodigo: formData.municipio_codigo }).tutela.map((linha) => (
                    <p key={linha} className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{linha}</p>
                  ))}
                  {formData.nome ? <p className="text-sm font-bold uppercase text-foreground">{formData.nome}</p> : null}
                </div>
                {!formData.territorio_disponivel ? (
                  <p className="text-xs text-muted-foreground">A localização fica disponível após a actualização do sistema.</p>
                ) : null}
                <button type="button" disabled={savingTerritorio || !formData.territorio_disponivel || !formData.provincia_codigo}
                  onClick={() => void guardarTerritorio()}
                  className="inline-flex min-h-11 items-center rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-bold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50">
                  {savingTerritorio ? "A guardar..." : "Guardar localização"}
                </button>
              </div>

              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                <h3 className="text-xs font-black text-foreground uppercase tracking-widest border-b border-border pb-4 mb-2">Aparência da Marca</h3>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Logótipo (URL)</label>
                  <input
                    className={inputClass}
                    value={formData.logo_url ?? ""}
                    readOnly
                    placeholder="https://..."
                  />
                  <div className="mt-3 flex items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center rounded-xl bg-klasse-gold px-3 py-2 text-xs font-bold text-klasse-gold-900 hover:brightness-95">
                      {savingLogo ? "A carregar..." : "Carregar logo"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        disabled={savingLogo}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void uploadLogo(file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground hover:bg-muted disabled:opacity-50"
                      disabled={savingLogo || !formData.logo_url}
                      onClick={() => void removeLogo()}
                    >
                      Remover
                    </button>
                  </div>
                </div>

                <div>
                  <label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cor principal</label>
                  <input
                    className={inputClass}
                    value={formData.cor_primaria ?? ""}
                    readOnly
                    placeholder="#E3B23C"
                  />
                  <p className="text-xs text-muted-foreground mt-2 italic">* Definido automaticamente para o portal da sua escola.</p>
                </div>
              </div>

              <BankingDataForm escolaParam={escolaParam} data={formData.dados_pagamento} onChange={dados_pagamento=>setFormData(prev=>({...prev,dados_pagamento}))} />
            </div>

            <aside className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-6 space-y-6 shadow-sm">
                <div>
                  <h3 className="text-xs font-black text-foreground uppercase tracking-widest border-b border-border pb-3 mb-4">Estado da Subscrição</h3>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-muted-foreground uppercase">Status</span>
                      <Badge className={`${formData.status === 'ativa' ? 'bg-emerald-500' : 'bg-rose-500'} text-white border-0 text-[9px] font-black`}>
                        {formData.status?.toUpperCase()}
                      </Badge>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-muted-foreground uppercase">Portal Aluno</span>
                      <Badge className={`${formData.aluno_portal_enabled ? 'bg-muted-foreground' : 'bg-muted-foreground/15'} text-white border-0 text-[9px] font-black`}>
                        {formData.aluno_portal_enabled ? 'ACTIVADO' : 'DESACTIVADO'}
                      </Badge>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-muted-foreground uppercase">Membro desde</span>
                      <span className="text-xs font-bold text-foreground font-mono">
                        {formData.created_at ? new Date(formData.created_at).toLocaleDateString('pt-AO') : '—'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {planoLimites && (
                <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                  <h3 className="text-xs font-black text-foreground uppercase tracking-widest border-b border-border pb-3 mb-2">Contrato do Plano</h3>
                  <div className="grid gap-3 text-xs text-muted-foreground">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Preço mensal</span>
                      <span className="font-bold text-foreground">
                        {assinatura?.valor_kz
                          ? `Kz ${assinatura.valor_kz.toLocaleString("pt-AO")}`
                          : planoLimites.price_mensal_kz
                            ? `Kz ${planoLimites.price_mensal_kz.toLocaleString("pt-AO")}`
                            : "Sob consulta"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Alunos</span>
                      <span className="font-bold text-foreground">
                        {planoLimites.max_alunos ? `Até ${planoLimites.max_alunos}` : "Ilimitado"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Utilizadores admin</span>
                      <span className="font-bold text-foreground">
                        {planoLimites.max_admin_users ? `Até ${planoLimites.max_admin_users}` : "Ilimitado"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Professores</span>
                      <span className="font-bold text-foreground">
                        {planoLimites.professores_ilimitados ? "Ilimitado" : "Limitado"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Storage</span>
                      <span className="font-bold text-foreground">
                        {planoLimites.max_storage_gb ? `${planoLimites.max_storage_gb} GB` : "Ilimitado"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">API</span>
                      <span className="font-bold text-foreground">{planoLimites.api_enabled ? "Ativa" : "Não"}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase text-muted-foreground">Multi-campus</span>
                      <span className="font-bold text-foreground">{planoLimites.multi_campus ? "Ativo" : "Não"}</span>
                    </div>
                    <div className="pt-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Benefícios</div>
                      <div className="mt-2 grid gap-2 text-[11px] text-muted-foreground">
                        {beneficiosPlano.map((item) => (
                          <div key={item.label} className="flex items-center justify-between">
                            <span>{item.label}</span>
                            <span className={`font-semibold ${item.enabled ? "text-emerald-600" : "text-muted-foreground"}`}>
                              {item.enabled ? "Ativo" : "Indisponível"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                    {planoLimites.max_admin_users && (
                      <div className="rounded-xl bg-muted px-3 py-2 text-[11px] text-muted-foreground">
                        No piloto (3–6 meses), o limite de utilizadores administrativos é apenas monitorado.
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-border bg-card p-6 space-y-4 shadow-sm">
                <h3 className="text-sm font-semibold text-foreground">Prévia do logótipo</h3>
                <div className="flex items-center justify-center rounded-xl border border-dashed border-border bg-muted p-6 min-h-[180px]">
                  {logoPreview ? (
                    <img src={logoPreview} alt="Logótipo" className="max-h-40 object-contain animate-in fade-in zoom-in duration-300" />
                  ) : (
                    <div className="text-xs text-muted-foreground text-center">
                      Logótipo oficial não carregado.
                    </div>
                  )}
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
