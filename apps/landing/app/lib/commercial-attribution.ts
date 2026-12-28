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
/** Devolve o link interno com a campanha do URL actual, ou null se não houver nada a acrescentar. */
export function campaignHref(href:string, current:string):string|null {
  const from=new URL(current)
  let to:URL
  try{to=new URL(href,from)}catch{return null}
  if(to.origin!==from.origin||href.startsWith('#')||to.pathname.startsWith('/api/')||/\.[a-z0-9]+$/i.test(to.pathname))return null
  if(to.pathname===from.pathname&&to.hash)return null
  const carried=new URLSearchParams(commercialHref('/demonstracao',from.search).split('?')[1]??'')
  let changed=false
  carried.forEach((value,key)=>{if(!to.searchParams.has(key)){to.searchParams.set(key,value);changed=true}})
  return changed?to.pathname+to.search+to.hash:null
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
