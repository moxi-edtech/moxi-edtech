// apps/web/src/lib/email-layout.ts
// Shell único dos e-mails KLASSE, sem dependências de envio: quem só
// constrói HTML (ex.: deliver-access-invitation) importa daqui sem
// arrastar Resend/react-email do mailer. mailer.ts re-exporta.

import { getBranding } from './branding'

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

/**
 * Layout único dos e-mails KLASSE (mesma forma do template Auth de reset):
 * cartão em tabela 560px, marca verde, acção dourada, rodapé comum.
 * Tabelas + estilos inline: é o que clientes de e-mail renderizam igual.
 */
export function buildKlasseEmailHtml(args: {
  title: string
  /** HTML já escapado pelo chamador. Alternativa: `text`. */
  bodyHtml?: string
  /** Texto simples: parágrafos por linha em branco, URLs clicáveis, tudo escapado. */
  text?: string
  action?: { label: string; url: string } | null
  footerNote?: string | null
}): string {
  const brand = getBranding()
  const body = args.bodyHtml ?? textToEmailHtml(args.text ?? '')
  const action = args.action?.url
    ? `<p style="margin:24px 0;text-align:center;"><a href="${escapeHtml(args.action.url)}" style="display:inline-block;background:#E3B23C;color:#020617;text-decoration:none;padding:12px 24px;border-radius:12px;font-weight:bold;font-size:14px;">${escapeHtml(args.action.label)}</a></p>`
    : ''
  const header = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.name)}" style="height:32px;width:auto;" />`
    : `<span style="color:#1F6B3B;font-size:24px;font-weight:bold;letter-spacing:0.5px;">${escapeHtml(brand.name)}</span>`
  return `<!doctype html><html lang="pt"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body style="margin:0;background:#f8fafc;color:#020617;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;"><tr><td style="padding:28px;"><p style="margin:0 0 24px;">${header}</p><h1 style="font-size:22px;line-height:1.3;color:#1F6B3B;margin:0 0 16px;">${escapeHtml(args.title)}</h1><div style="font-size:15px;line-height:1.6;color:#334155;">${body}</div>${action}<p style="border-top:1px solid #e2e8f0;padding-top:16px;margin:24px 0 0;color:#475569;font-size:12px;line-height:1.6;">${args.footerNote ? `${escapeHtml(args.footerNote)}<br />` : ''}KLASSE · Plataforma de Gestão Escolar · <a href="https://www.klasse.ao" style="color:#1F6B3B;text-decoration:none;">www.klasse.ao</a>${brand.supportEmail ? `<br />Suporte: <a href="mailto:${escapeHtml(brand.supportEmail)}" style="color:#1F6B3B;text-decoration:none;">${escapeHtml(brand.supportEmail)}</a>` : ''}<br />© 2026 Moxi Soluções. Todos os direitos reservados.</p></td></tr></table></td></tr></table></body></html>`
}

function textToEmailHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => {
      const escaped = escapeHtml(paragraph)
        .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#1F6B3B;font-weight:600;">$1</a>')
        .replace(/\n/g, '<br />')
      return `<p style="margin:0 0 12px;">${escaped}</p>`
    })
    .join('')
}
