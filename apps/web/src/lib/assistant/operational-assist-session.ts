/** Aggregate Assist experience instrumentation.
 * Closed-enum dimensions only (event × presentation × kind × source) and
 * duration buckets: no identifiers, messages, URLs or finding content.
 * Aggregates persist locally in the same browser so shown/deferred/opened/
 * resolved/abandoned and time-to-resolve survive a refresh; nothing is sent
 * over the network — transport stays gated by the privacy review that
 * governs the Balcão telemetry precedent. */
export const ASSIST_EVENTS = ["shown","deferred","opened","verified","still_pending","unavailable","abandoned","recurred","skipped","assigned"] as const;
export type AssistEvent = typeof ASSIST_EVENTS[number];
export const ASSIST_PRESENTATIONS = ["inline","popover","modal","workspace","ambient"] as const;
export type AssistPresentation = typeof ASSIST_PRESENTATIONS[number];
export const ASSIST_SOURCES = ["ambient","host","queue","radar","estado","alerta"] as const;
export type AssistSource = typeof ASSIST_SOURCES[number];
export type AssistMetricDimensions = { presentation?: AssistPresentation; kind?: string; source?: AssistSource };
const KINDS = new Set(["prices","financial-start","teachers","timetables","banking","evaluation","assessment-realization","council-minutes","calendar","curriculum","academic","fee-review"]);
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
    const clean = (value: unknown) => Object.fromEntries(
      Object.entries((value && typeof value === "object" ? value : {}) as Record<string, unknown>)
        .filter(([key, n]) => /^[a-z0-9:<>-]+$/i.test(key) && Number.isSafeInteger(n) && (n as number) >= 0),
    ) as Record<string, number>;
    return { counts: clean(parsed?.counts), buckets: clean(parsed?.buckets) };
  } catch { return { counts: {}, buckets: {} }; }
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
      aggregate:{counts:{...aggregate.counts},durationBuckets:{...aggregate.buckets}}}),
    reset(){for(const event of ASSIST_EVENTS)counts[event]=0;durationMs=0;timed=0;},
  };
}
export type AssistSessionMetrics=ReturnType<typeof createAssistSessionMetrics>;

/** Explicit deferrals increase the cooldown; silence/interruption is not rejection. */
export function nextAssistDeferral(previous:number, now:number) {
  const count=Math.min(3,Math.max(0,Number.isFinite(previous)?Math.floor(previous):0)+1);
  return {count,until:now+2**count*60*60*1000};
}
