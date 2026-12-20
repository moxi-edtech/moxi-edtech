'use client'

import Image from 'next/image'
import type { ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import styles from './LaptopPreview.module.css'

type LaptopPreviewProps = {
  staticPreview?: boolean
  children?: ReactNode
  label?: string
}

export function LaptopPreview({ staticPreview = false, children, label = 'Dashboard KLASSE com indicadores académicos e financeiros da escola' }: LaptopPreviewProps = {}) {
  const reducedMotion = useReducedMotion()

  return (
    <div className={`${styles.preview}${staticPreview ? ` ${styles.staticPreview}` : ''}`}>
      <motion.figure
        className={styles.laptop}
        animate={staticPreview || reducedMotion ? undefined : { y: [0, -7, 0], rotateZ: [0, -0.2, 0] }}
        transition={{ duration: 7, ease: 'easeInOut', repeat: Infinity }}
      >
        <div className={styles.display}>
          <div className={styles.camera} aria-hidden="true" />
          <div className={styles.screen}>
            {children ?? <Image
              src="/assets/dashboard-notebook.png"
              alt={label}
              width={2868}
              height={1646}
              sizes="(max-width: 900px) 94vw, 58vw"
              priority={!staticPreview}
            />}
          </div>
        </div>
        <div className={styles.hinge} aria-hidden="true" />
        <div className={styles.base} aria-hidden="true">
          <span />
        </div>
        <figcaption className="sr-only">{label}</figcaption>
      </motion.figure>
      {!staticPreview && <div className={styles.caption}>
        <span>Dashboard real do KLASSE</span>
        <strong>Uma visão para cada decisão</strong>
      </div>}
    </div>
  )
}
