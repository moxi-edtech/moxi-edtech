import type { Metadata } from 'next'
import { FISCAL_PRICE_LABEL } from './fiscal-offer'

export const SITE_URL = 'https://klasse.ao'

/** Only canonical, public, indexable pages. Used by metadata and sitemap. */
export const publicPages = {
  "/": {
    "title": "KLASSE | Sistema de gestão escolar, financeira e fiscal em Angola",
    "description": "Gestão escolar, financeira e fiscal para escolas em Angola. Matrículas, notas, presenças e propinas numa plataforma. Facturação electrónica sob consulta."
  },
  "/sistema-de-gestao-escolar": {
    "title": "Sistema de gestão escolar em Angola | KLASSE",
    "description": "Organize matrículas, turmas, horários, avaliações, propinas e gestão fiscal com o KLASSE. Uma plataforma de gestão escolar para Angola."
  },
  "/gestao-de-propinas": {
    "title": "Gestão de propinas escolares em Angola | KLASSE",
    "description": "Organize cobranças, pagamentos, atrasos e reconciliação de propinas. Mais controlo financeiro para escolas em Angola."
  },
  "/matriculas-escolares": {
    "title": "Matrículas e rematrículas escolares | KLASSE Angola",
    "description": "Organize admissões, vagas, matrículas e rematrículas com dados e documentos dos alunos no mesmo sistema."
  },
  "/notas-escolares": {
    "title": "Notas, avaliações e pautas escolares | KLASSE Angola",
    "description": "Lance notas, acompanhe avaliações e emita pautas e boletins. Gestão académica para direcção, secretaria e professores."
  },
  "/presencas-escolares": {
    "title": "Presenças e faltas dos alunos | KLASSE Angola",
    "description": "Registe presenças e faltas dos alunos e acompanhe a frequência escolar no portal de professores, secretaria e direcção."
  },
  "/secretaria-escolar": {
    "title": "Gestão da secretaria escolar | KLASSE Angola",
    "description": "Matrículas, histórico escolar, documentos e atendimento organizados numa plataforma para secretarias de escolas em Angola."
  },
  "/financeiro-escolar": {
    "title": "Gestão financeira escolar e propinas em Angola | KLASSE",
    "description": "Controle propinas, recebimentos, cobranças, tesouraria e conciliação bancária. Conheça também a oferta de facturação electrónica para escolas."
  },
  "/facturacao-electronica-escolas": {
    "title": "Facturação electrónica para escolas em Angola | KLASSE",
    "description": `Conheça a facturação electrónica do KLASSE para escolas: gestão fiscal junto das propinas e pagamentos, por ${FISCAL_PRICE_LABEL}/mês. Disponibilidade sob consulta.`
  },
  "/demonstracao": {
    "title": "Solicitar demonstração | KLASSE Angola",
    "description": "Conheça o sistema de gestão escolar, financeira e fiscal do KLASSE. Solicite uma demonstração para a sua escola ou colégio em Angola."
  },
  "/diagnostico": {
    "title": "Diagnóstico de gestão escolar | KLASSE",
    "description": "Responda a cinco perguntas e veja por onde começar a organizar a sua escola: matrículas, propinas, notas, avisos e caixa."
  },
  "/ebook": {
    "title": "E-book gratuito: guia de matrículas | KLASSE",
    "description": "Prepare a sua escola para as matrículas com um guia prático do KLASSE para 2026/2027."
  },
  "/escola-moderna": {
    "title": "Escola moderna: matrícula online e portal do aluno | KLASSE",
    "description": "Conheça matrícula online, portal do aluno e informação escolar digital para escolas, alunos e encarregados em Angola."
  },
  "/ebook/futuro": {
    "title": "O futuro da educação em Angola | KLASSE",
    "description": "Guia gratuito sobre gestão escolar, tecnologia e inteligência artificial para 2026/2027."
  },
  "/termos": {
    "title": "Termos de Serviço — KLASSE",
    "description": "Termos de Serviço da plataforma KLASSE."
  },
  "/privacidade": {
    "title": "Política de Privacidade — KLASSE",
    "description": "Política de Privacidade da plataforma KLASSE."
  },
  "/exclusao-de-dados": {
    "title": "Política de Exclusão de Dados — KLASSE",
    "description": "Política de Exclusão de Dados da plataforma KLASSE."
  }
} as const

export type PublicPage = keyof typeof publicPages

export function pageMetadata(path: PublicPage): Metadata {
  const { title, description } = publicPages[path]
  const url = new URL(path, SITE_URL).href
  const image = new URL('/og-image.png', SITE_URL).href
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title, description, url, siteName: 'KLASSE', locale: 'pt_AO', type: 'website',
      images: [{ url: image, width: 1200, height: 630, alt: 'KLASSE — Gestão Escolar em Angola' }],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  }
}
