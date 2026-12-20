// Server-to-server transport. Never use a NEXT_PUBLIC_* variable for this service.
export const NATIVE_LOGO_LIMIT = 2 * 1024 * 1024;
export const NATIVE_XML_LIMIT = 16 * 1024 * 1024;
export const NATIVE_PDF_LIMIT = 16 * 1024 * 1024;

export function useNativeProcessor() {
  return process.env.KLASSE_NATIVE_PROCESSOR_REQUIRED === "1" ||
    Boolean(process.env.KLASSE_NATIVE_PROCESSOR_URL || process.env.KLASSE_NATIVE_PROCESSOR_TOKEN);
}

// Cost policy: only isolated local tests may use the HTTP native processor.
// A production external processor requires an explicitly reviewed policy change.
export function nativeProcessorNetworkAllowed(base: string | undefined): boolean {
  if (process.env.NODE_ENV !== "test" || !base) return false;
  try {
    const target = new URL(base);
    return target.protocol === "http:" && target.hostname === "127.0.0.1" &&
      !target.username && !target.password && !target.search && !target.hash && target.pathname === "/";
  } catch { return false; }
}

export class NativeProcessorError extends Error {
  constructor(readonly status: number) { super("Processador de documentos indisponível."); }
}

export async function nativeProcessorRequest(
  operation: "logo" | "saft" | "pauta-geral" | "pauta-anual",
  body: BodyInit, contentType: string, maxResponse: number,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const base = process.env.KLASSE_NATIVE_PROCESSOR_URL;
  const token = process.env.KLASSE_NATIVE_PROCESSOR_TOKEN;
  if (!base || !nativeProcessorNetworkAllowed(base) || !token || token.length < 32) throw new NativeProcessorError(503);
  const target = new URL(base);
  const testLoopback = process.env.NODE_ENV === "test" && target.hostname === "127.0.0.1" && target.protocol === "http:";
  if ((!testLoopback && target.protocol !== "https:") || target.username || target.password || target.search || target.hash || target.pathname !== "/") {
    throw new NativeProcessorError(503);
  }
  const response = await fetch(new URL("/v1/" + operation, target), {
    method: "POST", redirect: "error", cache: "no-store",
    headers: { authorization: "Bearer " + token, "content-type": contentType },
    signal: AbortSignal.timeout(35_000), body,
  });
  if (!response.ok) { await response.body?.cancel(); throw new NativeProcessorError(response.status); }
  if (!response.body) throw new NativeProcessorError(502);
  const reader = response.body.getReader();
  const parts: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maxResponse) { await reader.cancel(); throw new NativeProcessorError(502); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
  return { bytes, contentType: response.headers.get("content-type") ?? "" };
}

export async function renderNativePauta(operation: "pauta-geral" | "pauta-anual", payload: unknown): Promise<Buffer> {
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > NATIVE_LOGO_LIMIT) throw new NativeProcessorError(413);
  const result = await nativeProcessorRequest(operation, body, "application/json", NATIVE_PDF_LIMIT);
  const bytes = Buffer.from(result.bytes);
  if (result.contentType !== "application/pdf" || bytes.subarray(0,5).toString("ascii") !== "%PDF-") throw new NativeProcessorError(502);
  return bytes;
}
