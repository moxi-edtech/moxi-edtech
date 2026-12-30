import type { FiscalCapability, FiscalConnection, FiscalEnvironment, FiscalProvider, FiscalProviderCode, FiscalTenantContext } from "./types";

export type FiscalResolutionErrorCode =
  | "CONNECTION_DISABLED" | "TENANT_MISMATCH" | "ENVIRONMENT_MISMATCH"
  | "PRODUCTION_DISABLED" | "PROVIDER_UNAVAILABLE" | "CAPABILITY_UNSUPPORTED"
  | "DUPLICATE_PROVIDER" | "INVALID_PROVIDER" | "CONNECTION_MISMATCH";

export class FiscalResolutionError extends Error {
  constructor(readonly code: FiscalResolutionErrorCode) {
    super(code);
    this.name = "FiscalResolutionError";
  }
}

const REQUIRED: readonly FiscalCapability[] = ["issue", "lookup", "reconcile"];
const METHODS: Readonly<Record<FiscalCapability, keyof FiscalProvider>> = {
  issue: "issue", lookup: "getDocument", reconcile: "reconcile",
  creditNote: "creditNote", cancel: "cancel", pdf: "getPdf", saft: "exportSaft",
};
/** Reading what was already issued must outlive a switch to another provider. */
const READS: readonly FiscalCapability[] = ["lookup", "pdf", "saft"];

/** A connection must be loaded from trusted server-side storage, never the request body.
 * Foundation deliberately denies ALL production resolution until a separate rollout.
 */
export class FiscalProviderRegistry {
  private readonly providers = new Map<FiscalProviderCode, FiscalProvider>();

  constructor(providers: readonly FiscalProvider[]) {
    for (const provider of providers) {
      if (this.providers.has(provider.code)) throw new FiscalResolutionError("DUPLICATE_PROVIDER");
      // A plug that declares what it does not implement would only fail in the middle of a document.
      if (![...REQUIRED, ...provider.capabilities].every(c => provider.capabilities.includes(c) && typeof provider[METHODS[c]] === "function")) {
        throw new FiscalResolutionError("INVALID_PROVIDER");
      }
      this.providers.set(provider.code, provider);
    }
  }

  /** Whether this deployment carries the adapter. Says nothing about approval or activation. */
  installed(code: FiscalProviderCode, environment: FiscalEnvironment): FiscalProvider | null {
    const provider = this.providers.get(code);
    return provider?.environments.includes(environment) ? provider : null;
  }

  resolve(input: {
    readonly empresaId: string;
    readonly connectionId: string;
    readonly environment: FiscalEnvironment;
    readonly connection: FiscalConnection;
    readonly capability: FiscalCapability;
  }): { readonly provider: FiscalProvider; readonly context: FiscalTenantContext } {
    const { connection, empresaId, connectionId, environment, capability } = input;
    if (!empresaId || empresaId !== connection.empresaId) throw new FiscalResolutionError("TENANT_MISMATCH");
    if (!connectionId || connectionId !== connection.connectionId) throw new FiscalResolutionError("CONNECTION_MISMATCH");
    if (environment !== connection.environment) throw new FiscalResolutionError("ENVIRONMENT_MISMATCH");
    if (connection.status !== "active" && !READS.includes(capability)) throw new FiscalResolutionError("CONNECTION_DISABLED");
    if (environment !== "sandbox") throw new FiscalResolutionError("PRODUCTION_DISABLED");
    const provider = this.providers.get(connection.providerCode);
    if (!provider || !provider.environments.includes(environment)) throw new FiscalResolutionError("PROVIDER_UNAVAILABLE");
    if (!provider.capabilities.includes(capability) || !connection.approvedCapabilities.includes(capability)) throw new FiscalResolutionError("CAPABILITY_UNSUPPORTED");
    return { provider, context: { empresaId, connectionId, environment } };
  }
}
