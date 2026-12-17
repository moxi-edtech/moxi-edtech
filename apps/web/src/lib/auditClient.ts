"use client";

export type AuditEvent = {
  escolaId?: string | null;
  portal:
    | "admin_escola"
    | "secretaria"
    | "financeiro"
    | "professor"
    | "aluno"
    | "super_admin"
    | "outro";
  acao: string;
  entity: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
};

export async function recordAuditClient(evt: AuditEvent) {
  try {
    if (!evt.entity) {
      console.warn("recordAuditClient chamado sem entity; ignorando log.");
      return;
    }

    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ escolaId: evt.escolaId, portal: evt.portal, acao: evt.acao, entity: evt.entity }),
    });

    if (!res.ok) console.warn("AUDIT_CLIENT_REQUEST_REJECTED");
  } catch {
    console.warn("AUDIT_CLIENT_REQUEST_FAILED");
  }
}
