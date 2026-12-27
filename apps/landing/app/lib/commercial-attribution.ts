import { campaignKeys, campaignMetadata, UUID, type LeadIntent } from './lead-confirmation'
type Query = {get(name:string):string|null}
export function campaignFromQuery(query:Query) {
  return campaignMetadata(Object.fromEntries(campaignKeys.map(key=>[key,query.get(key)])))
}
// Carry first-party campaign information through explicit internal navigation only.
// No Google tag execution and no PII in query parameters.
export function commercialHref(path:'/demonstracao'|'/diagnostico', search:string) {
  const query = new URLSearchParams(search)
  const values = campaignFromQuery(query)
  const afiliado = query.get('afiliado') ?? query.get('ref')
  const out = new URLSearchParams(values)
  if(afiliado && /^[A-Za-z0-9_-]{1,50}$/.test(afiliado)) out.set('afiliado',afiliado)
  return out.size ? path+'?'+out.toString() : path
}
function newRequestId(){
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID()
  const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128
  const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('')
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)
}
export function commercialSubmissionId(intent:LeadIntent) {
  const key = 'klasse:lead:'+intent
  try {
    const stored = sessionStorage.getItem(key)
    if(stored&&UUID.test(stored)) return stored
    const id=newRequestId();sessionStorage.setItem(key,id);return id
  } catch {return newRequestId()}
}
export function clearCommercialSubmission(intent:LeadIntent) {
  try {sessionStorage.removeItem('klasse:lead:'+intent)}catch{}
}
