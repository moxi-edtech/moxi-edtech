// Candidate replacement for existing klasse-jobs-cron Worker, same schedule 06:00 UTC.
// No deployment or flag change in this PR; every WhatsApp topic is opt-in.
const ORIGIN="https://app.klasse.ao";
const TOPIC_EMAIL="grade_deadline_digest_email";
const TOPIC_TEACHER="grade_deadline_whatsapp";
const TOPIC_DIRECTOR="director_whatsapp_notice";
export async function runGradeJobs(event,env,fetcher=fetch,log=console.log){
 if(typeof env.OUTBOX_JOB_TOKEN!=="string"||!env.OUTBOX_JOB_TOKEN)return {ok:false,reason:"missing_token"};
 const headers={"x-job-token":env.OUTBOX_JOB_TOKEN,"content-type":"application/json"};
 const post=(path,payload)=>fetcher(ORIGIN+path,{method:"POST",headers,body:JSON.stringify(payload)});
 let gradeOk=false;
 try{
  const job=await post("/api/jobs/grade-deadlines",{source:"cloudflare-cron",cron:event.cron});
  const data=await job.json().catch(()=>null);gradeOk=job.ok&&data?.ok===true;
  log("grade-deadlines",{status:job.status,ok:gradeOk});
 }catch{log("grade-deadlines",{ok:false});}
 async function drain(topic){
  let count=0;
  for(let i=0;i<4;i++){
   try{
    const out=await post("/api/jobs/outbox?topic="+topic,{source:"cloudflare-cron"});
    const data=await out.json().catch(()=>null);
    const processed=data?.processed;
    if(!out.ok||!Number.isSafeInteger(processed)||processed<0||processed>25){log("outbox",{topic,status:out.status,ok:false,processed:count});return {ok:false,processed:count};}
    count+=processed;log("outbox",{topic,status:out.status,ok:true,processed});
    if(processed===0)return {ok:true,processed:count};
   }catch{log("outbox",{topic,ok:false,processed:count});return {ok:false,processed:count}}
  }
  return {ok:true,processed:count,limitReached:true};
 }
 // Preserve existing independent email drain; paid topics require successful same-day grade job.
 const email=await drain(TOPIC_EMAIL),results={gradeOk,email};
 if(gradeOk&&env.WHATSAPP_CRON_ACADEMIC_ENABLED==="true")results.teacher=await drain(TOPIC_TEACHER);
 if(gradeOk&&env.WHATSAPP_CRON_DIRECTOR_ENABLED==="true")results.director=await drain(TOPIC_DIRECTOR);
 return results;
}
export default {scheduled(event,env,ctx){ctx.waitUntil(runGradeJobs(event,env));}};
