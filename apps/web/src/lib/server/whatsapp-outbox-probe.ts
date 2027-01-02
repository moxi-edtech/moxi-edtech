/** Mensagens prontas a sair agora. Só lê: a reserva é feita pelo executor. */
export async function hasWhatsappOutboxWork(db: any, now = new Date()): Promise<boolean> {
  const { data, error } = await db
    .from("communication_outbox")
    .select("id")
    .eq("channel", "whatsapp")
    .in("status", ["approved", "queued"])
    .or(`next_retry_at.is.null,next_retry_at.lte.${now.toISOString()}`)
    .limit(1);
  return !error && (data ?? []).length > 0;
}
