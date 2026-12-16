export const SUGGESTED_CLASS_CAPACITY = 70;
export function parseClassCapacity(raw:string):number|null {
 const value=raw.trim();
 if(!/^\d+$/.test(value))return null;
 const n=Number(value);
 return Number.isSafeInteger(n)&&n>=1&&n<=80?n:null;
}
