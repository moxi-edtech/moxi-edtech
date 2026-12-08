# School setup — contextual resolution foundation

## Read/write contract

The existing authorized setup/state endpoint calls the existing overview RPC.
The readiness SQL uses the canonical price resolver once per distinct offer.
The same classified relation yields metrics and exact targets; only authorized
school administrators/finance operators (or existing super-admin overview
authority) receive the resolution snapshot. Public/partner handoffs keep the
summary-only contract. The private overloads have no grants to client roles.

The active year and session, rule scope, missing fields, current values and
optimistic concurrency version are carried by the snapshot. PendingPriceResolution
consumes that snapshot; it performs no catalogue GET, no polling and no Realtime.
Offers sharing a price rule are grouped with explicit scope impact. PriceRuleFields
and saveFinanceiroPriceRule are shared with the full pricing module. Existing
POST/PATCH authorization, RLS, optimistic concurrency and audit paths remain in
force. Price configuration does not regenerate or reprice existing bills.
A new zero-price rule still requires the existing explicit business workflow.

The existing short-lived setup cache deduplicates requests, normalizes known
school slug/UUID aliases and invalidates the affected school after a mutation.
Auth changes use the existing AppShell listener; invalidated requests cannot
repopulate cache or deliver results across actor epochs. Closing a price editor
without a write makes no read; success returns to the same hub and revalidates
once. No new dependency, API, polling or Realtime subscription.

## Validation and remaining gates

Local incremental PostgreSQL 17 fixture loads exact predecessor function bodies,
not the historical migration chain. Auth guards are fixture predicates; real
Supabase tenant/session/RLS and effective function source hashes must still be
validated in homologation before any production migration. Unit tests cover
shared scopes, due-only patch, missing price, explicit zero confirmation,
active year, stale response and cache invalidation.

This is the first reusable adapter. Banking still uses the existing protected
identity read because its writer currently submits the entire banking form;
academic, staff, timetable and financial-start resolution remain to be
adapted without duplicating their domain rules. Do not hide an unverified
diagnosis or automatically re-open the onboarding wizard.
