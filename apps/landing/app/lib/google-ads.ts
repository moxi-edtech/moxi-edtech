import type { LeadIntent } from './lead-confirmation'
// Configuration values are public identifiers, not secrets. Absent or malformed => no tag.
export function conversionDestination(id:string|undefined,label:string|undefined){
  return id&&/^AW-\d+$/.test(id)&&label&&/^[A-Za-z0-9_-]{1,100}$/.test(label)?id+'/'+label:null
}
export const ADS_CONSENT_STORAGE='klasse:campaign-measurement'
export const ADS_DENIED={ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',analytics_storage:'denied'} as const
export const ADS_GRANTED={ad_storage:'granted',ad_user_data:'granted',ad_personalization:'denied',analytics_storage:'denied'} as const
export function adsTagId(id:string|undefined,demo?:string,diagnosis?:string){
  return id&&(conversionDestination(id,demo)||conversionDestination(id,diagnosis))?id:null
}
/**
 * Inline script for <head>. The tag loads on every visit so Google can detect it, but consent
 * defaults to denied (no cookies, click IDs redacted) and the default is queued before gtag.js
 * is requested. Only a saved "granted" choice lifts it. `id` must come from adsTagId.
 */
export function adsBootstrap(id:string){
  return `(function(w,d){w.dataLayer=w.dataLayer||[];w.gtag=w.gtag||function(){w.dataLayer.push(arguments)};`
    +`w.gtag('consent','default',${JSON.stringify(ADS_DENIED)});w.gtag('set','ads_data_redaction',true);`
    +`try{if(w.localStorage.getItem(${JSON.stringify(ADS_CONSENT_STORAGE)})==='granted')w.gtag('consent','update',${JSON.stringify(ADS_GRANTED)})}catch(e){}`
    +`w.gtag('js',new Date());w.gtag('config',${JSON.stringify(id)},{send_page_view:false});`
    +`var s=d.createElement('script');s.async=true;s.src=${JSON.stringify('https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(id))};d.head.appendChild(s)})(window,document)`
}
/** Expiry strings for the Google Ads cookies (_gcl_*), covering the host and its parent domains. */
export function expiredAdsCookies(cookie:string,hostname:string){
  const names=cookie.split(';').map(part=>part.split('=')[0].trim()).filter(name=>name.startsWith('_gcl_'))
  const labels=hostname.split('.')
  const domains=['',...labels.slice(0,-1).map((_,i)=>'; Domain='+labels.slice(i).join('.'))]
  return names.flatMap(name=>domains.map(domain=>name+'=; Max-Age=0; Path=/'+domain))
}
export function conversionPayload({id,label,eventId,granted}:{id?:string,label?:string,eventId:string,granted:boolean}){
  const sendTo=conversionDestination(id,label)
  if(!granted||!sendTo||!/^[a-f0-9]{64}$/.test(eventId))return null
  return {send_to:sendTo,transaction_id:eventId}
}
export function selectConversionLabel(intent:LeadIntent,demo?:string,diagnosis?:string){
  // Fail closed if the secondary action accidentally reuses the primary label.
  return intent==='demonstracao'?demo:diagnosis&&diagnosis!==demo?diagnosis:undefined
}
export function configuredLabel(intent:LeadIntent){
  return selectConversionLabel(intent,process.env.NEXT_PUBLIC_GOOGLE_ADS_DEMO_LABEL,process.env.NEXT_PUBLIC_GOOGLE_ADS_DIAGNOSIS_LABEL)
}
