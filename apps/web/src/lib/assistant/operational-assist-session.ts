/** Aggregate Assist experience instrumentation.
 * Closed-enum dimensions only (event × presentation × kind × source) and
 * duration buckets: no identifiers, messages, URLs or finding content.
 * Aggregates persist locally in the same browser so shown/deferred/opened/
 * resolved/abandoned and time-to-resolve survive a refresh; nothing is sent
 * over the network — transport stays gated by the privacy review that
 * governs the Balcão telemetry precedent.
 *
 * Metric definitions (event counts, not unique findings: without
 * identifiers the same finding cannot be deduplicated across openings, so
 * every rate below is an event ratio over the local aggregate):
 * - efficacyOpened  = verified / opened. `opened` is recorded once per
 *   finding actually presented in the host (queue items only when reached),
 *   `verified` only when revalidation after a user save confirms the
 *   finding is gone. Partial progress is `still_pending`, never verified.
 * - efficacyShown   = verified / shown. `shown` is the ambient suggestion;
 *   verified also arrives via estado/alerta/queue, so this is an upper-bound
 *   ambient conversion, not a per-finding funnel.
 * - falseAlert      = opened (or shown) and revalidation confirms the
 *   finding no longer exists although the user did not resolve it in this
 *   session (resolved elsewhere, stale snapshot, already fixed). It is
 *   distinct from `verified` and from `unavailable` (state unconfirmable).
 *   falseAlertRate = false_alert / opened.
 * - abandonment     = abandoned (closed while still pending) +
 *   repeated_deferral (the deferral count for a finding reaches 2 without a
 *   verified in between; recorded once, at the crossing, by whoever owns
 *   the deferral count). A single deferral is postponement, not abandonment.
 * - recurrence      = recurred (finding ready again after a verified in
 *   this session) + recurred_after_deferral (a deferred finding returns
 *   and is shown/opened again). Rates use verified and deferred as their
 *   respective denominators.
 * Rates are null when the denominator is zero — never 0/0 dressed as 0%. */
export const ASSIST_EVENTS = ["shown","deferred","opened","verified","still_pending","unavailable","abandoned","recurred","skipped","assigned","false_alert","repeated_deferral","recurred_after_deferral"] as const;
export type AssistEvent = typeof ASSIST_EVENTS[number];
export const ASSIST_PRESENTATIONS = ["inline","popover","modal","workspace","ambient"] as const;
export type AssistPresentation = typeof ASSIST_PRESENTATIONS[number];
export const ASSIST_SOURCES = ["ambient","host","queue","radar","estado","alerta"] as const;
export type AssistSource = typeof ASSIST_SOURCES[number];
export type AssistMetricDimensions = { presentation?: AssistPresentation; kind?: string; source?: AssistSource };
const KINDS = new Set(["prices","financial-start","teachers","timetables","banking","evaluation","assessment-realization","council-minutes","grades-launch","calendar","curriculum","academic","fee-review"]);
export const ASSIST_DURATION_BUCKETS = ["<10s","10-60s","1-5m","5-30m",">30m"] as const;
export function assistDurationBucket(elapsedMs: number): typeof ASSIST_DURATION_BUCKETS[number] | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return null;
  if (elapsedMs < 10_000) return "<10s";
  if (elapsedMs < 60_000) return "10-60s";
  if (elapsedMs < 300_000) return "1-5m";
  if (elapsedMs < 1_800_000) return "5-30m";
  return ">30m";
}
const STORAGE_KEY = "klasse:assist-metrics:v1";
type Aggregate = { counts: Record<string, number>; buckets: Record<string, number> };
function loadAggregate(): Aggregate {
  try {
    if (typeof window === "undefined") return { counts: {}, buckets: {} };
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<Aggregate> : null;
    // Underscore included: still_pending/false_alert keys were previously
    // filtered out on reload, silently losing those aggregate counts.
    const clean = (value: unknown) => Object.fromEntries(
      Object.entries((value && typeof value === "object" ? value : {}) as Record<string, unknown>)
        .filter(([key, n]) => /^[a-z0-9:<>_-]+$/i.test(key) && Number.isSafeInteger(n) && (n as number) >= 0),
    ) as Record<string, number>;
    return { counts: clean(parsed?.counts), buckets: clean(parsed?.buckets) };
  } catch { return { counts: {}, buckets: {} }; }
}

export type AssistDerivedMetrics = {
  totals: Record<AssistEvent, number>;
  /** verified / opened; null without openings. */
  efficacyOpened: number | null;
  /** verified / shown (ambient upper-bound conversion); null without shown. */
  efficacyShown: number | null;
  /** false_alert / opened; null without openings. */
  falseAlertRate: number | null;
  /** abandoned + repeated_deferral. */
  abandonment: number;
  /** abandonment / opened; null without openings. */
  abandonmentRate: number | null;
  /** recurred + recurred_after_deferral. */
  recurrence: number;
  /** recurred / verified; null without verified. */
  recurrenceAfterVerifiedRate: number | null;
  /** recurred_after_deferral / deferred; null without deferred. */
  recurrenceAfterDeferralRate: number | null;
  /** Per-presentation event totals and efficacy, for modality comparison. */
  byPresentation: Record<string, { shown: number; opened: number; verified: number; falseAlert: number; abandoned: number; deferred: number; efficacyOpened: number | null }>;
};

const ratio = (numerator: number, denominator: number) => denominator > 0 ? numerator / denominator : null;

/** Pure derivation over aggregate counts (`event:presentation:kind:source`).
 * Unknown events/presentations in persisted data are ignored, so aggregates
 * written by older or newer builds stay readable without a version bump:
 * new events simply start at zero in old data. */
export function deriveAssistMetrics(counts: Record<string, number>): AssistDerivedMetrics {
  const totals = Object.fromEntries(ASSIST_EVENTS.map(event => [event, 0])) as Record<AssistEvent, number>;
  const byPresentation: AssistDerivedMetrics["byPresentation"] = {};
  for (const [key, n] of Object.entries(counts)) {
    if (!Number.isSafeInteger(n) || n < 0) continue;
    const [event, presentation] = key.split(":");
    if (!(ASSIST_EVENTS as readonly string[]).includes(event)) continue;
    totals[event as AssistEvent] += n;
    if (!(ASSIST_PRESENTATIONS as readonly string[]).includes(presentation)) continue;
    const bucket = byPresentation[presentation] ??= { shown: 0, opened: 0, verified: 0, falseAlert: 0, abandoned: 0, deferred: 0, efficacyOpened: null };
    if (event === "shown") bucket.shown += n;
    else if (event === "opened") bucket.opened += n;
    else if (event === "verified") bucket.verified += n;
    else if (event === "false_alert") bucket.falseAlert += n;
    else if (event === "abandoned" || event === "repeated_deferral") bucket.abandoned += n;
    else if (event === "deferred") bucket.deferred += n;
  }
  for (const bucket of Object.values(byPresentation)) bucket.efficacyOpened = ratio(bucket.verified, bucket.opened);
  const abandonment = totals.abandoned + totals.repeated_deferral;
  return {
    totals,
    efficacyOpened: ratio(totals.verified, totals.opened),
    efficacyShown: ratio(totals.verified, totals.shown),
    falseAlertRate: ratio(totals.false_alert, totals.opened),
    abandonment,
    abandonmentRate: ratio(abandonment, totals.opened),
    recurrence: totals.recurred + totals.recurred_after_deferral,
    recurrenceAfterVerifiedRate: ratio(totals.recurred, totals.verified),
    recurrenceAfterDeferralRate: ratio(totals.recurred_after_deferral, totals.deferred),
    byPresentation,
  };
}

export function createAssistSessionMetrics() {
  const counts = Object.fromEntries(ASSIST_EVENTS.map(event=>[event,0])) as Record<AssistEvent,number>;
  const aggregate = loadAggregate();
  let durationMs=0, timed=0;
  const persist = () => {
    try { if (typeof window !== "undefined") window.localStorage.setItem(STORAGE_KEY, JSON.stringify(aggregate)); } catch { /* aggregate only */ }
  };
  return {
    record(event:AssistEvent, elapsedMs?:number, dimensions?:AssistMetricDimensions) {
      counts[event]++;
      const presentation = dimensions?.presentation && ASSIST_PRESENTATIONS.includes(dimensions.presentation) ? dimensions.presentation : "unspecified";
      const kind = dimensions?.kind && KINDS.has(dimensions.kind) ? dimensions.kind : "unknown";
      const source = dimensions?.source && ASSIST_SOURCES.includes(dimensions.source) ? dimensions.source : "host";
      const key = `${event}:${presentation}:${kind}:${source}`;
      aggregate.counts[key] = (aggregate.counts[key] ?? 0) + 1;
      if(event==="verified" && typeof elapsedMs==="number" && Number.isFinite(elapsedMs) && elapsedMs>=0){
        durationMs+=Math.min(elapsedMs,24*60*60*1000);timed++;
        const bucket = assistDurationBucket(elapsedMs);
        if (bucket) aggregate.buckets[`${presentation}:${kind}:${bucket}`] = (aggregate.buckets[`${presentation}:${kind}:${bucket}`] ?? 0) + 1;
      }
      persist();
    },
    snapshot:()=>({counts:{...counts},verifiedDurationMs:durationMs,timedVerifications:timed,
      aggregate:{counts:{...aggregate.counts},durationBuckets:{...aggregate.buckets}},
      // Derived over the persisted local aggregate (cumulative in this
      // browser), not only this session's counts.
      derived:deriveAssistMetrics(aggregate.counts)}),
    reset(){for(const event of ASSIST_EVENTS)counts[event]=0;durationMs=0;timed=0;},
  };
}
export type AssistSessionMetrics=ReturnType<typeof createAssistSessionMetrics>;

/** Explicit deferrals increase the cooldown; silence/interruption is not rejection. */
export function nextAssistDeferral(previous:number, now:number) {
  const count=Math.min(3,Math.max(0,Number.isFinite(previous)?Math.floor(previous):0)+1);
  return {count,until:now+2**count*60*60*1000};
}
