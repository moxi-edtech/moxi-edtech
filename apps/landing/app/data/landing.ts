import { ESSENTIAL_BASE_KZ, ESSENTIAL_INCLUDED_STUDENTS, K12_ANNUAL_PAID_MONTHS, PROFESSIONAL_BASE_KZ, PROFESSIONAL_INCLUDED_STUDENTS, PREMIUM_BASE_KZ, PREMIUM_ANNUAL_PAID_MONTHS } from '../../../../packages/commercial-pricing.mjs'

export const navLinks = [
  { href: '#produto', label: 'Produto' },
  { href: '#portais', label: 'Portais' },
  { href: '#para-quem', label: 'Para quem é' },
  { href: '/diagnostico', label: 'Diagnóstico' },
  { href: '#precos', label: 'Preços' },
  { href: '/ebook', label: 'E-book gratuito' },
]

export const hero = {
  titleLines: ['Assuma o controlo total', 'da sua escola hoje.'],
  subtitle:
    'Uma plataforma de gestão escolar, financeira e fiscal para escolas em Angola. Direcção, secretaria, financeiro, professores e famílias ligados pela mesma informação.',
  primaryCta: 'Falar no WhatsApp',
  secondaryCta: 'Fale connosco',
  note: 'Implementação acompanhada pela nossa equipa.',
}

export const heroMockup = {
  stats: [
    { value: '583', label: 'Alunos Ativos', tone: 'green' as const },
    { value: 'Kz 4.2M', label: 'Arrecadado', tone: 'gold' as const },
    { value: '24', label: 'Turmas', tone: 'default' as const },
  ],
  rows: [
    { name: 'João Manuel · TI-10-M-A', status: 'Liquidado', statusTone: 'ok' as const },
    { name: 'Maria Antónia · ESG-9-T-B', status: 'Pendente', statusTone: 'pen' as const },
    { name: 'Pedro Afonso · EP-6-M-C', status: 'Liquidado', statusTone: 'ok' as const },
    { name: 'Ana Silva · CFB-11-M-A', status: 'Em atraso', statusTone: 'late' as const },
  ],
  floatingBadges: [
    { label: 'Arrecadado', value: 'Kz 4.2M', sub: 'Mês Corrente', tone: 'green' as const },
    { label: 'Eficácia', value: '87%', sub: 'Meta: 90%' },
  ],
}

export const productCards = [
  {
    title: 'Secretaria sem filas',
    description: 'Matrículas e documentos MED em poucos segundos.',
  },
  {
    title: 'Zero desvio financeiro',
    description: 'Controlo total de propinas e multas. Cada Kwanza conta.',
  },
  {
    title: 'Decisão por dados',
    description: 'Relatórios de inadimplência e notas sempre atualizados.',
  },
  {
    title: 'KLASSE Network',
    description: 'Valide o histórico de novos alunos instantaneamente.',
  },
]

export const audienceCards = [
  {
    title: 'Directores',
    description: 'Visibilidade real sobre o financeiro e académico.',
  },
  {
    title: 'Secretaria',
    description: 'Fim dos processos manuais e pilhas de papel.',
  },
  {
    title: 'Escolas em Crescimento',
    description: 'Substitua o Excel por um sistema robusto.',
  },
]

export const productSteps = [
  {
    title: 'Mapeamento',
    description: 'Entendemos o seu fluxo e modelo escolar.',
  },
  {
    title: 'Configuração',
    description: 'Migramos os dados para o seu novo sistema.',
  },
  {
    title: 'Arranque',
    description: 'Equipa treinada e operação assistida.',
  },
]

export const pricingIntro =
  'Planos transparentes. Sem custos ocultos.'

export const pricingNote =
  'O plano Essencial inclui Balcão, Portal da Direção e MED — até 600 alunos.'

export const portals = [
  {
    id: 'director',
    title: 'Director',
    description: 'Vê indicadores, turmas e alertas sem esperar relatório.',
    items: ['Indicadores em tempo real', 'Aprovação de turmas', 'Visão académica e financeira'],
  },
  {
    id: 'secretaria',
    title: 'Secretaria',
    description: 'Atende, matricula e emite documentos no mesmo ecrã.',
    items: ['Matrículas rápidas', 'Documentos MED', 'Pagamentos no balcão'],
  },
  {
    id: 'professor',
    title: 'Portal do Professor',
    description:
      'Desenhado para mobile. Lança notas e presenças entre aulas, vê a lista da turma antes de entrar na sala.',
    items: ['Lançamento de notas por disciplina', 'Registo de presenças', 'Lista de alunos por turma'],
  },
  {
    id: 'financeiro',
    title: 'Financeiro',
    description: 'Controla propinas, pendências e cobranças em atraso.',
    items: ['Propinas por estado', 'Cobranças em atraso', 'Receita mensal'],
  },
  {
    id: 'aluno',
    title: 'Portal do Aluno e Encarregado',
    description:
      'Portal do aluno em Angola para acompanhar o próprio percurso e o encarregado acompanha também, sem ir à escola.',
    items: ['Notas e pautas', 'Presenças por disciplina', 'Situação financeira'],
  },
]

export const portalHighlights = {
  professor: {
    badge: 'Professor',
    title: ['Professor', 'Tudo em poucos toques.'],
    description: 'Lança tudo da turma no telemóvel.',
    features: [
      {
        title: 'Presenças',
        description: 'Marca faltas em segundos.',
      },
      {
        title: 'Notas',
        description: 'Regista avaliações por período.',
      },
      {
        title: 'Turma',
        description: 'Consulta a lista da turma.',
      },
    ],
    hint: 'Optimizado para telemóvel',
  },
  aluno: {
    badge: 'Aluno',
    title: ['Aluno', 'Tudo claro no portal.'],
    description: 'Acompanha o percurso sem ir à escola.',
    features: [
      {
        title: 'Notas',
        description: 'Vê resultados por período.',
      },
      {
        title: 'Presenças',
        description: 'Confirma faltas por disciplina.',
      },
      {
        title: 'Financeiro',
        description: 'Consulta pagamentos e pendências.',
      },
    ],
    loginHint: {
      label: 'Login do aluno',
      code: 'CSJ-00234',
      sub: 'Número de processo · sem email',
    },
  },
}

export interface School {
  name: string
  logo: string
  width: number
  height: number
}

/** Só escolas que usam o KLASSE e autorizaram o uso do nome e do logo. Sem escolas, a faixa não aparece. */
export const schools: School[] = [
  { name: 'Colégio Zinga', logo: '/assets/escolas/zinga.png', width: 222, height: 207 },
]

export interface PricingPlan {
  name: string
  slug: 'basic' | 'pro' | 'enterprise'
  description: string
  price: number
  priceNote: string
  annualPaidMonths: number
  capacity: {
    alunos: number | null
    utilizadores: string
    storage: string
  }
  features: string[]
  cta: string
  ctaHref: string
  featured: boolean
}

export const pricingPlans: PricingPlan[] = [
  {
    name: 'Essencial',
    slug: 'basic',
    description: 'O essencial para pôr a secretaria a trabalhar sem stress.',
    price: ESSENTIAL_BASE_KZ,
    priceNote: 'por mês',
    annualPaidMonths: K12_ANNUAL_PAID_MONTHS,
    capacity: {
      alunos: ESSENTIAL_INCLUDED_STUDENTS,
      utilizadores: 'até 10',
      storage: '5 GB',
    },
    features: [
      'Todos os portais',
      'Documentos MED incluídos',
      'KLASSE Network: leitura',
      'Suporte por email em 48h',
      'SLA 99% uptime',
    ],
    cta: 'Escolher Essencial',
    ctaHref: '/onboarding',
    featured: false,
  },
  {
    name: 'Profissional',
    slug: 'pro',
    description: 'Para escolas que querem crescer com tudo organizado.',
    price: PROFESSIONAL_BASE_KZ,
    priceNote: 'por mês',
    annualPaidMonths: K12_ANNUAL_PAID_MONTHS,
    capacity: {
      alunos: PROFESSIONAL_INCLUDED_STUDENTS,
      utilizadores: 'até 30',
      storage: '20 GB',
    },
    features: [
      'Todos os portais',
      'Documentos MED incluídos',
      'KLASSE Network: leitura + contribuição',
      'Suporte por email 24h + chat',
      'SLA 99.5% uptime',
    ],
    cta: 'Escolher Profissional',
    ctaHref: '/onboarding',
    featured: true,
  },
  {
    name: 'Premium',
    slug: 'enterprise',
    description: 'A capacidade do Profissional, com crescimento à medida da sua escola.',
    price: PREMIUM_BASE_KZ,
    priceNote: 'por mês',
    annualPaidMonths: PREMIUM_ANNUAL_PAID_MONTHS,
    capacity: {
      alunos: null,
      utilizadores: 'Ilimitado',
      storage: '100 GB',
    },
    features: [
      'Todos os portais + API',
      'Documentos MED incluídos',
      'KLASSE Network completo',
      'Suporte dedicado',
      'SLA 99.9% uptime',
    ],
    cta: 'Escolher Premium',
    ctaHref: '/onboarding',
    featured: false,
  },
]

export const footerLinks = [
  { href: '/diagnostico', label: 'Diagnóstico de Gestão' },
  { href: '/sistema-de-gestao-escolar', label: 'Sistema de Gestão Escolar' },
  { href: '/financeiro-escolar', label: 'Gestão Financeira' },
  { href: '/facturacao-electronica-escolas', label: 'Facturação Electrónica' },
  { href: '/termos', label: 'Termos de Serviço' },
  { href: '/privacidade', label: 'Política de Privacidade' },
  { href: '/exclusao-de-dados', label: 'Política de Exclusão de Dados' },
  { href: 'https://wa.me/244933349106', label: 'Suporte', newTab: true },
  { href: 'mailto:contato@klasse.ao', label: 'Contacto' },
]

export const socialLinks = [
  { network: 'facebook', href: 'https://www.facebook.com/profile.php?id=61591621266437', label: 'Facebook' },
  { network: 'instagram', href: 'https://www.instagram.com/klassegestao', label: 'Instagram' },
  {
    network: 'linkedin',
    href: 'https://www.linkedin.com/company/klasse-sistema-de-gestao-escolar/',
    label: 'LinkedIn',
  },
]
