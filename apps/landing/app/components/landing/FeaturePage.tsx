import type { ReactNode } from 'react'
import { FeatureScene, type SceneId } from './FeatureScene'
import s from './FeaturePage.module.css'

type FeaturePageProps = {
  scene: SceneId
  title: string
  lead: ReactNode
  actions: ReactNode
  rowsTitle: string
  rows: ReadonlyArray<{ title: string; href?: string; text: ReactNode }>
  children?: ReactNode
}

/** Página individual de uma área do KLASSE: abre com a cena real e segue com o que muda na escola. */
export function FeaturePage({ scene, title, lead, actions, rowsTitle, rows, children }: FeaturePageProps) {
  return (
    <article className={`container ${s.page}`}>
      <FeatureScene scene={scene} priority>
        <h1>{title}</h1>
        <p>{lead}</p>
        <div className={s.actions}>{actions}</div>
      </FeatureScene>
      <p className={s.note}>Imagens do KLASSE, com dados de exemplo.</p>

      <section className={s.section}>
        <h2>{rowsTitle}</h2>
        <FeatureRows rows={rows} />
      </section>
      {children}
    </article>
  )
}

export function FeatureRows({ rows }: Pick<FeaturePageProps, 'rows'>) {
  return (
    <ul className={s.rows}>
      {rows.map((row) => (
        <li key={row.title}>
          <h3>{row.href ? <a href={row.href}>{row.title}</a> : row.title}</h3>
          <p>{row.text}</p>
        </li>
      ))}
    </ul>
  )
}

export function FeatureText({ title, children }: { title: string; children: ReactNode }) {
  return <section className={s.section}><h2>{title}</h2><div className={s.text}>{children}</div></section>
}
