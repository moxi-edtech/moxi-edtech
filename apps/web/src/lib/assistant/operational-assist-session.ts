/** Session-only presentation preferences and aggregate instrumentation.
 * No identifiers, messages, URLs, persistence, network or business decisions. */
export const ASSIST_EVENTS = ["shown","deferred","opened","verified","still_pending","unavailable","abandoned","recurred","skipped"] as const;
export type AssistEvent = typeof ASSIST_EVENTS[number];
export function createAssistSessionMetrics() {
  const counts = Object.fromEntries(ASSIST_EVENTS.map(event=>[event,0])) as Record<AssistEvent,number>;
  let durationMs=0, timed=0;
  return {
    record(event:AssistEvent, elapsedMs?:number) {
      counts[event]++;
      if(event==="verified" && typeof elapsedMs==="number" && Number.isFinite(elapsedMs) && elapsedMs>=0){
        durationMs+=Math.min(elapsedMs,24*60*60*1000);timed++;
      }
    },
    snapshot:()=>({counts:{...counts},verifiedDurationMs:durationMs,timedVerifications:timed}),
    reset(){for(const event of ASSIST_EVENTS)counts[event]=0;durationMs=0;timed=0;},
  };
}
export type AssistSessionMetrics=ReturnType<typeof createAssistSessionMetrics>;

/** Explicit deferrals increase the cooldown; silence/interruption is not rejection. */
export function nextAssistDeferral(previous:number, now:number) {
  const count=Math.min(3,Math.max(0,Number.isFinite(previous)?Math.floor(previous):0)+1);
  return {count,until:now+2**count*60*60*1000};
}
