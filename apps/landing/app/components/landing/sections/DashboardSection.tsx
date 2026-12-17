'use client'

import { motion } from 'framer-motion'
import { LaptopPreview } from './LaptopPreview'

import { FadeIn, FadeInStagger } from '../FadeIn'

export function DashboardSection() {
  const bullets = [
    'Receita prevista e receita realizada',
    'Turmas e alunos com atraso prioritário',
    'Alertas operacionais e financeiros no mesmo painel',
    'Indicadores para a gestão diária',
  ]

  return (
    <section className="dashboard section-accent" id="dashboard">
      <div className="container dashboard-grid">
        <FadeIn direction="right" className="dashboard-copy">
          <div className="sec-eyebrow">Painel de gestão</div>
          <h2 className="sec-title">
            A gestão da escola num único painel.
          </h2>
          <p className="sec-sub">
            Acompanhe receitas, propinas em atraso e indicadores académicos e financeiros.
          </p>
          <FadeInStagger className="dashboard-bullets">
            {bullets.map((bullet) => (
              <FadeIn key={bullet} direction="up" className="dashboard-bullet">
                <span className="dashboard-bullet-dot" />
                <span>{bullet}</span>
              </FadeIn>
            ))}
          </FadeInStagger>
        </FadeIn>

        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          whileInView={{ opacity: 1, scale: 1, y: 0 }}
          viewport={{ once: true, margin: '-100px' }}
          transition={{ duration: 0.8, ease: [0.21, 0.47, 0.32, 0.98] }}
          className="dashboard-visual"
          aria-label="Exemplo de dashboard KLASSE"
        >
          <LaptopPreview staticPreview />
        </motion.div>
      </div>
    </section>
  )
}
