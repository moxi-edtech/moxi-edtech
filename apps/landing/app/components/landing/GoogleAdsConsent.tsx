'use client'
import { useEffect,useState } from 'react'
import { conversionDestination } from '../../lib/google-ads'

const STORAGE='klasse:campaign-measurement'
export const CONSENT_EVENT='klasse:campaign-consent'
export type AdsWindow=Window&{dataLayer?:unknown[];gtag?:(...args:unknown[])=>void;klasseAdsConfigured?:boolean;klasseAdsSent?:Set<string>}
const ID=process.env.NEXT_PUBLIC_GOOGLE_ADS_ID
export function getAdsConsent(){try{return localStorage.getItem(STORAGE)==='granted'}catch{return false}}
function isConfigured(){return Boolean(conversionDestination(ID,process.env.NEXT_PUBLIC_GOOGLE_ADS_DEMO_LABEL)||conversionDestination(ID,process.env.NEXT_PUBLIC_GOOGLE_ADS_DIAGNOSIS_LABEL))}
export function ensureAdsTag(){
  if(!isConfigured()||!ID||!getAdsConsent())return false
  const w=window as AdsWindow
  if(!w.klasseAdsConfigured){
    w.dataLayer=w.dataLayer??[]
    w.gtag=w.gtag??function(){w.dataLayer?.push(arguments)}
    w.gtag('consent','default',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'})
    w.gtag('consent','update',{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'denied',analytics_storage:'denied'})
    w.gtag('js',new Date())
    w.gtag('config',ID,{send_page_view:false})
    const script=document.createElement('script');script.async=true;script.src='https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(ID);document.head.appendChild(script)
    w.klasseAdsConfigured=true
  }else w.gtag?.('consent','update',{ad_storage:'granted',ad_user_data:'granted',ad_personalization:'denied',analytics_storage:'denied'})
  return true
}
export function GoogleAdsConsent(){
 const [choice,setChoice]=useState<'granted'|'denied'|null>(null),[ready,setReady]=useState(false),[open,setOpen]=useState(false)
 useEffect(()=>{if(!isConfigured())return;try{const saved=localStorage.getItem(STORAGE);if(saved==='granted'||saved==='denied'){setChoice(saved);if(saved==='granted')ensureAdsTag()}}catch{}setReady(true)},[])
 function choose(next:'granted'|'denied'){
  try{localStorage.setItem(STORAGE,next)}catch{return}
  setChoice(next);setOpen(false)
  if(next==='granted')ensureAdsTag()
  else {const w=window as AdsWindow;w.gtag?.('consent','update',{ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'})}
  window.dispatchEvent(new Event(CONSENT_EVENT))
 }
 if(!ready)return null
 if(choice&&!open)return <button type="button" onClick={()=>setOpen(true)} className="fixed bottom-2 right-2 z-40 rounded-md bg-white px-2 py-1 text-xs text-slate-700 shadow">Preferências de privacidade</button>
 return <aside role="region" aria-label="Preferências de privacidade" className="fixed bottom-3 left-3 right-3 z-50 mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
  <p className="text-sm text-slate-800">Permite-nos medir se as campanhas do KLASSE ajudam as escolas a encontrar-nos? A tua escolha é opcional.</p>
  <div className="mt-3 flex flex-wrap gap-3"><button type="button" onClick={()=>choose('granted')} className="btn-p">Permitir</button><button type="button" onClick={()=>choose('denied')} className="btn-s">Agora não</button></div>
 </aside>
}
