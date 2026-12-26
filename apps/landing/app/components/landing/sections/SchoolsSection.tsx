import Image from 'next/image'

import type { School } from '../../../data/landing'
import styles from './SchoolsSection.module.css'

export function SchoolsSection({ schools }: { schools: School[] }) {
  return (
    <section className={styles.section} aria-labelledby="escolas-titulo">
      <div className={`container ${styles.layout}`}>
        <h2 id="escolas-titulo">
          {schools.length === 1 ? 'Já trabalha com o KLASSE' : 'Escolas que trabalham com o KLASSE'}
        </h2>
        <ul className={styles.list}>
          {schools.map((school) => (
            <li key={school.name}>
              <Image src={school.logo} alt="" width={school.width} height={school.height} />
              <span>{school.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
