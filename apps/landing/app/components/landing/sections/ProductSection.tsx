'use client'

import { useEffect, useState } from 'react'

import {
  Users,
  Wallet,
  BookOpen,
  ClipboardCheck,
  CalendarCheck,
  BarChart3,
  ReceiptText,
} from 'lucide-react'

import { FadeIn, FadeInStagger } from '../FadeIn'

export function ProductSection() {
  const [isMobile, setIsMobile] = useState(false)
  const [mobilePage, setMobilePage] = useState(0)

  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)')
    const sync = () => setIsMobile(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  const features = [
    {
      title: 'Facturação Electrónica',
      description:
        'Organize a gestão fiscal da sua escola junto das propinas e dos pagamentos. Adesão acompanhada pela equipa KLASSE.',
      icon: ReceiptText,
    },
    {
      title: 'Fecho de caixa com mais controlo',
      description:
        'O operador declara primeiro. O sistema confere depois. Mais transparência para cada recebimento.',
      icon: Wallet,
    },
    {
      title: 'Documentos sem filas',
      description:
        'Declarações e documentos emitidos em lote, em segundos, sem repetir o mesmo trabalho na secretaria.',
      icon: BookOpen,
    },
    {
      title: 'Matrículas sem retrabalho',
      description:
        'Matrículas e rematrículas organizadas por turma, com os dados certos desde o primeiro registo.',
      icon: Users,
    },
    {
      title: 'Atrasos que aparecem cedo',
      description:
        'Veja quem está em dívida, organize as prioridades e aja antes que o problema cresça.',
      icon: CalendarCheck,
    },
    {
      title: 'O professor trabalha onde está',
      description:
        'Notas e presenças lançadas no telemóvel, no ritmo da aula e sem depender da secretaria.',
      icon: ClipboardCheck,
    },
    {
      title: 'Famílias com informação clara',
      description:
        'Notas, presenças e situação financeira no mesmo portal, sem mensagens espalhadas.',
      icon: BarChart3,
    },
  ]

  const visibleFeatures = isMobile ? features.slice(mobilePage * 3, mobilePage * 3 + 3) : features

  return (
    <section className="features z section-bg section-bg-product section-accent" id="produto">
      <div className="container">
        <FadeIn className="product-intro product-intro--slide">
          <h2 className="sec-title product-title-main">Gestão escolar, financeira e fiscal</h2>
          <p className="sec-sub">Matrículas, avaliações, documentos escolares, propinas e facturação electrónica: uma visão integrada para a sua escola.</p>
        </FadeIn>

        <FadeIn className="product-film" direction="up">
          <div className="product-film-copy">
            <h3>O KLASSE no dia a dia da escola</h3>
            <p>Consulte matrículas, propinas e indicadores académicos e financeiros no sistema.</p>
          </div>
          <div className="product-film-frame">
            <video
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              aria-label="Demonstração visual do KLASSE em uso"
              onLoadedData={(event) => {
                void event.currentTarget.play().catch(() => undefined)
              }}
              onClick={(event) => {
                void event.currentTarget.play().catch(() => undefined)
              }}
            >
              <source src="/assets/klasse-login-hero.mp4" type="video/mp4" />
            </video>
          </div>
        </FadeIn>

        <FadeInStagger className="product-showcase-grid">
          {visibleFeatures.map((feature, index) => {
            const Icon = feature.icon
            const iconVariant = index % 2 === 0 ? 'product-showcase-icon--green' : 'product-showcase-icon--gold'

            return (
              <FadeIn
                key={feature.title}
                direction="up"
                className="product-showcase-item"
              >
                <div className={`product-showcase-icon ${iconVariant}`}>
                  <Icon aria-hidden="true" />
                </div>
                <h3 className="product-showcase-title">{feature.title}</h3>
                <p className="product-showcase-desc">{feature.description}</p>
                <span className="product-showcase-accent" />
              </FadeIn>
            )
          })}
        </FadeInStagger>
        <div className="product-mobile-pager" role="tablist" aria-label="Páginas de funcionalidades">
          <button
            type="button"
            className={`product-mobile-page${mobilePage === 0 ? ' is-active' : ''}`}
            onClick={() => setMobilePage(0)}
            aria-label="Ver funcionalidades 1 a 3"
          />
          <button
            type="button"
            className={`product-mobile-page${mobilePage === 1 ? ' is-active' : ''}`}
            onClick={() => setMobilePage(1)}
            aria-label="Ver funcionalidades 4 a 6"
          />
          <button
            type="button"
            className={`product-mobile-page${mobilePage === 2 ? ' is-active' : ''}`}
            onClick={() => setMobilePage(2)}
            aria-label="Ver funcionalidade 7"
          />
        </div>

        <FadeInStagger className="product-highlight-row">
          <FadeIn direction="up" className="product-highlight-card">
            <h3>Conciliação bancária assistida</h3>
            <p>Importação e correspondência automática para fechar o ciclo financeiro com menos erros manuais.</p>
          </FadeIn>
          <FadeIn direction="up" className="product-highlight-card">
            <h3>Relatórios para a direcção</h3>
            <p>Visão diária do académico e financeiro para decisões rápidas.</p>
          </FadeIn>
        </FadeInStagger>
      </div>
    </section>
  )
}
