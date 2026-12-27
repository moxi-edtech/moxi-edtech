import { pageMetadata } from '../../data/seo'
import { Suspense } from 'react'
import { DiagnosisPageClient } from './DiagnosisPageClient'

export const metadata = pageMetadata('/diagnostico')

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F5F0E8] flex items-center justify-center">Carregando...</div>}>
      <DiagnosisPageClient />
    </Suspense>
  )
}
