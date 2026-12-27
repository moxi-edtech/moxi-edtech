'use client'
import { useEffect,useState } from 'react'
import { ADS_CONSENT_STORAGE as STORAGE,ADS_DENIED,ADS_GRANTED,adsTagId,expiredAdsCookies } from '../../lib/google-ads'

export const CONSENT_EVENT='klasse:campaign-consent'
export type AdsWindow=Window&{dataLayer?:unknown[];gtag?:(...args:unknown[])=>void;klasseAdsSent?:Set<string>}
function isConfigured(){return Boolean(adsTagId(process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,process.env.NEXT_PUBLIC_GOOGLE_ADS_DEMO_LABEL,process.env.NEXT_PUBLIC_GOOGLE_ADS_DIAGNOSIS_LABEL))}
export function getAdsConsent(){try{return localStorage.getItem(STORAGE)==='granted'}catch{return false}}
// The tag itself is loaded by adsBootstrap in the layout, with consent denied by default.
export function grantAdsConsent(){
  const w=window as AdsWindow
  if(!isConfigured()||!w.gtag||!getAdsConsent())return false
  w.gtag('consent','update',ADS_GRANTED)
  return true
}
export function GoogleAdsConsent(){
 const [choice,setChoice]=useState<'granted'|'denied'|null>(null),[ready,setReady]=useState(false),[open,setOpen]=useState(false)
 useEffect(()=>{if(!isConfigured())return;try{const saved=localStorage.getItem(STORAGE);if(saved==='granted'||saved==='denied'){setChoice(saved)}}catch{}setReady(true)},[])
 function choose(next:'granted'|'denied'){
  try{localStorage.setItem(STORAGE,next)}catch{return}
  setChoice(next);setOpen(false)
  if(next==='granted')grantAdsConsent()
  else {
   (window as AdsWindow).gtag?.('consent','update',ADS_DENIED)
   for(const expired of expiredAdsCookies(document.cookie,location.hostname))document.cookie=expired
  }
  window.dispatchEvent(new Event(CONSENT_EVENT))
 }
 if(!ready)return null
 if(choice&&!open)return <button type="button" onClick={()=>setOpen(true)} className="fixed bottom-2 right-2 z-40 rounded-md bg-white px-2 py-1 text-xs text-slate-700 shadow">Preferências de privacidade</button>
 return <aside role="region" aria-label="Preferências de privacidade" className="fixed bottom-3 left-3 right-3 z-50 mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
  <p className="text-sm text-slate-800">Podemos usar cookies do Google para medir se os anúncios do KLASSE ajudam as escolas a encontrar-nos? É opcional. Sem a sua autorização, o Google recebe apenas sinais técnicos, sem cookies. <a href="/privacidade#medicao-anuncios" className="underline">Saber mais</a></p>
  <div className="mt-3 flex flex-wrap gap-3"><button type="button" onClick={()=>choose('granted')} className="btn-p">Permitir</button><button type="button" onClick={()=>choose('denied')} className="btn-s">Agora não</button></div>
 </aside>
}
