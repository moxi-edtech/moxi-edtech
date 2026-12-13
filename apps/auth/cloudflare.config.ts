import { bindings, defineConfig, defineWorker } from "cf/config";

const production = process.env.KLASSE_CF_TARGET === "production";

export default defineConfig({
  worker: defineWorker({
    name: production ? "klasse-auth" : "klasse-auth-homologacao",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat"],
    // Explicit opt-in for the private staging pilot; production remains unchanged.
    ...(!production && process.env.KLASSE_CF_PLACEMENT_PILOT === "true"
      ? { placement: { region: "aws:eu-north-1" as const } }
      : {}),
    observability: { enabled: true, redactQueryString: true, logs: { enabled: true, headSamplingRate: 0.1 }, traces: { enabled: true, headSamplingRate: 0.05 } },
    ...(production ? { domains: ["auth.klasse.ao"], limits: { cpuMs: 1000, subrequests: 100 } } : {}),
    // Staging remains private until Access, environment isolation and runtime gates pass.
    workersDev: false,
    previewUrls: false,
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
