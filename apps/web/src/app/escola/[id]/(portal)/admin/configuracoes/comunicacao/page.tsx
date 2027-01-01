"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, QrCode, RefreshCw, Smartphone } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Skeleton, useToast } from "@/components/feedback/FeedbackSystem";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";

type ProviderStatus = "disabled" | "pending_qr" | "connected" | "disconnected" | "error";

type ProviderPayload = {
  id: string;
  display_name: string;
  status: ProviderStatus;
  daily_limit: number;
  monthly_limit: number;
  session_name: string | null;
  config: {
    fallback_phone?: string | null;
  } | null;
};

type Props = {
  params: Promise<{ id: string }>;
};

export default function ComunicacaoConfigPage({ params }: Props) {
  const { id: escolaId } = use(params);
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const pathname = usePathname();
  const base = buildContextualPortalHref(escolaParam, "/admin/configuracoes", pathname);
  const { error } = useToast();

  const [loading, setLoading] = useState(true);
  const [refreshingQr, setRefreshingQr] = useState(false);
  const [provider, setProvider] = useState<ProviderPayload | null>(null);
  const [planAllowsWhatsappAuto, setPlanAllowsWhatsappAuto] = useState(false);
  const [experimentalEnabled, setExperimentalEnabled] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrMessage, setQrMessage] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState<string | null>(null);
  const [qrRawStatus, setQrRawStatus] = useState<string | null>(null);
  const sessionName = useMemo(() => {
    if (provider?.session_name) return provider.session_name;
    return `klasse_school_${String(escolaParam).replace(/-/g, "").toLowerCase()}`;
  }, [provider?.session_name, escolaParam]);

  async function loadConfig() {
    try {
      setLoading(true);
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/comunicacao`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        error(json?.error || "Falha ao carregar configuração de comunicação.");
        return;
      }

      const nextProvider = (json.data?.provider ?? null) as ProviderPayload | null;
      setProvider(nextProvider);
      setPlanAllowsWhatsappAuto(Boolean(json.data?.planAllowsWhatsappAuto));
      setExperimentalEnabled(Boolean(json.data?.experimentalEnabled));
    } catch (err) {
      console.error(err);
      error("Erro inesperado ao carregar comunicação.");
    } finally {
      setLoading(false);
    }
  }

  async function loadQr() {
    try {
      setRefreshingQr(true);
      const res = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/comunicacao/qr`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setQrDataUrl(null);
        setQrStatus(null);
        setQrRawStatus(null);
        setQrMessage(json?.error || "QR Code indisponível.");
        return;
      }

      setQrDataUrl(json.data?.qrDataUrl ?? null);
      setQrStatus(json.data?.status ?? null);
      setQrRawStatus(json.data?.rawStatus ?? null);
      setQrMessage(json.data?.message ?? null);
    } catch (err) {
      console.error(err);
      setQrDataUrl(null);
      setQrStatus(null);
      setQrRawStatus(null);
      setQrMessage("Erro ao carregar QR Code.");
    } finally {
      setRefreshingQr(false);
    }
  }

  useEffect(() => {
    if (!escolaParam) return;
    loadConfig();
  }, [escolaParam]);

  useEffect(() => {
    if (!escolaParam) return;
    loadQr();
  }, [escolaParam]);

  useEffect(() => {
    if (!escolaParam) return;
    // Não substituir um QR já exibido durante a leitura; a actualização fica manual.
    if (qrDataUrl || qrStatus !== "pending_qr") return;

    const timer = window.setInterval(() => {
      if (!document.hidden) loadQr();
    }, 5000);

    return () => window.clearInterval(timer);
  }, [escolaParam, qrDataUrl, qrStatus]);

  const statusBadgeClass =
    (provider?.status ?? "disabled") === "connected"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : (provider?.status ?? "disabled") === "pending_qr"
        ? "bg-amber-50 text-amber-700 border-amber-200"
        : (provider?.status ?? "disabled") === "error" || (provider?.status ?? "disabled") === "disconnected"
          ? "bg-red-50 text-red-700 border-red-200"
          : "bg-muted text-muted-foreground border-border";

  return (
    <div className="min-h-screen bg-muted/50">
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
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Comunicação</h1>
            <p className="text-sm text-muted-foreground">Consulte a ligação do WhatsApp da escola.</p>
          </div>
          <Button asChild variant="outline"><Link href={buildContextualPortalHref(escolaParam, "/admin/comunicacao", pathname)}>Central de Comunicações</Link></Button>
          <Badge className={`${statusBadgeClass} border text-[10px] font-bold uppercase tracking-widest`}>
            {qrStatus || (provider?.status ?? "disabled")}
          </Badge>
        </div>

        {!planAllowsWhatsappAuto && !loading && (
          <Card className="border-amber-200 bg-amber-50">
            <CardContent className="py-4 text-sm text-amber-900">
              O plano actual da escola não libera WhatsApp automático. A configuração fica visível para diagnóstico, mas o uso operacional depende dessa feature.
            </CardContent>
          </Card>
        )}

        {!experimentalEnabled && !loading && (
          <Card className="border-border bg-muted/80">
            <CardContent className="py-4 text-sm text-foreground">
              O WhatsApp automático está indisponível.
            </CardContent>
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <Card className="border-border">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-emerald-600" />
                WAHA da Escola
              </CardTitle>
              <CardDescription>
                A ligação é gerida pelo Super Admin na Central de Configurações.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {loading ? (
                <div className="space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : (
                <>
                  <dl className="space-y-2 text-sm">
                    <dt>Nome da ligação</dt><dd>{provider?.display_name ?? "Por configurar"}</dd>
                    <dt>Sessão</dt><dd>{sessionName}</dd>
                    <dt>Telefone alternativo</dt><dd>{provider?.config?.fallback_phone || "Por definir"}</dd>
                  </dl>

                  <div className="grid gap-3 rounded-xl border border-border bg-muted/50 p-4 text-sm text-muted-foreground md:grid-cols-2">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Limite diário</div>
                      <div className="mt-1 font-semibold text-foreground">{provider?.daily_limit ?? 50} mensagens</div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Limite mensal</div>
                      <div className="mt-1 font-semibold text-foreground">{provider?.monthly_limit ?? 500} mensagens</div>
                    </div>
                  </div>

                </>
              )}
            </CardContent>
          </Card>

          <Card className="border-border">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <QrCode className="h-5 w-5 text-foreground" />
                QR Code da Sessão
              </CardTitle>
              <CardDescription>
                Use este QR para parear o WhatsApp da escola com a sessão WAHA actual.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-end">
                <Button variant="outline" onClick={loadQr} disabled={refreshingQr} className="gap-2">
                  <RefreshCw className={`h-4 w-4 ${refreshingQr ? "animate-spin" : ""}`} />
                  Atualizar QR
                </Button>
              </div>

              <div className="min-w-0 rounded-xl border border-dashed border-border bg-muted/50 p-3 sm:p-6">
                {loading ? (
                  <div className="flex min-h-[280px] items-center justify-center">
                    <Skeleton className="aspect-square h-auto w-full max-w-56 rounded-xl" />
                  </div>
                ) : qrDataUrl ? (
                  <div className="flex flex-col items-center gap-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qrDataUrl} alt="QR Code WAHA" className="aspect-square h-auto w-full max-w-64 rounded-xl border border-border bg-card p-3 shadow-sm" />
                    <p className="text-center text-xs text-muted-foreground">
                      Abra o WhatsApp no telefone da escola e faça o pareamento pelo QR acima.
                    </p>
                    {qrRawStatus && (
                      <p className="rounded-full bg-muted px-3 py-1 font-mono text-[10px] text-muted-foreground">
                        WAHA: {qrRawStatus}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-center">
                    <QrCode className="h-10 w-10 text-muted-foreground" />
                    <p className="max-w-sm text-sm text-muted-foreground">
                      {qrMessage || "Nenhum QR pendente no momento. Se a sessão já estiver ligada, o WAHA pode não expor um QR activo."}
                    </p>
                    {qrRawStatus && (
                      <p className="rounded-full bg-card px-3 py-1 font-mono text-[10px] text-muted-foreground">
                        WAHA: {qrRawStatus}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
