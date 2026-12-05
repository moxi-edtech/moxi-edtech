import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "klasse-landing-homologacao",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-11-23",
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
