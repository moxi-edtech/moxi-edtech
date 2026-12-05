import test from "node:test";
import assert from "node:assert/strict";
import {messageReadSchema,unreadLabel,unreadMessageIds} from "../../src/lib/crm/message-inbox";
const id="30000000-0000-4000-8000-000000000001";
const msg={id,sender_type:"escola",sender_name:"QA",message:"Teste",created_at:null};
test("exact message acknowledgement validates UUIDs, count and schema",()=>{
 assert.equal(messageReadSchema.safeParse({ids:[id]}).success,true);
 for(const body of [{ids:[]},{ids:["bad"]},{ids:Array(101).fill(id)},{ids:[id],all:true}])assert.equal(messageReadSchema.safeParse(body).success,false);
});
test("only unread messages included, duplicates removed",()=>{
 assert.deepEqual(unreadMessageIds([{...msg,unread:false},{...msg,unread:true},{...msg,unread:true}]),[id]);
 assert.deepEqual(unreadMessageIds([msg]),[]);
 assert.equal(unreadLabel(1),"1 mensagem não lida");
 assert.equal(unreadLabel(2),"2 mensagens não lidas");
});
