'use client'

import Image from 'next/image'
import { useSceneVideo } from './sections/ProductScenes'
import s from './FeaturePage.module.css'

type Clip = { video: string; width: number; height: number; label: string }
type Still = { image: string; width: number; height: number; label: string }

/** Cenas já criadas para o site. O tom é a cor de fundo da própria imagem. */
const scenes = {
  'fecho-caixa': { tone: 'dark', video: 'fecho-caixa', width: 1600, height: 1120, label: 'Ecrã de fecho de caixa do KLASSE. O operador declara 185.000 Kz em numerário; só depois o sistema mostra 187.000 Kz e a diferença de 2.000 Kz.' },
  documentos: { tone: 'gold', video: 'documentos', width: 1200, height: 840, label: 'Sete declarações de matrícula impressas, assinadas e carimbadas, abrem-se em leque sobre a mesa.' },
  factura: { tone: 'light', video: 'factura', width: 1200, height: 840, label: 'Uma factura da propina de Março, no valor de 45.000 Kz, sai da impressora.' },
  'propina-factura': { tone: 'fiscal', image: '/assets/produto/propina-factura.webp', width: 1425, height: 997, label: 'Uma folha dobrada ao meio: de um lado a propina de Março, do outro a factura, com o mesmo valor de 45.000 Kz.' },
  director: { tone: 'dark', image: '/assets/portais/director.webp', width: 1600, height: 1120, label: 'Portátil com o painel do KLASSE: turmas, alunos, professores e valor recebido no mês.' },
  professor: { tone: 'dark', image: '/assets/portais/professor.webp', width: 1600, height: 1120, label: 'Telemóvel com o lançamento de notas de Matemática da 10.ª Classe A.' },
  aluno: { tone: 'dark', image: '/assets/portais/aluno.webp', width: 1600, height: 1120, label: 'Telemóvel com o portal do aluno: avisos, notas, propinas em dia e próxima aula.' },
} as const satisfies Record<string, (Clip | Still) & { tone: 'dark' | 'gold' | 'light' | 'fiscal' }>

export type SceneId = keyof typeof scenes

function ClipScene({ video: name, label, width, height }: Clip) {
  const { video, played, needsButton, play } = useSceneVideo({ name, label, width, height })
  return (
    <>
      {video}
      {needsButton && <button type="button" className={s.replay} onClick={play}>{played ? 'Ver de novo' : 'Ver o vídeo'}</button>}
    </>
  )
}

/** Um painel com o texto de um lado e a cena do outro. */
export function FeatureScene({ scene, priority = false, children }: { scene: SceneId; priority?: boolean; children: React.ReactNode }) {
  const item = scenes[scene]
  return (
    <div className={`${s.scene} ${s[item.tone]}`}>
      <div className={s.copy}>{children}</div>
      <div className={s.media}>
        {'video' in item
          ? <ClipScene video={item.video} label={item.label} width={item.width} height={item.height} />
          : <Image src={item.image} alt={item.label} width={item.width} height={item.height} sizes="(max-width: 900px) 100vw, 660px" priority={priority} />}
      </div>
    </div>
  )
}
