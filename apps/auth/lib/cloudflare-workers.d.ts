// The Cloudflare Vite plugin supplies the platform module at runtime. This
// minimal augmentation is only for the server-side QA Service binding.
declare module "cloudflare:workers" {
  export const env: {
    KLASSE_QA_AUTH_RESOLVER?: import("./qaIdentifierTransport").QaAppWorker;
  };
}
