import type { LeadIntent } from './lead-confirmation'
// Configuration values are public identifiers, not secrets. Absent or malformed => no tag.
export function conversionDestination(id:string|undefined,label:string|undefined){
  return id&&/^AW-\d+$/.test(id)&&label&&/^[A-Za-z0-9_-]{1,100}$/.test(label)?id+'/'+label:null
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
