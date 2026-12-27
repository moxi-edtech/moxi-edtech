import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { confirmationCookie,readConfirmation,type LeadIntent } from '../lib/lead-confirmation'
import { CommercialConversion } from '../components/landing/CommercialConversion'
import { SiteFooter } from '../components/landing/sections/SiteFooter'
export async function CommercialThanks({intent}:{intent:LeadIntent}){
 const receipt=(await cookies()).get(confirmationCookie(intent))?.value
 const eventId=await readConfirmation(receipt,process.env.KLASSE_LEAD_CONFIRMATION_SECRET,intent)
 if(!eventId)redirect('/'+intent)
 const demo=intent==='demonstracao'
 const whatsapp='https://wa.me/244933349106?text='+encodeURIComponent(demo?'Olá! Já solicitei uma demonstração do KLASSE e gostaria de combinar a data.':'Olá! Já enviei o diagnóstico de gestão escolar e gostaria de conversar com a equipa KLASSE.')
 return <><main className="ebook-thanks-page">
    <CommercialConversion intent={intent} eventId={eventId}/>
    <header className="ebook-capture-header"><a className="ebook-brand" href="/" aria-label="KLASSE, voltar ao início"><img src="/logo-klasse.png" alt=""/><span>KLASSE</span></a></header>
    <section className="ebook-thanks-content" aria-labelledby="commercial-confirmation-title">
      <h1 id="commercial-confirmation-title">Pedido <em>recebido.</em></h1>
      <p className="ebook-thanks-lead">{demo?'A nossa equipa entrará em contacto para combinar a demonstração.':'Os dados da sua escola foram registados. A nossa equipa entrará em contacto para conversar sobre o diagnóstico.'}</p>
      <div className="ebook-thanks-actions"><a className="ebook-submit ebook-thanks-primary" href={whatsapp}>Continuar no WhatsApp <b aria-hidden="true">→</b></a></div>
      <a className="mt-8 inline-block font-semibold underline underline-offset-4" href="/">Voltar ao início</a>
    </section>
 </main>
 <SiteFooter/></>
}
