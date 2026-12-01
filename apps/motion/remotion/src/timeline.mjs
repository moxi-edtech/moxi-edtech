export const LENGTH_SECONDS = 14;
export const TYPING_START = .65;
export const TYPING_END = 5.5;
export const EQUATION_START = 6.1;
export const FRACTION_START = 10.1;
export const equation = ['2','x','+','4','=','1','2'];
export const fraction = ['3','4','+','2','3','−','1','6'];
export const canonicalKey = (s) => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function eventState(sequence, elapsed, interval) {
  if (!Number.isFinite(elapsed) || !Number.isFinite(interval) || interval <= 0) throw new RangeError('Invalid clock');
  const count = Math.max(0, Math.min(sequence.length, Math.floor(elapsed / interval) + 1));
  const active = elapsed >= 0 && count > 0 && elapsed < sequence.length * interval && elapsed - (count - 1) * interval < Math.min(interval * .75, .12);
  return {count, typed: sequence.slice(0,count), activeKey: active ? sequence[count-1] : ''};
}
export function typingState(prompt, seconds) {
  const chars=Array.from(prompt);
  return eventState(chars, seconds-TYPING_START, (TYPING_END-TYPING_START)/Math.max(1,chars.length));
}
export function equationState(seconds) {return eventState(equation,seconds-EQUATION_START,.45);}
export function fractionState(seconds) {return eventState(fraction,seconds-FRACTION_START,.36);}
