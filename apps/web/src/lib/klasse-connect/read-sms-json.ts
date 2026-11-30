export async function readSmsJson(request: Request, limit: number) {
  const mediaType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") return { status: 415, error: "Formato inválido." } as const;

  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: "Pedido inválido." } as const;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        void reader.cancel().catch(() => {});
        return { status: 413, error: "Pedido demasiado grande." } as const;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const value: unknown = JSON.parse(text + decoder.decode());
    return { status: 200, value } as const;
  } catch {
    return { status: 400, error: "Pedido inválido." } as const;
  } finally {
    reader.releaseLock();
  }
}
