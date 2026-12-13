/** null = omitted; undefined = invalid; otherwise canonical E.164. */
export function normalizeAngolanPhone(value: string | null | undefined): string | null | undefined {
  if (value == null || !value.trim()) return null;
  const cleaned = value.trim().replace(/[\s().-]/g, "");
  const national = cleaned.startsWith("+244") ? cleaned.slice(4) :
    cleaned.startsWith("00244") ? cleaned.slice(5) :
    /^244[0-9]{9}$/.test(cleaned) ? cleaned.slice(3) : cleaned;
  return /^[0-9]{9}$/.test(national) ? "+244" + national : undefined;
}
export function angolanPhoneInput(value: string): string {
  const digits = value.replace(/\D/g, "");
  const national = value.trim().startsWith("+244") ? digits.slice(3) :
    digits.startsWith("00244") ? digits.slice(5) :
    /^244[0-9]{9}$/.test(digits) ? digits.slice(3) : digits;
  if (value.trim().startsWith("+") && !value.trim().startsWith("+244")) return "+" + digits.slice(0, 15);
  return national.slice(0, 15);
}
export function formatAngolanPhone(value: string): string {
  return value.replace(/(\d{3})(?=\d)/g, "$1 ");
}
