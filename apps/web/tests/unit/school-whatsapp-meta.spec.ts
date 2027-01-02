import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import {
  schoolMetaKey,sealSchoolMetaToken,openSchoolMetaToken,checkSchoolMetaConnection,
  checkSchoolMetaConnectionDetailed,sendSchoolMetaTemplate,
  sealSchoolMetaAppSecret,openSchoolMetaAppSecret,
  verifySchoolMetaWebhookSignature,parseSchoolMetaWebhook,
} from "../../src/lib/server/school-whatsapp-meta";

const school="4089c237-b2f8-4317-b2d5-8a9db07284af";
const scope={school,accountId:"123456789",phoneId:"987654321"};
const token="synthetic_credential_not_real_12345";

test("school Meta credentials are encrypted and bound to identity",()=>{
  const key=randomBytes(32);
  assert.equal(schoolMetaKey(key.toString("base64url"))?.equals(key),true);
  assert.equal(schoolMetaKey("invalid"),null);
  const sealed=sealSchoolMetaToken(key,scope,token);
  assert.ok(!sealed.includes(token));
  assert.equal(openSchoolMetaToken(key,scope,sealed),token);
  assert.throws(()=>openSchoolMetaToken(key,{...scope,school:"another"},sealed));
  assert.throws(()=>openSchoolMetaToken(key,{...scope,phoneId:"12345"},sealed));
  assert.throws(()=>openSchoolMetaToken(key,{...scope,accountId:"12345"},sealed));
  assert.throws(()=>openSchoolMetaToken(randomBytes(32),scope,sealed));
});

test("Meta test checks membership with read-only fixed origin and no token in URL",async()=>{
  let calls=0;
  const mock:typeof fetch=async(input,init)=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,"https://graph.facebook.com");
    assert.equal(url.pathname,"/v25.0/"+scope.accountId+"/phone_numbers");
    assert.equal(url.searchParams.has("access_token"),false);
    assert.equal(init?.method,undefined);
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer "+token);
    if(calls===1)return Response.json({data:[{id:"55555"}],paging:{next:"https://untrusted.invalid",cursors:{after:"cursor1"}}});
    assert.equal(url.searchParams.get("after"),"cursor1");
    return Response.json({data:[{id:scope.phoneId}]});
  };
  assert.equal(await checkSchoolMetaConnection(scope,token,mock),true);
  assert.equal(calls,2);
});

test("Meta test refuses an unrelated number, invalid input or failed request",async()=>{
  let calls=0;
  const mock:typeof fetch=async()=>{calls++;return Response.json({data:[{id:"55555"}]});};
  assert.equal(await checkSchoolMetaConnection(scope,token,mock),false);
  assert.equal(await checkSchoolMetaConnection({...scope,accountId:"../bad"},token,mock),false);
  assert.equal(calls,1);
  assert.equal(await checkSchoolMetaConnection(scope,token,async()=>{throw new Error("network");}),false);
});

test("app secret is sealed apart from the token and never interchangeable",()=>{
  const key=randomBytes(32);
  const sealed=sealSchoolMetaAppSecret(key,scope,"app-secret-value-123456");
  assert.equal(openSchoolMetaAppSecret(key,scope,sealed),"app-secret-value-123456");
  assert.throws(()=>openSchoolMetaToken(key,scope,sealed));
  assert.throws(()=>openSchoolMetaAppSecret(key,{...scope,school:"another"},sealed));
});

test("detailed proof requires identity, send tier and an approved Utility template",async()=>{
  const mock:typeof fetch=async(input)=>{
    const url=new URL(String(input));
    if(url.pathname.endsWith("/phone_numbers"))return Response.json({data:[{
      id:scope.phoneId,display_phone_number:"+244 900 000 000",verified_name:"Alfa",
      quality_rating:"GREEN",whatsapp_business_manager_messaging_limit:"TIER_250",
    }]});
    assert.ok(url.pathname.endsWith("/message_templates"));
    return Response.json({data:[
      {name:"school_general_notice",language:"pt_PT",status:"APPROVED",category:"UTILITY"},
      {name:"promo",language:"pt_PT",status:"APPROVED",category:"MARKETING"},
      {name:"pending_one",language:"pt_PT",status:"PENDING",category:"UTILITY"},
    ]});
  };
  const proof=await checkSchoolMetaConnectionDetailed(scope,token,mock);
  assert.equal(proof.verified,true);
  assert.equal(proof.displayPhoneNumber,"+244 900 000 000");
  assert.deepEqual(proof.approvedUtilityTemplates.map(t=>t.name),["school_general_notice"]);

  const noTemplate:typeof fetch=async(input)=>{
    const url=new URL(String(input));
    if(url.pathname.endsWith("/phone_numbers"))return Response.json({data:[{id:scope.phoneId,whatsapp_business_manager_messaging_limit:"TIER_250"}]});
    return Response.json({data:[{name:"promo",language:"pt_PT",status:"APPROVED",category:"MARKETING"}]});
  };
  const withoutTemplate=await checkSchoolMetaConnectionDetailed(scope,token,noTemplate);
  assert.equal(withoutTemplate.verified,false);assert.equal(withoutTemplate.missing,"template");
  // O campo por número foi retirado pela Meta: pedi-lo ou aceitá-lo falharia com uma conta real.
  let fields="";
  const legacy:typeof fetch=async(input)=>{const url=new URL(String(input));
    if(url.pathname.endsWith("/phone_numbers")){fields=url.searchParams.get("fields")??"";return Response.json({data:[{id:scope.phoneId,messaging_limit_tier:"TIER_250"}]});}
    return Response.json({data:[{name:"school_general_notice",language:"pt_PT",status:"APPROVED",category:"UTILITY"}]});};
  assert.equal((await checkSchoolMetaConnectionDetailed(scope,token,legacy)).missing,"sending");
  assert.equal(fields.split(",").includes("messaging_limit_tier"),false);
  assert.ok(fields.split(",").includes("whatsapp_business_manager_messaging_limit"));
  assert.equal((await checkSchoolMetaConnectionDetailed(scope,token,async()=>Response.json({data:[{id:"55555"}]}))).missing,"number");
  assert.equal((await checkSchoolMetaConnectionDetailed(scope,token,async()=>Response.json({error:{code:190}},{status:401}))).missing,"access");
});

test("template send classifies accepted, refused, retryable and uncertain",async()=>{
  const base={scope,token,toPhone:"244900000000",templateName:"school_general_notice",language:"pt_PT",parameters:["Ana","Alfa","Aviso"]};
  let seen:any=null;
  const ok:typeof fetch=async(_input,init)=>{seen=JSON.parse(String(init?.body));return Response.json({messages:[{id:"wamid.1"}]});};
  assert.deepEqual(await sendSchoolMetaTemplate(base,ok),{kind:"accepted",providerMessageId:"wamid.1"});
  assert.equal(seen.type,"template");
  assert.deepEqual(seen.template.components[0].parameters.map((p:any)=>p.text),base.parameters);

  const refused:typeof fetch=async()=>Response.json({error:{code:190}},{status:401});
  const r=await sendSchoolMetaTemplate(base,refused);
  assert.equal(r.kind,"not_sent"); assert.equal(r.kind==="not_sent"&&r.refused,true);

  const limited:typeof fetch=async()=>Response.json({error:{code:130429}},{status:429});
  const q=await sendSchoolMetaTemplate(base,limited);
  assert.equal(q.kind,"not_sent"); assert.equal(q.kind==="not_sent"&&q.retryable,true);

  const boom:typeof fetch=async()=>{throw new Error("network");};
  assert.equal((await sendSchoolMetaTemplate(base,boom)).kind,"uncertain");
  const five:typeof fetch=async()=>Response.json({},{status:500});
  assert.equal((await sendSchoolMetaTemplate(base,five)).kind,"uncertain");
  const noId:typeof fetch=async()=>Response.json({messages:[]});
  assert.equal((await sendSchoolMetaTemplate(base,noId)).kind,"uncertain");
  assert.equal((await sendSchoolMetaTemplate({...base,templateName:"Texto Livre!"},ok)).kind,"not_sent");
});

test("webhook signature and parsing keep identity, dedup key, cost and opt-out",()=>{
  const body=JSON.stringify({object:"whatsapp_business_account",entry:[{
    id:scope.accountId,changes:[{value:{
      metadata:{phone_number_id:scope.phoneId},
      statuses:[{id:"wamid.1",status:"delivered",timestamp:"1700000000",
        pricing:{category:"utility",billable:true,pricing_model:"PMP"}}],
      messages:[{id:"wamid.in",from:"244900000000",type:"text",timestamp:"1700000001",text:{body:"PARAR"}}],
    }}],
  }]});
  const signature="sha256="+createHmac("sha256","app-secret-value-123456").update(body).digest("hex");
  assert.equal(verifySchoolMetaWebhookSignature(body,signature,"app-secret-value-123456"),true);
  assert.equal(verifySchoolMetaWebhookSignature(body,signature,"wrong-secret-value-123"),false);
  assert.equal(verifySchoolMetaWebhookSignature(body,null,"app-secret-value-123456"),false);
  const parsed=parseSchoolMetaWebhook(JSON.parse(body));
  assert.equal(parsed?.accountId,scope.accountId);
  assert.equal(parsed?.phoneId,scope.phoneId);
  assert.equal(parsed?.events[0]?.key,"status:wamid.1:delivered:1700000000");
  assert.equal(parsed?.events[0]?.costCategory,"utility");
  assert.equal(parsed?.events[0]?.billable,true);
  assert.equal(parsed?.events[1]?.optOut,true);
  assert.equal(parseSchoolMetaWebhook({object:"page",entry:[]}),null);
});
