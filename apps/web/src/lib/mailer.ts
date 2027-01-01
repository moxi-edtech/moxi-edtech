// apps/web/src/lib/mailer.ts
// Single source of truth for outbound email (Resend).

import { createElement } from 'react'
import { render } from '@react-email/render'
import { Resend } from 'resend'
import { getBranding } from './branding'
import { KLASSE_SIGNATURE_BLOCK, withKlasseSignatureHtml, withKlasseSignatureText } from '../../../../packages/design-tokens/src/email-signature'
import { KlasseWelcomeEmail } from '@/emails/KlasseWelcomeEmail'
import { BillingRenewalEmail } from '@/emails/BillingRenewalEmail'
import { KlasseLifecycleReminderEmail } from '@/emails/KlasseLifecycleReminderEmail'

export const EMAIL_TEMPLATES = [
  { id: 'onboarding', label: 'Boas-vindas (Onboarding Escola)' },
  { id: 'invite', label: 'Convite de Colaborador (Admin/Secretaria/Financeiro)' },
  { id: 'credentials', label: 'Dados de Acesso (Login/Senha)' },
  { id: 'reset_password', label: 'Redefinição de Senha' },
  { id: 'partnership_invite', label: 'Convite de Parceria (Simples)' },
  { id: 'influencer_access', label: 'Acesso ao Portal de Parceiros (PIN/Código)' },
] as const

export type EmailTemplateId = (typeof EMAIL_TEMPLATES)[number]['id']

export function getTemplatePreview(id: EmailTemplateId, args: any = {}) {
  switch (id) {
    case 'onboarding':
      return buildOnboardingEmail({
        escolaNome: 'Nome da Escola',
        onboardingUrl: 'https://app.klasse.ao',
        adminEmail: 'admin@escola.ao',
        adminNome: 'Gestor',
        plano: 'Profissional',
      })
    case 'invite':
      return buildInviteEmail({
        escolaNome: 'Nome da Escola',
        onboardingUrl: 'https://app.klasse.ao',
        convidadoEmail: 'user@escola.ao',
        convidadoNome: 'Colaborador',
        papel: 'secretaria',
      })
    case 'credentials':
      return buildCredentialsEmail({
        nome: 'Utilizador',
        email: 'user@escola.ao',
        senha_temp: '123456',
        escolaNome: 'Nome da Escola',
        loginUrl: 'https://app.klasse.ao/login',
      })
    case 'reset_password':
      return buildResetPasswordEmail({
        resetUrl: 'https://app.klasse.ao/reset',
        expiresEm: '1 hora',
      })
    case 'influencer_access':
      return buildAffiliateCredentialsEmail({
        nome: 'Parceiro',
        email: 'parceiro@email.com',
        codigo: 'PARC-001',
        pin: '1234',
        portalUrl: 'https://app.klasse.ao/influencers',
      })
    case 'partnership_invite':
      return {
        subject: 'KLASSE · Proposta de Parceria',
        html: buildKlasseEmailHtml({ title: 'Proposta de Parceria', bodyHtml: `
          <div style="line-height: 1.6; color: #334155; font-size: 15px;">
            <p>Olá <strong>[Nome]</strong>, tudo bem?</p>
            <p>Seguindo a nossa conversa sobre a <strong>KLASSE</strong>, estou enviando os documentos para formalizarmos a nossa parceria estratégica.</p>
            <p>A ideia é ter você como um dos nossos Parceiros Fundadores, ajudando a levar a KLASSE para mais escolas em Angola e transformando a gestão educacional por aqui.</p>
            <p>Estou anexando os documentos com todos os detalhes da proposta e o contrato para sua revisão.</p>
            <p>Dê uma olhada com calma e, se tiver qualquer dúvida, é só me chamar. Podemos marcar um papo rápido para alinhar os próximos passos.</p>
            <p>Estamos ansiosos para ter você no time!</p>
          </div>
        ` }),
        text: 'Olá, seguem os documentos para parceria KLASSE.'
      }
    default:
      return { subject: '', html: '', text: '' }
  }
}

type SendArgs = {
  idempotencyKey?: string
  to: string | string[]
  cc?: string | string[]
  bcc?: string | string[]
  subject: string
  html: string | Promise<string>
  text?: string | Promise<string>
  attachments?: { filename: string; content: Buffer | string }[]
}

export async function sendMail({
  idempotencyKey,
  to,
  cc,
  bcc,
  subject,
  html,
  text,
  attachments,
}: SendArgs): Promise<{ ok: true; id?: string | null } | { ok: false; error: string }> {
  const config = getResendConfig()
  if (!config) {
    return { ok: false, error: 'Resend not configured (set RESEND_API_KEY).' }
  }

  try {
    const resend = getResendClient(config.apiKey)
    const originalHtml = await Promise.resolve(html)
    const resolvedHtml = withKlasseSignatureHtml(originalHtml)
    const resolvedText = withKlasseSignatureText(text ? await Promise.resolve(text) : htmlToText(originalHtml))
    const { data, error } = await resend.emails.send({
      from: config.from,
      to: Array.isArray(to) ? to : [to],
      cc: cc ? (Array.isArray(cc) ? cc : [cc]) : undefined,
      bcc: bcc ? (Array.isArray(bcc) ? bcc : [bcc]) : undefined,
      subject,
      html: resolvedHtml,
      text: resolvedText,
      attachments,
    }, idempotencyKey ? { idempotencyKey } : undefined)
    if (error) return { ok: false, error: error.message }
    return { ok: true, id: data?.id ?? null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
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
  return `<!doctype html><html lang="pt"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head><body style="margin:0;background:#f8fafc;color:#020617;font-family:Arial,Helvetica,sans-serif;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;"><tr><td align="center" style="padding:24px 12px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;"><tr><td style="padding:28px;"><p style="margin:0 0 24px;">${header}</p><h1 style="font-size:22px;line-height:1.3;color:#1F6B3B;margin:0 0 16px;">${escapeHtml(args.title)}</h1><div style="font-size:15px;line-height:1.6;color:#334155;">${body}</div>${action}<p style="border-top:1px solid #e2e8f0;padding-top:16px;margin:24px 0 0;color:#475569;font-size:12px;line-height:1.6;">${args.footerNote ? `${escapeHtml(args.footerNote)}<br />` : ''}${brand.supportEmail && brand.supportEmail !== 'contato@klasse.ao' ? `Suporte: <a href="mailto:${escapeHtml(brand.supportEmail)}" style="color:#1F6B3B;text-decoration:none;">${escapeHtml(brand.supportEmail)}</a><br />` : ''}© 2026 Moxi Soluções. Todos os direitos reservados.</p>${KLASSE_SIGNATURE_BLOCK}</td></tr></table></td></tr></table></body></html>`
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

export function buildOnboardingEmail(args: { escolaNome: string; onboardingUrl: string; adminEmail: string; adminNome?: string; plano?: string | null | undefined }) {
  const { onboardingUrl, adminNome, plano, escolaNome } = args
  const brand = getBranding()
  const safeOnboardingUrl = sanitizeEmailUrl(onboardingUrl, resolveEmailLoginUrl())
  const subject = `Bem-vindo ao ${brand.name}${plano ? ` • Plano ${plano}` : ''} • Inicie o onboarding da escola`
  const element = createElement(KlasseWelcomeEmail, {
    nomeUsuario: adminNome || 'Gestor',
    linkAcesso: safeOnboardingUrl ?? undefined,
    escolaNome,
    plano: plano ?? null,
  })
  const html = render(element)
  const text = render(element, { plainText: true })
  return { subject, html, text }
}

export function buildInviteEmail(args: {
  escolaNome: string
  onboardingUrl: string
  convidadoEmail: string
  convidadoNome?: string | null
  papel?: string | null
  tenant_type?: string | null
}) {
  const { escolaNome, onboardingUrl, convidadoEmail, convidadoNome, papel, tenant_type } = args
  const brand = getBranding()
  const isFormacao = tenant_type === 'formacao'
  const guidance = getInviteGuidance(papel, isFormacao)
  const safeOnboardingUrl = sanitizeEmailUrl(onboardingUrl, resolveEmailLoginUrl())

  const displayBrand = isFormacao ? `${brand.name} Formação` : brand.name
  const subject = `Convite ${displayBrand} • ${escolaNome}`

  const text = [
    convidadoNome ? `Olá, ${convidadoNome}.` : 'Olá,',
    `Você foi convidado para aceder ao ${displayBrand} do centro "${escolaNome}".`,
    guidance.cargo ? `Cargo: ${guidance.cargo}.` : '',
    guidance.portal ? `Portal: ${guidance.portal}.` : '',
    guidance.tasks.length > 0 ? `Ao entrar, você deverá:` : '',
    ...guidance.tasks.map((task) => `- ${task}`),
    safeOnboardingUrl ? `Aceitar convite: ${safeOnboardingUrl}` : '',
  ].filter(Boolean).join('\n')

  const html = buildKlasseEmailHtml({
    title: `Convite para ${escolaNome}`,
    bodyHtml: `
      ${convidadoNome ? `<p style="margin:0 0 12px;">Olá, <strong>${escapeHtml(convidadoNome)}</strong>.</p>` : '<p style="margin:0 0 12px;">Olá,</p>'}
      <p style="margin:0 0 12px;">Você foi convidado para operar no centro <strong>${escapeHtml(escolaNome)}</strong> através da plataforma <strong>${escapeHtml(displayBrand)}</strong>.</p>
      ${guidance.cargo ? `<p style="margin:0 0 12px;">Sua função: <strong>${escapeHtml(guidance.cargo)}</strong></p>` : ''}
      ${guidance.portal ? `<p style="margin:0 0 12px;">Acesso via: <strong>${escapeHtml(guidance.portal)}</strong></p>` : ''}
      ${guidance.tasks.length > 0 ? `<div style="margin:14px 0;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;background:#f8fafc;"><p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#334155;">Seu Checklist de Onboarding</p><ul style="margin:0;padding-left:18px;font-size:13px;">${guidance.tasks.map((task) => `<li style="margin:0 0 6px;">${escapeHtml(task)}</li>`).join('')}</ul></div>` : ''}`,
    action: safeOnboardingUrl ? { label: 'Entrar no KLASSE', url: safeOnboardingUrl } : null,
    footerNote: `Este e-mail foi enviado para ${convidadoEmail}.`,
  })
  return { subject, html, text }
}

function getInviteGuidance(papel?: string | null, isFormacao: boolean = false): { cargo: string | null; portal: string | null; tasks: string[] } {
  const role = String(papel || '').trim().toLowerCase()

  if (isFormacao) {
    const formationMap: Record<string, { cargo: string; portal: string; tasks: string[] }> = {
      formacao_admin: {
        cargo: 'Gestor do Centro',
        portal: 'Dashboard Administrativo (Formação)',
        tasks: [
          'Publicar o catálogo de cursos ativos.',
          'Abrir as primeiras turmas (cohorts) e definir vagas.',
          'Configurar a equipe inicial e permissões de acesso.',
          'Acompanhar indicadores de ocupação e margem.'
        ],
      },
      formacao_secretaria: {
        cargo: 'Operador de Secretaria',
        portal: 'Portal da Secretaria (Balcão)',
        tasks: [
          'Registar novas inscrições via balcão.',
          'Validar inscrições vindas das Landing Pages.',
          'Gerir o status dos formandos por turma.',
          'Resolver ambiguidades e duplicidades de perfis.'
        ],
      },
      formacao_financeiro: {
        cargo: 'Responsável Financeiro',
        portal: 'Dashboard Financeiro (B2B/B2C)',
        tasks: [
          'Configurar contratos e faturamento de clientes B2B.',
          'Monitorizar faturas em aberto e inadimplência.',
          'Realizar a reconciliação bancária de comprovativos.',
          'Analisar a rentabilidade (Cohort Economics).'
        ],
      },
      formador: {
        cargo: 'Formador / Consultor',
        portal: 'Portal do Formador',
        tasks: [
          'Consultar agenda de aulas e mentorias.',
          'Monitorizar o progresso e presença dos formandos.',
          'Validar honorários e lançamentos de carga horária.'
        ],
      },
    }

    const guidance = formationMap[role] || formationMap[role.replace(/^formacao_/, '')]
    if (guidance) return guidance

    return {
      cargo: papel || 'Colaborador',
      portal: 'Plataforma KLASSE Formação',
      tasks: [
        'Completar o primeiro acesso e validar seus dados.',
        'Revisar os módulos operacionais do seu painel.'
      ],
    }
  }

  // Original generic school logic
  if (!role) {
    return {
      cargo: null,
      portal: 'Portal da Escola',
      tasks: [
        'Completar o primeiro acesso e validar seus dados de perfil.',
        'Revisar os módulos disponíveis no seu painel.',
      ],
    }
  }

  const map: Record<string, { cargo: string; portal: string; tasks: string[] }> = {
    secretaria: {
      cargo: 'Secretaria',
      portal: 'Portal da Secretaria',
      tasks: [
        'Conferir e atualizar dados de alunos e encarregados.',
        'Gerir matrículas, transferências e documentação escolar.',
        'Acompanhar comunicação oficial e pendências administrativas.',
      ],
    },
    financeiro: {
      cargo: 'Financeiro',
      portal: 'Portal Financeiro',
      tasks: [
        'Revisar tabelas de preços, mensalidades e emolumentos.',
        'Acompanhar cobranças, pagamentos e recibos.',
        'Monitorar pendências financeiras e regularizações.',
      ],
    },
    admin_escola: {
      cargo: 'Administrador da Escola',
      portal: 'Portal Administrativo',
      tasks: [
        'Validar configurações acadêmicas e operacionais da escola.',
        'Revisar permissões de utilizadores e fluxos de aprovação.',
        'Acompanhar indicadores críticos do painel administrativo.',
      ],
    },
    professor: {
      cargo: 'Professor',
      portal: 'Portal do Professor',
      tasks: [
        'Conferir turmas, disciplinas e horários atribuídos.',
        'Lançar notas e frequências dentro dos prazos.',
        'Acompanhar recados e orientações pedagógicas.',
      ],
    },
  }

  const guidance = map[role]
  if (guidance) return guidance

  return {
    cargo: papel || null,
    portal: 'Portal da Escola',
    tasks: [
      'Concluir o primeiro acesso e revisar suas permissões.',
      'Validar as tarefas pendentes no seu painel inicial.',
    ],
  }
}

export function buildResetPasswordEmail(args: { resetUrl: string; expiresEm?: string | null }) {
  const { resetUrl, expiresEm } = args
  const brand = getBranding()
  const safeResetUrl = sanitizeEmailUrl(resetUrl, resolveEmailLoginUrl())
  const subject = `Redefinição de senha ${brand.name}`
  const text = [
    `Recebemos um pedido para redefinir sua senha no ${brand.name}.`,
    safeResetUrl ? `Redefinir senha: ${safeResetUrl}` : '',
    expiresEm ? `Este link expira em ${expiresEm}.` : '',
  ].filter(Boolean).join('\n')

  const html = buildKlasseEmailHtml({
    title: 'Redefinir senha',
    bodyHtml: `<p style="margin:0 0 12px;">Recebemos um pedido para redefinir sua senha no ${escapeHtml(brand.name)}.</p>${expiresEm ? `<p style="margin:0;font-size:13px;">Este link expira em <strong>${escapeHtml(expiresEm)}</strong>.</p>` : ''}`,
    action: safeResetUrl ? { label: 'Redefinir senha', url: safeResetUrl } : null,
  })
  return { subject, html, text }
}

export async function buildBillingRenewalEmail(args: {
  escolaNome: string;
  plano: string;
  valor: string;
  dataRenovacao: string;
  diasRestantes: number;
  referencia: string;
  linkPagamento: string;
}) {
  const brand = getBranding()
  const safeLinkPagamento = sanitizeEmailUrl(args.linkPagamento, resolveEmailLoginUrl())
  const subject = args.diasRestantes === 1
    ? `⚠️ Último dia de subscrição ${brand.name} • ${args.escolaNome}`
    : `Aviso de renovação ${brand.name} • ${args.diasRestantes} dias restantes`;

  const element = createElement(BillingRenewalEmail, { ...args, linkPagamento: safeLinkPagamento ?? resolveEmailLoginUrl() })
  const html = await render(element)
  const text = await render(element, { plainText: true })
  return { subject, html, text }
}

export async function buildLifecycleReminderEmail(args: {
  subject: string
  title: string
  previewText: string
  centroNome: string
  organizationLabel?: string
  message: string
  actionUrl?: string | null
  actionLabel?: string | null
  contactEmail?: string | null
  contactWhatsapp?: string | null
  omitAction?: boolean
  logoUrl?: string
}) {
  const safeActionUrl = args.omitAction ? null : sanitizeEmailUrl(args.actionUrl ?? null, resolveEmailLoginUrl())
  const element = createElement(KlasseLifecycleReminderEmail, {
    logoUrl: sanitizeEmailUrl(args.logoUrl, null) ?? undefined,
    title: args.title,
    previewText: args.previewText,
    centroNome: args.centroNome,
    organizationLabel: args.organizationLabel,
    message: args.message,
    actionUrl: safeActionUrl,
    actionLabel: args.actionLabel ?? null,
    contactEmail: args.contactEmail ?? null,
    contactWhatsapp: args.contactWhatsapp ?? null,
  })
  const html = await render(element)
  const text = await render(element, { plainText: true })
  return { subject: args.subject, html, text }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

export function buildBillingEmail(args: { escolaNome: string; destinatarioEmail: string; destinatarioNome?: string; boletoUrl?: string | null; dashboardUrl?: string | null; valor?: string | null; vencimento?: string | null }) {
  const { escolaNome, destinatarioEmail, destinatarioNome, boletoUrl, dashboardUrl, valor, vencimento } = args
  const brand = getBranding()
  const subject = `Cobrança ${brand.name}${valor ? ` • ${valor}` : ''}${vencimento ? ` • vence ${vencimento}` : ''}`
  const actionUrl = boletoUrl || dashboardUrl || null
  const text = [
    destinatarioNome ? `Olá, ${destinatarioNome}.` : `Olá,`,
    ``,
    `Segue a cobrança referente à escola "${escolaNome}" no ${brand.name}.`,
    valor ? `Valor: ${valor}.` : '',
    vencimento ? `Vencimento: ${vencimento}.` : '',
    actionUrl ? `Acesse o link para visualizar/baixar: ${actionUrl}` : '',
    dashboardUrl && !boletoUrl ? `Você também pode acessar o painel financeiro: ${dashboardUrl}` : '',
  ].filter(Boolean).join('\n')

  const html = buildKlasseEmailHtml({
    title: 'Cobrança',
    bodyHtml: `
      ${destinatarioNome ? `<p style="margin:0 0 12px;">Olá, <strong>${escapeHtml(destinatarioNome)}</strong>.</p>` : ''}
      <p style="margin:0 0 12px;">Segue a cobrança referente à escola <strong>${escapeHtml(escolaNome)}</strong>.</p>
      ${valor ? `<p style="margin:0 0 12px;">Valor: <strong>${escapeHtml(valor)}</strong></p>` : ''}
      ${vencimento ? `<p style="margin:0 0 12px;">Vencimento: <strong>${escapeHtml(vencimento)}</strong></p>` : ''}
      ${dashboardUrl && !boletoUrl ? `<p style="margin:0;font-size:14px;">Ou acesse o painel financeiro: <a href="${escapeHtml(dashboardUrl)}" style="color:#1F6B3B;font-weight:600;">${escapeHtml(dashboardUrl)}</a></p>` : ''}`,
    action: actionUrl ? { label: 'Visualizar Cobrança', url: actionUrl } : null,
    footerNote: `Este e-mail foi enviado para ${destinatarioEmail}.`,
  })
  return { subject, html, text }
}

export function buildCredentialsEmail(args: { nome?: string | null; email: string; numero_processo_login?: string | null; senha_temp?: string | null; escolaNome?: string | null; loginUrl?: string | null }) {
  const { nome, email, numero_processo_login, senha_temp, escolaNome, loginUrl } = args
  const brand = getBranding()
  const safeLoginUrl = sanitizeEmailUrl(loginUrl ?? null, resolveEmailLoginUrl())
  const subject = `${brand.name} • Seus dados de acesso${escolaNome ? ` • ${escolaNome}` : ''}`
  const text = [
    nome ? `Olá, ${nome}.` : `Olá,`,
    `Suas credenciais foram configuradas no ${brand.name}${escolaNome ? ` para a escola "${escolaNome}"` : ''}.`,
    `Login: ${email}`,
    numero_processo_login ? `Número de processo (login): ${numero_processo_login}` : '',
    senha_temp ? `Senha temporária: ${senha_temp}` : '',
    safeLoginUrl ? `Acesse: ${safeLoginUrl}` : '',
    senha_temp ? `Por segurança, altere sua senha após o primeiro acesso.` : '',
  ].filter(Boolean).join('\n')

  const html = buildKlasseEmailHtml({
    title: 'Seus dados de acesso',
    bodyHtml: `
      ${nome ? `<p style="margin:0 0 12px;">Olá, <strong>${escapeHtml(nome)}</strong>.</p>` : '<p style="margin:0 0 12px;">Olá,</p>'}
      <p style="margin:0 0 12px;">Suas credenciais foram configuradas${escolaNome ? ` para a escola <strong>${escapeHtml(escolaNome)}</strong>` : ''}.</p>
      <p style="margin:0 0 12px;">Login: <strong>${escapeHtml(email)}</strong></p>
      ${numero_processo_login ? `<p style="margin:0 0 12px;">Número de processo (login): <strong>${escapeHtml(numero_processo_login)}</strong></p>` : ''}
      ${senha_temp ? `<p style="margin:0 0 12px;">Senha temporária: <strong>${escapeHtml(senha_temp)}</strong></p>` : ''}
      ${senha_temp ? '<p style="margin:0;font-size:13px;">Por segurança, altere sua senha após o primeiro acesso.</p>' : ''}`,
    action: safeLoginUrl ? { label: 'Entrar no KLASSE', url: safeLoginUrl } : null,
    footerNote: `Este e-mail foi enviado para ${email}.`,
  })
  return { subject, html, text }
}

export function buildAffiliateCredentialsEmail(args: {
  nome?: string | null
  email: string
  codigo: string
  pin: string
  portalUrl?: string | null
}) {
  const { nome, email, codigo, pin, portalUrl } = args
  const brand = getBranding()
  const safePortalUrl = sanitizeEmailUrl(portalUrl ?? null, "https://app.klasse.ao/influencers")
  const subject = `${brand.name} • Acesso ao Portal de Parceiros`
  const text = [
    nome ? `Olá, ${nome}.` : "Olá,",
    `Seu acesso ao Portal de Parceiros do ${brand.name} foi criado.`,
    safePortalUrl ? `Portal: ${safePortalUrl}` : "",
    `Código: ${codigo}`,
    `PIN: ${pin}`,
    "Guarde estas credenciais em local seguro.",
  ].filter(Boolean).join("\n")

  const html = buildKlasseEmailHtml({
    title: 'Portal de Parceiros',
    bodyHtml: `
      ${nome ? `<p style="margin:0 0 12px;">Olá, <strong>${escapeHtml(nome)}</strong>.</p>` : '<p style="margin:0 0 12px;">Olá,</p>'}
      <p style="margin:0 0 12px;">Seu acesso ao Portal de Parceiros foi criado.</p>
      ${safePortalUrl ? `<p style="margin:0 0 12px;">Portal: <a href="${escapeHtml(safePortalUrl)}" style="color:#1F6B3B;font-weight:600;">${escapeHtml(safePortalUrl)}</a></p>` : ''}
      <div style="margin:16px 0;border:1px solid #e2e8f0;border-radius:12px;padding:14px;background:#f8fafc;"><p style="margin:0 0 8px;">Código: <strong>${escapeHtml(codigo)}</strong></p><p style="margin:0;">PIN: <strong>${escapeHtml(pin)}</strong></p></div>
      <p style="margin:0;font-size:13px;">Guarde estas credenciais em local seguro.</p>`,
    action: safePortalUrl ? { label: 'Entrar no Portal', url: safePortalUrl } : null,
    footerNote: `Este e-mail foi enviado para ${email}.`,
  })

  return { subject, html, text }
}

type ResendConfig = {
  apiKey: string
  from: string
}

let resendClient: Resend | null = null

function getResendConfig(): ResendConfig | null {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return null
  const rawFrom = process.env.RESEND_FROM_EMAIL || 'Klasse <suporte@klasse.ao>'
  const from = normalizeFromAddress(rawFrom.replace(/\\n/g, '').replace(/\r?\n/g, '').trim())
  return { apiKey, from }
}

// Public metadata for the authenticated Central; never return the provider key.
export function getInstitutionalEmailSettings() {
  const config = getResendConfig()
  return { provider: 'Resend', configured: Boolean(config?.apiKey.trim()), from: config?.from ?? null }
}

function getResendClient(apiKey: string) {
  if (!resendClient) {
    resendClient = new Resend(apiKey)
  }
  return resendClient
}

function htmlToText(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function normalizeFromAddress(value: string) {
  if (!/no-?reply/i.test(value)) return value
  const email = value.match(/<([^>]+)>/)?.[1] ?? value
  const domain = email.includes('@') ? email.split('@').pop() : 'klasse.ao'
  const safeDomain = domain || 'klasse.ao'
  return `Klasse <suporte@${safeDomain}>`
}

export function resolveEmailLoginUrl() {
  const candidates = [
    process.env.KLASSE_EMAIL_LOGIN_URL,
    process.env.KLASSE_PUBLIC_LOGIN_URL,
    process.env.NEXT_PUBLIC_KLASSE_AUTH_URL,
    process.env.KLASSE_AUTH_URL,
    process.env.NEXT_PUBLIC_APP_URL ? `${process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '')}/login` : null,
    process.env.NEXT_PUBLIC_BASE_URL ? `${process.env.NEXT_PUBLIC_BASE_URL.replace(/\/$/, '')}/login` : null,
    'https://app.klasse.ao/login',
  ]

  for (const candidate of candidates) {
    const sanitized = sanitizeEmailUrl(candidate ?? null, null)
    if (sanitized) return sanitized
  }

  return 'https://app.klasse.ao/login'
}

function sanitizeEmailUrl(value: string | null | undefined, fallback: string | null): string | null {
  if (!value) return fallback
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase()
    const isLocal = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.lvh.me') || hostname === 'lvh.me'
    if (isLocal || url.protocol !== 'https:') return fallback
    return url.toString()
  } catch {
    return fallback
  }
}
