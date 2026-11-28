"use server";

import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { requireSuperAdminRoute } from "@/lib/auth/requireSuperAdminRoute";

const BILLING_ACTIONS = [
  'BILLING_SUBSCRIPTION_UPDATED',
  'BILLING_SUBSCRIPTION_SUSPENDED',
  'BILLING_SUBSCRIPTION_REACTIVATED',
  'BILLING_RECEIPT_CONFIRMED',
  'BILLING_RECEIPT_REJECTED',
];

const fields = new Set(["plano", "ciclo", "valor_kz", "status", "data_inicio", "data_renovacao", "metodo_pagamento", "notas_internas"]);

export async function readBillingHistory() {
  const auth = await requireSuperAdminRoute();
  if (!auth.ok) return null;
  const { data, error } = await createServiceRoleClient().from("audit_logs")
    .select("id, created_at, acao, entity_id, escola_id, details")
    .eq("command_center_source", "server_operation").eq("portal", "super_admin").in("acao", BILLING_ACTIONS)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (error) return null;
  return data.map(({ details, ...event }) => {
    const changed = details && typeof details === "object" && !Array.isArray(details) ? details.changed_fields : null;
    const changedFields = Array.isArray(changed) ? changed.filter((field): field is string => typeof field === "string" && fields.has(field)) : [];
    return { ...event, changedFields };
  });
}
