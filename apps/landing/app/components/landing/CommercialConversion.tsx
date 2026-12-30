'use client'
import { useEffect } from 'react'
import { conversionPayload,configuredLabel } from '../../lib/google-ads'
import type { LeadIntent } from '../../lib/lead-confirmation'
import { CONSENT_EVENT,getAdsConsent,grantAdsConsent,type AdsWindow } from './GoogleAdsConsent'
export function CommercialConversion({intent,eventId}:{intent:LeadIntent,eventId:string}){
 useEffect(()=>{
  const send=()=>{
   const payload=conversionPayload({id:process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,label:configuredLabel(intent),eventId,granted:getAdsConsent()})
   if(!payload||!grantAdsConsent())return
   const w=window as AdsWindow
   const key=payload.send_to+':'+payload.transaction_id
   w.klasseAdsSent??=new Set()
   if(w.klasseAdsSent.has(key))return
   w.klasseAdsSent.add(key)
   // Reload/retry may queue this exact event; Google deduplicates transaction_id per action.
   w.gtag?.('event','conversion',payload)
  }
  send();window.addEventListener(CONSENT_EVENT,send)
  return ()=>window.removeEventListener(CONSENT_EVENT,send)
 },[intent,eventId])
 return null
}
