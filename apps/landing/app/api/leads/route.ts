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
  const supabaseUrl=process.env.SUPABASE_URL??process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey=process.env.SUPABASE_SERVICE_ROLE_KEY
  if(!supabaseUrl||!supabaseKey)return result({ok:false,error:'missing_config'},500)
  try{
    const response=await fetch(supabaseUrl+'/rest/v1/rpc/klasse_landing_commercial_lead_v1',{
      method:'POST',headers:{'Content-Type':'application/json',apikey:supabaseKey,Authorization:'Bearer '+supabaseKey},
      body:JSON.stringify({p_submission_id:submissionId,p_intent:intent,p_nome:nome,p_escola:escola,p_phone:phone,p_email:email,p_alunos:alunos,p_score:score,p_answers:answers,p_afiliado:/^[A-Z0-9_-]{1,50}$/.test(affiliate)?affiliate:null,p_metadata:{pathname:intent==='demonstracao'?'/demonstracao':'/diagnostico',utm:campaignMetadata(body.utm),perfil:leadProfile(body)}})
    })
    if(!response.ok)return result({ok:false,error:'upstream_error'},502)
    const receipt=await response.json()
    if(receipt?.ok===false&&receipt?.error==='submission_conflict')return result({ok:false,error:'submission_conflict'},409)
    if(receipt?.ok!==true||!UUID.test(receipt.id??'')||!UUID.test(receipt.crm_lead_id??''))return result({ok:false,error:'unconfirmed_lead'},502)
    const proof=await issueConfirmation(process.env.KLASSE_LEAD_CONFIRMATION_SECRET,intent,receipt.id).catch(()=>null)
    return result({ok:true,confirmationUrl:proof?confirmationPath(intent):null},200,proof)
  }catch{return result({ok:false,error:'upstream_error'},502)}
}
