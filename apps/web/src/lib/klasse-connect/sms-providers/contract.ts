export type SmsConnection = { account: string; sender: string; secret: string };
export type SmsMessage = { destination: string; body: string };
export type SmsSendResult =
  | { kind: "accepted"; message: string }
  /** The provider answered that it did not take the message. `refused` means the credentials no longer work. */
  | { kind: "not_sent"; refused?: boolean }
  /** No trustworthy answer. The message may exist: look it up, never send again. */
  | { kind: "uncertain" };
export type SmsDelivery = { state: "pending" | "delivered" | "failed"; cost?: string; currency?: string };

export type SmsProvider = {
  code: string;
  label: string;
  accountLabel: string;
  secretLabel: string;
  validAccount(value: string): boolean;
  validSecret(value: string): boolean;
  validSender(value: string): boolean;
  /** Reads the account. Must never create a message. */
  check(connection: SmsConnection): Promise<"ok" | "refused" | "unavailable">;
  send(connection: SmsConnection, message: SmsMessage): Promise<SmsSendResult>;
  /** Exactly one matching message, or null. Ambiguity is null. */
  find(connection: SmsConnection, message: SmsMessage & { startedAt: string }): Promise<string | null>;
  delivery(connection: SmsConnection, message: string): Promise<SmsDelivery | null>;
};
