'use client'

import { FadeIn } from '../FadeIn'

import { ProductScenes } from './ProductScenes'

const moreFeatures = [
  {
    title: 'Matrículas sem retrabalho',
    description: 'Matrículas e rematrículas organizadas por turma, com os dados certos desde o primeiro registo.',
  },
  {
    title: 'Atrasos que aparecem cedo',
    description: 'Veja quem está em dívida, organize as prioridades e aja antes que o problema cresça.',
  },
  {
    title: 'O professor trabalha onde está',
    description: 'Notas e presenças lançadas no telemóvel, no ritmo da aula e sem depender da secretaria.',
  },
  {
    title: 'Famílias com informação clara',
    description: 'Notas, presenças e situação financeira no mesmo portal, sem mensagens espalhadas.',
  },
  {
    title: 'Conciliação bancária assistida',
    description: 'Importação e correspondência automática para fechar o ciclo financeiro com menos erros manuais.',
  },
  {
    title: 'Relatórios para a direcção',
    description: 'Visão diária do académico e financeiro para decisões rápidas.',
  },
]

export function ProductSection() {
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

        <ProductScenes />

        <ul className="product-more">
          {moreFeatures.map((feature) => (
            <li key={feature.title}>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
