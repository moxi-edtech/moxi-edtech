import type { SmsProvider } from "./contract";
import { createTwilioProvider } from "./twilio";

// Technical integrations only. The school brings its own account; KLASSE contracts nothing.
export const installedSmsProviders = (): SmsProvider[] => [createTwilioProvider()];
export const findSmsProvider = (code: string, providers = installedSmsProviders()) => providers.find((item) => item.code === code) ?? null;
