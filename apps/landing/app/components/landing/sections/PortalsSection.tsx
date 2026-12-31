'use client'

import Image from 'next/image'
import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import styles from './PortalsSection.module.css'

const portals = [
  {
    id: 'director',
    tab: 'Director',
    title: 'A gestão da escola num único painel',
    description: 'Consulte receitas, propinas em atraso e o movimento diário da escola.',
    points: ['Receita prevista e receita realizada', 'Propinas em atraso', 'Recebimentos recentes'],
    alt: 'Portátil com o painel do KLASSE: turmas, alunos, professores e valor recebido no mês.',
    fit: 'laptop',
  },
  {
    id: 'professor',
    tab: 'Professor',
    title: 'Notas lançadas no telemóvel',
    description: 'O professor regista notas e presenças e acompanha as avaliações da turma.',
    points: ['Pauta por turma e disciplina', 'Média calculada por trimestre', 'Consulta dos resultados por período'],
    alt: 'Telemóvel com o lançamento de notas de Matemática da 10.ª Classe A.',
    fit: 'phone',
  },
  {
    id: 'aluno',
    tab: 'Aluno e encarregado',
    title: 'Notas, presenças e propinas',
    description: 'O aluno e o encarregado podem consultar o percurso escolar no telemóvel.',
    points: ['Notas por disciplina', 'Histórico de presenças', 'Situação financeira'],
    alt: 'Telemóvel com o portal do aluno: avisos, notas, propinas em dia e próxima aula.',
    fit: 'phone',
  },
] as const

export function PortalsSection() {
  const [active, setActive] = useState(0)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const portal = portals[active]

  const onKeyDown = (event: KeyboardEvent) => {
    const last = portals.length - 1
    const next = {
      ArrowRight: active === last ? 0 : active + 1,
      ArrowLeft: active === 0 ? last : active - 1,
      Home: 0,
      End: last,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    setActive(next)
    tabs.current[next]?.focus()
  }

  return (
    <section className={styles.section} id="portais">
      <div className={`container ${styles.layout}`}>
        <div className={styles.intro}>
          <h2>Um portal para cada pessoa da escola</h2>
          <p>A direcção, os professores e os alunos têm acesso à informação de que necessitam.</p>
          <div className={styles.tabs} role="tablist" aria-label="Portais do KLASSE" onKeyDown={onKeyDown}>
            {portals.map((item, index) => (
              <button
                key={item.id}
                ref={(element) => { tabs.current[index] = element }}
                type="button"
                role="tab"
                id={`portal-tab-${item.id}`}
                aria-selected={index === active}
                aria-controls="portal-painel"
                tabIndex={index === active ? 0 : -1}
                className={styles.tab}
                onClick={() => setActive(index)}
              >
                {item.tab}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.panel} id="portal-painel" role="tabpanel" aria-labelledby={`portal-tab-${portal.id}`}>
          <div className={styles.stage}>
            {portals.map((item, index) => (
              <Image
                key={item.id}
                src={`/assets/portais/${item.id}.webp`}
                alt={index === active ? item.alt : ''}
                aria-hidden={index !== active}
                width={1600}
                height={1120}
                sizes="(max-width: 900px) 140vw, 860px"
                className={`${styles.device} ${styles[item.fit]}${index === active ? ` ${styles.shown}` : ''}`}
              />
            ))}
          </div>
          <div key={portal.id} className={styles.copy}>
            <h3>{portal.title}</h3>
            <p>{portal.description}</p>
            <ul>
              {portal.points.map((point) => <li key={point}>{point}</li>)}
            </ul>
            <a className={styles.cta} href="/demonstracao">Pedir demonstração</a>
            <p className={styles.note}>Ecrãs do KLASSE, com dados de exemplo.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
