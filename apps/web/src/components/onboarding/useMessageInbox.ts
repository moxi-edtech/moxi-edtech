"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {unreadMessageIds,type Inbox} from "@/lib/crm/message-inbox";
export function useMessageInbox(endpoint:string,enabled=true,interval=30_000){
 const [data,setData]=useState<Inbox|null>(null),[error,setError]=useState(""),[marking,setMarking]=useState(false);
 const version=useRef(0),inflight=useRef(false),write=useRef(false),backoff=useRef(0);
 const request=useCallback(async(ids?:string[],force=false)=>{
  if(!enabled||(!ids&&(write.current||(!force&&inflight.current)||Date.now()<backoff.current))||ids&&write.current)return false;
  const g=++version.current;inflight.current=true;
  if(ids){write.current=true;setMarking(true);}
  try{
   const r=await fetch(endpoint,{cache:"no-store",...(ids?{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({ids})}:{})});
   const p=await r.json();if(g!==version.current)return false;
   if(r.status===429)backoff.current=Date.now()+600_000;
   if(!r.ok){if([401,403,404].includes(r.status))setData(null);throw Error(p.error||"Não foi possível carregar as mensagens.");}
   setData({status:p.status,messages:Array.isArray(p.messages)?p.messages:[],unread:Number(p.unread)||0});setError("");return true;
  }catch(e){if(g===version.current)setError(e instanceof Error?e.message:"Não foi possível carregar as mensagens.");return false;}
  finally{if(g===version.current){inflight.current=false;write.current=false;setMarking(false);}}
 },[endpoint,enabled]);
 useEffect(()=>{setData(null);setError("");setMarking(false);inflight.current=false;write.current=false;backoff.current=0;void request();return()=>{version.current++;};},[request]);
 useEffect(()=>{
  if(!enabled)return;let last=0;
  const refresh=()=>{if(document.visibilityState!=="visible"||Date.now()-last<750)return;last=Date.now();void request();};
  window.addEventListener("focus",refresh);window.addEventListener("pageshow",refresh);document.addEventListener("visibilitychange",refresh);
  const timer=window.setInterval(refresh,interval);
  return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refresh);window.clearInterval(timer);};
 },[enabled,interval,request]);
 return {data,error,marking,refresh:(force=false)=>request(undefined,force),markRead:()=>{const ids=unreadMessageIds(data?.messages??[]);return ids.length?request(ids):Promise.resolve(false);}};
}
