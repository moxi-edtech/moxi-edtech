import "server-only";
// Handler data-exchange da cobranca (Data API 4.0) dentro do endpoint unico.
// Sessao opaca ligada ao telefone no servidor (kind=cobranca); identidade e
// charge revalidados na BD em cada passo. Sem fornecedor: nenhuma referencia
// e gerada nem reservada. Referencia so e mostrada depois de persistida.
import {
  COBRANCA_DONE_AGUARDA, COBRANCA_GENERIC, COBRANCA_NO_CHARGE,
  COBRANCA_PENDING, COBRANCA_PROVIDER_UNAVAILABLE, COBRANCA_REFERENCE_NOTE,
  COBRANCA_UNAVAILABLE, cobrancaIdempotencyKey, cobrancaLog,
  createHttpReferenceProvider, formatKz, formatReferencia, formatValidade,
  isWhatsappCobrancaReady, mensalidadeScreenData, routeCobrancaPayload, cobrancaPortalUrl,
} from "./whatsapp-cobranca";
import {
  attachCobrancaReference, claimCobrancaReference, failCobrancaReference,
  readCobrancaCharge, resolveCobrancaIdentity,
} from "./whatsapp-cobranca-store";
import type { CentralSession } from "./whatsapp-central-store";

const done = (message: string) => ({ screen: "DONE", data: { message } });
const screen = (id: string, data: Record<string, unknown> = {}) => ({ screen: id, data });

function referenciaScreen(r: {
  entidade?: string; referencia?: string; amount_kz?: number; expires_at?: string;
}) {
  const valor = formatKz(r.amount_kz);
  if (!r.entidade || !r.referencia || !valor || !r.expires_at) return null;
  return screen("REFERENCIA", {
    entidade: r.entidade,
    referencia: formatReferencia(r.referencia),
    valor,
    validade: formatValidade(r.expires_at),
    mensagem: COBRANCA_REFERENCE_NOTE,
  });
}

export async function handleCobrancaFlow(
  payload: any, session: CentralSession,
): Promise<unknown> {
  const route = routeCobrancaPayload(payload);
  if (route.kind === "ping") return { data: { status: "active" } };
  if (route.kind === "reject" || !session?.phone) {
    cobrancaLog("reject", { outcome: "allowlist_or_session" });
    return done(COBRANCA_GENERIC);
  }
  if (!isWhatsappCobrancaReady()) return done(COBRANCA_UNAVAILABLE);
  const phone = session.phone;

  try {
    if (route.kind === "concluir") return done(COBRANCA_DONE_AGUARDA);

    if (route.kind === "inicio") {
      const id = await resolveCobrancaIdentity(phone);
      const portalUrl = cobrancaPortalUrl(id.escola_id);
      if (!id.account_id || !id.escola_nome || !portalUrl) {
        cobrancaLog("identity", { outcome: id.rate_limited ? "rate_limited" : "generic" });
        return done(COBRANCA_GENERIC);
      }
      return screen("INICIO", {
        mensagem: `${id.escola_nome}. Consulta a mensalidade ou o histórico de pagamentos.`,
        portal_url: portalUrl,
      });
    }

    if (route.kind === "ver_mensalidade") {
      const charge = await readCobrancaCharge(phone);
      if (!charge.found) return done(COBRANCA_NO_CHARGE);
      const data = mensalidadeScreenData(charge as any);
      if (!data) return done(COBRANCA_GENERIC);
      cobrancaLog("charge", { outcome: String(charge.estado ?? "open") });
      return screen("MENSALIDADE", data);
    }

    // pagar: fornecedor primeiro. Sem fornecedor nao se reserva nem gera
    // nada na BD; copy honesta, sem referencia falsa.
    const provider = createHttpReferenceProvider();
    if (!provider) {
      cobrancaLog("pagar", { outcome: "provider_unavailable" });
      return done(COBRANCA_PROVIDER_UNAVAILABLE);
    }
    const flowToken = String(payload.flow_token ?? "");
    const claim = await claimCobrancaReference(phone, cobrancaIdempotencyKey(flowToken));
    if (claim.outcome === "existing") {
      cobrancaLog("pagar", { outcome: "existing_reference" });
      return referenciaScreen(claim) ?? done(COBRANCA_GENERIC);
    }
    if (claim.outcome === "pending") return done(COBRANCA_PENDING);
    if (claim.outcome === "generating") return done(COBRANCA_UNAVAILABLE);
    if (claim.outcome === "no_charge") return done(COBRANCA_NO_CHARGE);
    if (claim.outcome !== "claimed" || !claim.claim_id || !claim.amount_kz) {
      return done(COBRANCA_GENERIC);
    }
    try {
      const ref = await provider.createReference({
        amountKz: claim.amount_kz,
        idempotencyKey: claim.claim_id,
        description: "Mensalidade KLASSE",
      });
      const attached = await attachCobrancaReference({
        claimId: claim.claim_id, entidade: ref.entidade,
        referencia: ref.referencia, expiresAt: ref.expiresAt,
        providerRef: ref.providerRef,
      });
      if (!attached) throw new Error("COBRANCA_ATTACH_FAILED");
      cobrancaLog("pagar", { outcome: "reference_created" });
      return referenciaScreen({
        entidade: ref.entidade, referencia: ref.referencia,
        amount_kz: claim.amount_kz, expires_at: ref.expiresAt,
      }) ?? done(COBRANCA_GENERIC);
    } catch {
      // Liberta a reserva para nova tentativa; nunca mostrar referencia
      // que nao ficou persistida.
      await failCobrancaReference(claim.claim_id).catch(() => null);
      cobrancaLog("pagar", { outcome: "provider_failed" });
      return done(COBRANCA_PROVIDER_UNAVAILABLE);
    }
  } catch {
    cobrancaLog("error", { outcome: "generic_failure" });
    return done(COBRANCA_GENERIC);
  }
}
