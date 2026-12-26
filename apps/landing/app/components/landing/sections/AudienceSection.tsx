'use client'

import { motion } from 'framer-motion'

import styles from './AudienceSection.module.css'

const changes = [
  {
    before: 'Secretaria presa ao papel e Excel',
    after: 'Matrículas sem retrabalho',
    description: 'Matrículas e rematrículas organizadas por turma, com os dados certos desde o primeiro registo.',
  },
  {
    before: 'Dívidas descobertas tarde demais',
    after: 'Atrasos que aparecem cedo',
    description: 'Veja quem está em dívida, organize as prioridades e aja antes que o problema cresça.',
  },
  {
    before: 'Professor à espera da secretaria',
    after: 'O professor trabalha onde está',
    description: 'Notas e presenças lançadas no telemóvel, no ritmo da aula e sem depender da secretaria.',
  },
  {
    before: 'Encarregados sem visibilidade',
    after: 'Famílias com informação clara',
    description: 'Notas, presenças e situação financeira no mesmo portal, sem mensagens espalhadas.',
  },
  {
    before: 'Recebimentos conferidos à mão',
    after: 'Conciliação bancária assistida',
    description: 'Importação e correspondência automática para fechar o ciclo financeiro com menos erros manuais.',
  },
  {
    before: 'Direcção sem os números do dia',
    after: 'Relatórios para a direcção',
    description: 'Visão diária do académico e financeiro para decisões rápidas.',
  },
]

export function AudienceSection() {
  return (
    <section className={styles.section} id="para-quem">
      <div className="container">
        <div className={styles.intro}>
          <h2>Se estes problemas já são da sua escola, o <span>KLASSE</span> é para si.</h2>
          <p>Escolas privadas que já cresceram e precisam de operação organizada, dados fiáveis e visão diária da gestão.</p>
        </div>

        <ul className={styles.list}>
          {changes.map((change) => (
            <motion.li
              key={change.after}
              className={styles.row}
              initial="before"
              whileInView="after"
              viewport={{ once: true, margin: '0px 0px -28% 0px' }}
            >
              <p className={styles.before}>
                <span className={styles.label}>Hoje: </span>
                <motion.s
                  variants={{ before: { backgroundSize: '0% 2px' }, after: { backgroundSize: '100% 2px' } }}
                  transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}
                >
                  {change.before}
                </motion.s>
              </p>
              <div>
                <h3><span className={styles.label}>Com o KLASSE: </span>{change.after}</h3>
                <p>{change.description}</p>
              </div>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  )
}
