/** Institutional signature approved by KLASSE, from assinatura-klasse.html.
 * HTML is email-safe tables + inline styles; no scripts, tracking or external fonts.
 * Keep the public logo and text fallback, and never sign twice.
 */
export const KLASSE_SIGNATURE_HTML = "<table data-klasse-signature=\"institutional-v1\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td valign=\"top\" style=\"padding:2px 18px 0 0;\"><img src=\"https://app.klasse.ao/logo-klasse-ui.png\" width=\"64\" height=\"64\" alt=\"KLASSE\" style=\"display:block;border:0;width:64px;height:64px;\"></td><td valign=\"top\"><table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td class=\"k-verde\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:24px;font-weight:bold;color:#2B7D48;\">KLASSE</td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\">Sistema de gestão escolar</td></tr><tr><td style=\"padding:9px 0;\"><table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td width=\"28\" height=\"2\" bgcolor=\"#E3B23C\" style=\"width:28px;height:2px;font-size:0;line-height:2px;background-color:#E3B23C;\">&nbsp;</td></tr></table></td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\"><a class=\"k-verde\" href=\"tel:+244933349106\" style=\"color:#2B7D48;text-decoration:none;\">+244&nbsp;933&nbsp;349&nbsp;106</a><span style=\"color:#6B7A72;\">&nbsp; · &nbsp;</span><a class=\"k-verde\" href=\"https://www.klasse.ao\" style=\"color:#2B7D48;text-decoration:none;font-weight:bold;\">www.klasse.ao</a></td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\"><a class=\"k-verde\" href=\"mailto:contato@klasse.ao\" style=\"color:#2B7D48;text-decoration:none;\">contato@klasse.ao</a></td></tr></table></td></tr></table>";
export const KLASSE_SIGNATURE_BLOCK = "<div style=\"margin:24px 0 0;\"><table data-klasse-signature=\"institutional-v1\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td valign=\"top\" style=\"padding:2px 18px 0 0;\"><img src=\"https://app.klasse.ao/logo-klasse-ui.png\" width=\"64\" height=\"64\" alt=\"KLASSE\" style=\"display:block;border:0;width:64px;height:64px;\"></td><td valign=\"top\"><table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td class=\"k-verde\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:24px;font-weight:bold;color:#2B7D48;\">KLASSE</td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\">Sistema de gestão escolar</td></tr><tr><td style=\"padding:9px 0;\"><table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" role=\"presentation\" style=\"border-collapse:collapse;\"><tr><td width=\"28\" height=\"2\" bgcolor=\"#E3B23C\" style=\"width:28px;height:2px;font-size:0;line-height:2px;background-color:#E3B23C;\">&nbsp;</td></tr></table></td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\"><a class=\"k-verde\" href=\"tel:+244933349106\" style=\"color:#2B7D48;text-decoration:none;\">+244&nbsp;933&nbsp;349&nbsp;106</a><span style=\"color:#6B7A72;\">&nbsp; · &nbsp;</span><a class=\"k-verde\" href=\"https://www.klasse.ao\" style=\"color:#2B7D48;text-decoration:none;font-weight:bold;\">www.klasse.ao</a></td></tr><tr><td class=\"k-muted\" style=\"font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6B7A72;\"><a class=\"k-verde\" href=\"mailto:contato@klasse.ao\" style=\"color:#2B7D48;text-decoration:none;\">contato@klasse.ao</a></td></tr></table></td></tr></table></div>";
export const KLASSE_SIGNATURE_TEXT = "KLASSE\nSistema de gestão escolar\n+244 933 349 106 · www.klasse.ao\ncontato@klasse.ao";

export function hasKlasseSignature(html: string): boolean {
  return /data-klasse-signature=["']institutional-v1["']/i.test(html)
    || (html.includes("https://app.klasse.ao/logo-klasse-ui.png")
      && html.includes("tel:+244933349106") && html.includes("https://www.klasse.ao"));
}

/** For legacy automatic HTML fragments; structured templates place the same block in their card. */
export function withKlasseSignatureHtml(html: string): string {
  if (hasKlasseSignature(html)) return html;
  const close = html.search(/<\/body\s*>/i);
  return close < 0
    ? html + KLASSE_SIGNATURE_BLOCK
    : html.slice(0, close) + KLASSE_SIGNATURE_BLOCK + html.slice(close);
}

export function withKlasseSignatureText(text: string): string {
  const normalized = text.replace(/\u00a0|&nbsp;|&#160;/g, " ").replace(/\s+/g, " ");
  // React Email's plain-text renderer can include URLs next to link labels.
  if (normalized.includes("Sistema de gestão escolar")
      && (normalized.includes("+244 933 349 106") || normalized.includes("+244933349106"))
      && normalized.includes("www.klasse.ao") && normalized.includes("contato@klasse.ao")) return text;
  return [text.trimEnd(), KLASSE_SIGNATURE_TEXT].filter(Boolean).join("\n\n");
}
