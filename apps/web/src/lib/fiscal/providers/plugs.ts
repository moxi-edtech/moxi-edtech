import { MockFiscalProvider } from "./mock.adapter";
import { FiscalProviderRegistry } from "./registry";
import type { FiscalProvider } from "./types";

/**
 * The adapters shipped in this deployment. Connecting a provider means adding its adapter here and
 * its reviewed row to public.fiscal_provider_plugs; nothing else in the module names a provider.
 */
export const createInstalledFiscalPlugs = (): readonly FiscalProvider[] => [new MockFiscalProvider()];

export const createFiscalPlugRegistry = () => new FiscalProviderRegistry(createInstalledFiscalPlugs());
