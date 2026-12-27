import { pageMetadata } from '../../data/seo'
import { FeaturePage, FeatureText } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/escola-moderna')

type EscolaModernaPageProps = {
  searchParams?: Promise<{
    ref?: string | string[]
  }>
}

function getRefValue(ref: string | string[] | undefined) {
  if (Array.isArray(ref)) return ref[0] ?? ''
  return ref ?? ''
}

export default async function EscolaModernaPage({ searchParams }: EscolaModernaPageProps) {
  const params = await searchParams
  const ref = getRefValue(params?.ref).trim()
  const refQuery = ref ? `?ref=${encodeURIComponent(ref)}` : ''
  const publicUrl = `https://klasse.ao/escola-moderna${refQuery}`
  const onboardingHref = `https://app.klasse.ao/onboarding${refQuery}`
  const whatsappText = [
    'Olá, direcção.',
    'Vi esta proposta de matrícula online e portal do aluno para escolas.',
    'Acho que seria importante a nossa escola conhecer:',
    publicUrl,
  ].join('\n')

  return (
    <FeaturePage
      scene="aluno"
      title="A escola do seu filho ainda depende de filas e papel?"
      lead="Com o KLASSE, a escola pode oferecer matrícula online e um portal com notas, avisos e situação financeira."
      actions={<>
        <a className="btn-p" href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`} target="_blank" rel="noopener noreferrer">Enviar para a minha escola</a>
        <a className="btn-s" href={onboardingHref}>Sou da direcção</a>
      </>}
      rowsTitle="O que muda para a família"
      rows={[
        { title: 'Matrícula online', text: 'A família envia os dados e os documentos sem esperar na secretaria.' },
        { title: 'Portal do aluno', text: 'Notas, presenças, avisos e propinas consultam-se no telemóvel.' },
        { title: 'Menos deslocações', text: 'O encarregado só vai à escola quando é mesmo preciso.' },
      ]}
    >
      <FeatureText title="Para directores e proprietários">
        <p>O pedido recolhe a dimensão da escola e a faixa de propina, para a nossa equipa preparar uma proposta adequada. <a href={onboardingHref}>Começar o pedido da escola</a>.</p>
      </FeatureText>
    </FeaturePage>
  )
}
