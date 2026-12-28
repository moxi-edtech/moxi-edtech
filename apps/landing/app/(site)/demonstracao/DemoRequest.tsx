'use client'
import { useEffect, useRef, useState } from 'react'
import { campaignFromQuery, commercialHref, commercialSubmissionId, clearCommercialSubmission } from '../../lib/commercial-attribution'
import { confirmationPath } from '../../lib/lead-confirmation'
import { CONTACT_ROLES, PROVINCES, SCHOOL_TYPES, STUDENT_BANDS } from '../../lib/lead-profile'

export function DemoRequest(){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false),[diagnostic,setDiagnostic]=useState('/diagnostico')
 const pending=useRef(false), requestId=useRef<string|null>(null)
 useEffect(()=>setDiagnostic(commercialHref('/diagnostico',window.location.search)),[])
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(pending.current)return
  pending.current=true;setBusy(true);setError('')
  const data:Record<string,string>={}
  new FormData(e.currentTarget).forEach((value,key)=>{if(typeof value==='string')data[key]=value})
  const q=new URLSearchParams(window.location.search)
  try{
    const r=await fetch('/api/leads',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,intent:'demonstracao',submissionId:requestId.current??(requestId.current=commercialSubmissionId('demonstracao')),utm:campaignFromQuery(q),afiliado:q.get('afiliado')??q.get('ref')})})
    const result=await r.json()
    if(!r.ok||!result.ok)throw new Error('unconfirmed')
    clearCommercialSubmission('demonstracao');requestId.current=null
    if(result.confirmationUrl===confirmationPath('demonstracao')){window.location.assign(confirmationPath('demonstracao'));return}
    setDone(true)
  }catch{setError('Não foi possível confirmar o pedido. Verifique a ligação e tente novamente.')}
  finally{pending.current=false;setBusy(false)}
 }
 const input='mt-1.5 block w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100'
 return <section className="mx-auto max-w-5xl px-5">
  <div className="grid gap-10 md:grid-cols-2 md:items-start">
   <div className="space-y-5">
    <p className="text-sm font-semibold uppercase tracking-wider text-emerald-800">Conheça o KLASSE</p>
    <h1 className="text-4xl font-bold leading-tight text-slate-900 md:text-5xl" style={{fontFamily:'var(--font-sora),sans-serif'}}>Veja como o KLASSE pode transformar a gestão da sua escola.</h1>
    <p className="text-lg leading-relaxed text-slate-600">Marque uma demonstração da gestão escolar, financeira e fiscal. A nossa equipa apresenta o sistema e responde às suas questões.</p>
    <ul className="space-y-2 text-slate-700"><li>✓ Matrículas, avaliações, horários e documentos</li><li>✓ Propinas, pagamentos e controlo financeiro</li><li>✓ Conheça a oferta de facturação electrónica</li></ul>
    <a href={diagnostic} className="inline-block font-semibold text-emerald-800 underline underline-offset-4">Prefere começar pelo diagnóstico de gestão?</a>
   </div>
   {done?<div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm"><h2 className="text-2xl font-bold">Pedido recebido.</h2><p className="mt-2">A nossa equipa entrará em contacto para combinar a demonstração.</p><a className="btn-p mt-5" href="https://wa.me/244933349106?text=Ol%C3%A1%21%20J%C3%A1%20solicitei%20uma%20demonstra%C3%A7%C3%A3o%20do%20KLASSE">Continuar no WhatsApp</a></div>:
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm md:p-8">
      <h2 className="text-2xl font-bold text-slate-900">Solicitar demonstração</h2>
      <label className="block space-y-1 text-sm font-semibold">O seu nome<input className={input} name="nome" autoComplete="name" required minLength={2} maxLength={120}/></label>
      <label className="block space-y-1 text-sm font-semibold">Nome da escola ou colégio<input className={input} name="escola" placeholder="Ex.: Colégio Horizonte" autoComplete="organization" required minLength={2} maxLength={160}/></label>
      <div className="grid gap-4 sm:grid-cols-2">
       <label className="block space-y-1 text-sm font-semibold">Tipo de escola<select className={input} name="segmento" required defaultValue=""><option value="" disabled>Seleccione</option>{SCHOOL_TYPES.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
       <label className="block space-y-1 text-sm font-semibold">Número de alunos<select className={input} name="alunos" required defaultValue=""><option value="" disabled>Seleccione</option>{STUDENT_BANDS.map(b=><option key={b.value} value={b.value}>{b.label}</option>)}</select></label>
       <label className="block space-y-1 text-sm font-semibold">Província<select className={input} name="provincia" required defaultValue=""><option value="" disabled>Seleccione</option>{PROVINCES.map(p=><option key={p}>{p}</option>)}</select></label>
       <label className="block space-y-1 text-sm font-semibold">A sua função (opcional)<select className={input} name="cargo" defaultValue=""><option value="">Seleccione</option>{CONTACT_ROLES.map(c=><option key={c}>{c}</option>)}</select></label>
      </div>
      <label className="block space-y-1 text-sm font-semibold">WhatsApp<input className={input} name="whatsapp" type="tel" autoComplete="tel" placeholder="9XXXXXXXX" required maxLength={25}/></label>
      <label className="block space-y-1 text-sm font-semibold">E-mail<input className={input} name="email" type="email" autoComplete="email" required maxLength={254}/></label>
      <input className="hidden" tabIndex={-1} autoComplete="off" name="website" aria-hidden="true"/>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <button className="btn-p w-full justify-center py-4" disabled={busy}>{busy?'A guardar...':'Solicitar demonstração'}</button>
      <p className="text-xs text-slate-500">O pedido não tem compromisso. A equipa confirma a disponibilidade consigo.</p>
    </form>}
  </div>
 </section>
}
