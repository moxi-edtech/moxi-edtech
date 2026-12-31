/** Link do WhatsApp para o contacto do CRM. Nove dígitos começados por 9 são números de Angola. */
export function whatsappUrl(phone: string | null | undefined): string | null {
  const raw = (phone ?? "").trim();
  const digits = raw.replace(/\D/g, "").replace(/^00/, "");
  const international = raw.startsWith("+") || raw.startsWith("00") || digits.startsWith("244");
  const number = /^9\d{8}$/.test(digits) ? "244" + digits : international ? digits : "";
  if (number.startsWith("244") ? !/^2449\d{8}$/.test(number) : !/^[1-9]\d{9,14}$/.test(number)) return null;
  return `https://wa.me/${number}?text=${encodeURIComponent("Olá! Daqui fala a equipa KLASSE.")}`;
}
