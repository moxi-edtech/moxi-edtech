'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useInView, useReducedMotion } from 'framer-motion'

import styles from './ProductScenes.module.css'

type SceneVideoProps = {
  /** Base name in /assets/produto: <name>.mp4, <name>-inicio.webp and <name>-fim.webp */
  name: string
  label: string
  width: number
  height: number
}

/** Plays once when it comes into view. With reduced motion it shows the last frame, still. */
export function useSceneVideo({ name, label, width, height }: SceneVideoProps) {
  const ref = useRef<HTMLVideoElement>(null)
  const near = useInView(ref, { once: true, margin: '600px 0px' })
  const inView = useInView(ref, { once: true, amount: 0.6 })
  const reducedMotion = useReducedMotion()
  const [played, setPlayed] = useState(false)
  const [blocked, setBlocked] = useState(false)
  // Set after mount: the server cannot know the preference, and React does not patch mismatched attributes.
  const [still, setStill] = useState(false)

  useEffect(() => setStill(Boolean(reducedMotion)), [reducedMotion])

  const play = useCallback(() => {
    const video = ref.current
    if (!video) return
    video.currentTime = 0
    // Autoplay can be refused (e.g. low power mode); the button still works.
    void video.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'NotAllowedError') setBlocked(true)
    })
  }, [])

  useEffect(() => {
    if (inView && !reducedMotion) play()
  }, [inView, reducedMotion, play])

  const video = (
    <video
      ref={ref}
      className={styles.video}
      src={`/assets/produto/${name}.mp4`}
      poster={`/assets/produto/${name}-${still ? 'fim' : 'inicio'}.webp`}
      width={width}
      height={height}
      preload={near && !still ? 'auto' : 'none'}
      muted
      playsInline
      disablePictureInPicture
      aria-label={label}
      onPlaying={() => setPlayed(true)}
    />
  )

  /** The scene will not start (or restart) by itself, so the visitor needs a button. */
  const needsButton = played || blocked || still

  return { video, played, needsButton, play }
}

function CashScene() {
  const { video, played, play } = useSceneVideo({
    name: 'fecho-caixa',
    label:
      'Ecrã de fecho de caixa do KLASSE. O operador declara 185.000 Kz em numerário; só depois o sistema mostra 187.000 Kz e a diferença de 2.000 Kz.',
    width: 1600,
    height: 1120,
  })

  return (
    <article className={`${styles.scene} ${styles.cash}`}>
      <div className={styles.copy}>
        <h3>Fecho de caixa com mais controlo</h3>
        <p>O operador declara primeiro. O sistema confere depois. Mais transparência para cada recebimento.</p>
        <button type="button" className={styles.action} onClick={play}>
          {played ? 'Ver de novo' : 'Declarar fecho'}
        </button>
      </div>
      {video}
    </article>
  )
}

function DocumentsScene() {
  const { video, played, play } = useSceneVideo({
    name: 'documentos',
    label: 'Sete declarações de matrícula impressas, assinadas e carimbadas, abrem-se em leque sobre a mesa.',
    width: 1200,
    height: 840,
  })

  return (
    <article className={`${styles.scene} ${styles.documents}`}>
      <div className={styles.copy}>
        <h3>Documentos sem filas</h3>
        <p>Declarações e documentos emitidos em lote, em segundos, sem repetir o mesmo trabalho na secretaria.</p>
        <button type="button" className={styles.action} onClick={play}>
          {played ? 'Ver de novo' : 'Emitir a turma toda'}
        </button>
      </div>
      {video}
    </article>
  )
}

function InvoiceScene() {
  const { video, played, play } = useSceneVideo({
    name: 'factura',
    label: 'Uma factura da propina de Março, no valor de 45.000 Kz, sai da impressora.',
    width: 1200,
    height: 840,
  })

  return (
    <article className={`${styles.scene} ${styles.invoice}`}>
      <div className={styles.copy}>
        <h3>Facturação Electrónica</h3>
        <p>Organize a gestão fiscal da sua escola junto das propinas e dos pagamentos. Módulo opcional, com adesão acompanhada pela equipa KLASSE.</p>
        <div className={styles.actions}>
          <button type="button" className={styles.action} onClick={play}>
            {played ? 'Ver de novo' : 'Emitir factura'}
          </button>
          <a className={styles.link} href="/facturacao-electronica-escolas">Conhecer o módulo</a>
        </div>
      </div>
      {video}
    </article>
  )
}

export function ProductScenes() {
  return (
    <div className={styles.scenes}>
      <CashScene />
      <DocumentsScene />
      <InvoiceScene />
      <p className={styles.note}>Ecrã e documentos do KLASSE, com dados de exemplo.</p>
    </div>
  )
}
