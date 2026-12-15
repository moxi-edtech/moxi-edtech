import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ASSIST_EVENTS,
  ASSIST_PRESENTATIONS,
  ASSIST_SOURCES,
  assistDurationBucket,
  createAssistSessionMetrics,
  deriveAssistMetrics,
} from "../../src/lib/assistant/operational-assist-session";
import { contextualResolutionPolicy, feeResolutionPolicy } from "../../src/lib/setupContextualResolution";

/**
 * S7 Frente B definitions. Rates are event ratios over the local aggregate
 * (no identifiers, so no per-finding deduplication is possible or claimed):
 * efficacy = verified/opened and verified/shown; false alert = revalidation
 * confirms absence without a user resolution in the session; abandonment =
 * abandoned + repeated_deferral (2nd deferral without verified); recurrence
 * = recurred after verified + recurred_after_deferral after a deferral.
 */

test("derived efficacy, false-alert, abandonment and recurrence rates", () => {
  const derived = deriveAssistMetrics({
    "shown:ambient:teachers:ambient": 10,
    "opened:workspace:teachers:queue": 8,
    "opened:modal:prices:estado": 2,
    "verified:workspace:teachers:queue": 4,
    "verified:modal:prices:estado": 1,
    "false_alert:modal:prices:alerta": 1,
    "abandoned:workspace:teachers:queue": 2,
    "repeated_deferral:workspace:teachers:queue": 1,
    "deferred:ambient:teachers:ambient": 4,
    "recurred:workspace:teachers:host": 1,
    "recurred_after_deferral:workspace:teachers:estado": 1,
    "still_pending:workspace:teachers:queue": 3,
  });
  assert.equal(derived.totals.opened, 10);
  assert.equal(derived.totals.verified, 5);
  assert.equal(derived.efficacyOpened, 0.5);
  assert.equal(derived.efficacyShown, 0.5);
  assert.equal(derived.falseAlertRate, 0.1);
  // A single deferral is postponement; only abandoned + the repeated-
  // deferral crossing count as abandonment.
  assert.equal(derived.abandonment, 3);
  assert.equal(derived.abandonmentRate, 0.3);
  assert.equal(derived.recurrence, 2);
  assert.equal(derived.recurrenceAfterVerifiedRate, 0.2);
  assert.equal(derived.recurrenceAfterDeferralRate, 0.25);
  // Modality comparison uses the real presentation dimension.
  assert.equal(derived.byPresentation.workspace.efficacyOpened, 0.5);
  assert.equal(derived.byPresentation.modal.efficacyOpened, 0.5);
  assert.equal(derived.byPresentation.modal.falseAlert, 1);
  assert.equal(derived.byPresentation.ambient.shown, 10);
  assert.equal(derived.byPresentation.ambient.efficacyOpened, null);
});

test("rates are null, never 0/0, and old aggregates read as zero for new events", () => {
  const empty = deriveAssistMetrics({});
  assert.equal(empty.efficacyOpened, null);
  assert.equal(empty.efficacyShown, null);
  assert.equal(empty.falseAlertRate, null);
  assert.equal(empty.abandonmentRate, null);
  assert.equal(empty.recurrenceAfterVerifiedRate, null);
  assert.equal(empty.recurrenceAfterDeferralRate, null);
  // Aggregate written before false_alert/repeated_deferral existed.
  const legacy = deriveAssistMetrics({ "opened:modal:banking:host": 2, "verified:modal:banking:host": 2 });
  assert.equal(legacy.totals.false_alert, 0);
  assert.equal(legacy.totals.repeated_deferral, 0);
  assert.equal(legacy.efficacyOpened, 1);
  // Unknown events and corrupt counts are ignored, not trusted.
  const dirty = deriveAssistMetrics({
    "opened:modal:banking:host": 1,
    "mystery:modal:banking:host": 99,
    "verified:modal:banking:host": -1,
    "verified:workspace:teachers:queue": 1.5,
  } as Record<string, number>);
  assert.equal(dirty.totals.opened, 1);
  assert.equal(dirty.totals.verified, 0);
});

test("duration buckets keep their boundaries", () => {
  assert.equal(assistDurationBucket(0), "<10s");
  assert.equal(assistDurationBucket(9_999), "<10s");
  assert.equal(assistDurationBucket(10_000), "10-60s");
  assert.equal(assistDurationBucket(59_999), "10-60s");
  assert.equal(assistDurationBucket(60_000), "1-5m");
  assert.equal(assistDurationBucket(300_000), "5-30m");
  assert.equal(assistDurationBucket(1_800_000), ">30m");
  assert.equal(assistDurationBucket(-1), null);
  assert.equal(assistDurationBucket(Number.POSITIVE_INFINITY), null);
});

test("recorded keys carry only closed dimensions, never identifiers", () => {
  const metrics = createAssistSessionMetrics();
  metrics.record("opened", undefined, { presentation: "workspace", kind: "teachers", source: "queue" });
  metrics.record("false_alert", undefined, { presentation: "modal", kind: "prices", source: "alerta" });
  metrics.record("repeated_deferral", undefined, { presentation: "workspace", kind: "teachers", source: "queue" });
  metrics.record("recurred_after_deferral", undefined, { presentation: "workspace", kind: "teachers", source: "estado" });
  // Identifier-shaped values passed by mistake are coerced away.
  metrics.record("verified", 30_000, {
    presentation: "school-123" as never,
    kind: "actor-456",
    source: "https://example.invalid" as never,
  });
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.counts.false_alert, 1);
  assert.equal(snapshot.derived.totals.repeated_deferral, 1);
  assert.equal(snapshot.aggregate.counts["verified:unspecified:unknown:host"], 1);
  const keyPattern = new RegExp(
    `^(${ASSIST_EVENTS.join("|")}):(${ASSIST_PRESENTATIONS.join("|")}|unspecified):([a-z-]+|unknown):(${ASSIST_SOURCES.join("|")})$`,
  );
  for (const key of Object.keys(snapshot.aggregate.counts)) {
    assert.match(key, keyPattern);
    assert.ok(!key.includes("school-123") && !key.includes("actor-456") && !key.includes("example"));
  }
  for (const key of Object.keys(snapshot.aggregate.durationBuckets)) {
    assert.match(key, /^[a-z]+:[a-z-]+:(<10s|10-60s|1-5m|5-30m|>30m)$/);
  }
});

test("every modality with a real case is mapped; inline has none by design", () => {
  // Modal: bounded domain forms. Workspace: several entities/steps.
  assert.equal(contextualResolutionPolicy("FINANCE_PRICING_MISSING")?.presentation, "modal");
  assert.equal(contextualResolutionPolicy("FINANCE_ZERO_PRICE_REVIEW")?.presentation, "modal");
  assert.equal(contextualResolutionPolicy("FINANCE_IBAN_MISSING")?.presentation, "modal");
  for (const code of [
    "TEAM_TEACHERS_MISSING",
    "HORARIOS_SLOTS_MISSING",
    "FINANCE_START_PENDING",
    "NO_AVALIACAO_MODEL",
    "ASSESSMENT_REALIZATION_PENDING",
    "CONFIGURE_ANO_LETIVO",
    "NO_CURRICULO_DRAFT",
    "NO_TURMAS",
  ]) {
    assert.equal(contextualResolutionPolicy(code)?.presentation, "workspace", code);
  }
  // Popover: only the unambiguous general re-enrolment fee; every other
  // fee review stays in the workspace. Risk is never remapped by quota.
  const review = { code: "rematricula-catalogo", title: "t", detail: "d", view: "catalogo", actionLabel: "Configurar" } as never;
  const facts = { offers: 4, matricula_zero: 0, confirmacao_zero: 0, confirmacao_sem_valor_proprio: 2, servico_rematricula: { valor_base: null } } as never;
  assert.equal(feeResolutionPolicy(review, facts, true).presentation, "popover");
  assert.equal(feeResolutionPolicy(review, facts, false).presentation, "workspace");
  // Inline: no policy returns it. Reactivating it needs a single low-risk,
  // reversible field whose form already is the on-screen content, with
  // explicit submit and host revalidation (see AssistExperience header).
  for (const code of ["FINANCE_PRICING_MISSING", "FINANCE_IBAN_MISSING", "TEAM_TEACHERS_MISSING", "NO_TURMAS"]) {
    assert.notEqual(contextualResolutionPolicy(code)?.presentation, "inline", code);
  }
});

test("shared Assist components keep the a11y/mobile floor", () => {
  const source = readFileSync(new URL("../../src/components/assist/AssistExperience.tsx", import.meta.url), "utf8");
  // Touch targets at least 44px in both dimensions where icon-only.
  assert.match(source, /min-h-11 min-w-11/);
  assert.match(source, /const textButton =\s*\n\s*"inline-flex min-h-11 min-w-11/);
  // Visible focus, live regions, progress semantics, Escape, reduced motion.
  assert.match(source, /focus-visible:ring-4/);
  assert.match(source, /role="status"/);
  assert.match(source, /role="alert"/);
  assert.match(source, /role="progressbar"/);
  assert.match(source, /event\.key !== "Escape"/);
  assert.match(source, /motion-reduce:transition-none/);
  assert.match(source, /motion-reduce:animate-none/);
  // Popover stays inside narrow viewports and does not steal focus back
  // when dismissed by an outside press.
  assert.match(source, /w-\[min\(22rem,calc\(100vw-2rem\)\)\]/);
  assert.match(source, /setOpen\(false, false\)/);
  assert.match(source, /overscroll-contain/);
});
