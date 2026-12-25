import { createServerClient, parseCookieHeader } from "@supabase/ssr";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
if (new URL(url).hostname !== "127.0.0.1" || !key) throw new Error("SWR fixture requires a disposable loopback Supabase.");

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [
    react(),
    {
      name: "fixture-authenticated-probe",
      configureServer(server) {
        server.middlewares.use("/api/warp-swr/read", async (req, res) => {
          try {
            // The real GoTrue endpoint verifies the browser SSR cookie. The
            // only body is a synthetic marker; no table reads or user records.
            const client = createServerClient(url, key, {
              cookies: {
                getAll: () => parseCookieHeader(req.headers.cookie ?? "").flatMap(cookie =>
                  cookie.value === undefined ? [] : [{ name: cookie.name, value: cookie.value }]),
              },
            });
            const { data: { user }, error } = await client.auth.getUser();
            res.statusCode = user && !error ? 200 : 401;
            res.setHeader("Cache-Control", "private, no-store");
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ authenticated: Boolean(user && !error) }));
          } catch {
            res.statusCode = 500;
            res.end(JSON.stringify({ authenticated: false }));
          }
        });
      },
    },
  ],
  define: {
    "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(url),
    "process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY": JSON.stringify(key),
    "process.env.NODE_ENV": JSON.stringify("development"),
    "process.env.NEXT_PUBLIC_KLASSE_COOKIE_DOMAIN": "undefined",
    "process.env.NEXT_PUBLIC_KLASSE_AUTH_COOKIE_DOMAIN": "undefined",
    "process.env.NEXT_PUBLIC_KLASSE_COOKIE_SAMESITE": "undefined",
    "process.env.NEXT_PUBLIC_KLASSE_AUTH_COOKIE_SAMESITE": "undefined",
  },
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  server: { host: "127.0.0.1", port: 4797, strictPort: true },
});
