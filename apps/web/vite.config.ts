import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { createHash } from "node:crypto";
import { patchCssModules } from "vite-css-modules";
import path from "node:path";
import { qaFiscalAcquirerBuildDefault } from "./src/lib/fiscal/providers/sandbox-build";

// vinext reads NEXT_PUBLIC_* at compilation; default only for the QA project.
const fiscalAcquirerPublic = qaFiscalAcquirerBuildDefault(process.env);
if (fiscalAcquirerPublic !== undefined) process.env.NEXT_PUBLIC_FISCAL_ACQUIRER_SANDBOX = fiscalAcquirerPublic;

export default defineConfig({
  // Production Workers have a 60 MiB aggregate source-map upload limit.
  build: { sourcemap: process.env.KLASSE_CF_TARGET !== "production" },
  plugins: [
    patchCssModules({ exportMode: "default" }),
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
  css: {
    modules: {
      generateScopedName(name: string, filename: string) {
        const relativePath = path.relative(import.meta.dirname, filename.replace(/\?.*$/, "")).replaceAll("\\", "/");
        return `_${name}_${createHash("sha256").update(relativePath).digest("hex").slice(0, 7)}`;
      },
    },
  },
});
