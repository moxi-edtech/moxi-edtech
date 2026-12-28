import { saveCommercialLead } from '../../lib/commercial-lead'
import { campaignMetadata, confirmationPath, issueConfirmation, UUID, type LeadIntent } from '../../lib/lead-confirmation'
import { leadProfile } from '../../lib/lead-profile'

const RATE_WINDOW_MS = 60_000
const RATE_MAX = 5
const rateStore = new Map<string, number[]>()
const normalizeText = (value:unknown) => typeof value==='string'?value.trim():''
const QUESTION_KEYS=['matriculas','financeiro','pautas','comunicacao','controlo'] as const
function isRateLimited(ip:string) {
  const now=Date.now(), min=now-RATE_WINDOW_MS
  if(rateStore.size>=10000) for(const [key,entries] of rateStore) if(entries.every(t=>t<=min)) rateStore.delete(key)
  if(rateStore.size>=10000&&!rateStore.has(ip)) return true
  const entries=(rateStore.get(ip)??[]).filter(t=>t>min)
  if(entries.length>=RATE_MAX)return true
  rateStore.set(ip,[...entries,now]);return false
}
function result(body:object,status=200,cookie?:string|null){
  const headers=new Headers({'Content-Type':'application/json','Cache-Control':'no-store'})
  if(cookie)headers.set('Set-Cookie',cookie)
  return new Response(JSON.stringify(body),{status,headers})
}
export async function POST(request:Request) {
  const ip=request.headers.get('cf-connecting-ip')??request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()??'unknown'
  if(isRateLimited(ip))return result({ok:false,error:'rate_limited'},429)
  const body=await request.json().catch(()=>null)
  if(!body||typeof body!=='object'||Array.isArray(body))return result({ok:false,error:'invalid_payload'},400)
  const intent:LeadIntent=body.intent===undefined?'diagnostico':body.intent
  const legacy=body.intent===undefined&&body.submissionId===undefined
  const submissionId=legacy?crypto.randomUUID():normalizeText(body.submissionId)
  if(!['diagnostico','demonstracao'].includes(intent)||!UUID.test(submissionId)||normalizeText(body.website))return result({ok:false,error:'invalid_payload'},400)
  const nome=normalizeText(body.nome), escola=normalizeText(body.escola), email=normalizeText(body.email).toLowerCase()
  const phone=normalizeText(body.whatsapp).replace(/[\s()-]/g,'')
  const alunos=body.alunos===undefined?0:Number(body.alunos)
  if(nome.length<2||nome.length>120||escola.length<2||escola.length>160||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\+?\d{9,15}$/.test(phone)||!Number.isInteger(alunos)||alunos<0||alunos>100000)return result({ok:false,error:'missing_fields'},400)
  const answers:Record<string,number>={}
  let score=0
  if(intent==='diagnostico'){
    for(const k of QUESTION_KEYS){const v=body.answers?.[k];if(typeof v==='number'&&Number.isInteger(v)&&v>=1&&v<=4){answers[k]=v;score+=v}}
    if(Object.keys(answers).length!==QUESTION_KEYS.length)return result({ok:false,error:'incomplete_diagnosis'},400)
  }
  const affiliate=normalizeText(body.afiliado).toUpperCase()
  const saved=await saveCommercialLead({submissionId,intent,nome,escola,phone,email,alunos,score,answers,afiliado:/^[A-Z0-9_-]{1,50}$/.test(affiliate)?affiliate:null,metadata:{pathname:intent==='demonstracao'?'/demonstracao':'/diagnostico',utm:campaignMetadata(body.utm),perfil:leadProfile(body)}})
  if(!saved.ok)return result({ok:false,error:saved.error},saved.status)
  const proof=await issueConfirmation(process.env.KLASSE_LEAD_CONFIRMATION_SECRET,intent,saved.id).catch(()=>null)
  return result({ok:true,confirmationUrl:proof?confirmationPath(intent):null},200,proof)
}
