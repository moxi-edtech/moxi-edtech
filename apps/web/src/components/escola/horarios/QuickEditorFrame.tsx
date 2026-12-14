"use client";
import React,{useEffect,useRef,type ReactNode} from "react";
import {Button} from "@/components/ui/Button";
export const quickField="mt-1 block w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
export function QuickEditorFrame({title,children,busy,error,onClose}:{title:string;children:ReactNode;busy?:boolean;error?:string;onClose:()=>void}){
 const heading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{heading.current?.focus();heading.current?.scrollIntoView({block:"nearest"});},[]);
 return <section aria-label={title} className="space-y-3 rounded-xl border border-border bg-card p-3 text-sm">
 <div className="flex items-center justify-between gap-2"><h3 ref={heading} tabIndex={-1} className="font-semibold text-klasse-green">{title}</h3><Button variant="outline" size="sm" disabled={busy} onClick={onClose}>Fechar</Button></div>
 {children}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}</section>;
}
export async function quickRequest(url:string,init?:RequestInit){
 const res=await fetch(url,{cache:"no-store",...init});
 const json=await res.json().catch(()=>null);
 if(!res.ok||json?.ok!==true)throw new Error(typeof json?.error==="string"?json.error:"Não foi possível confirmar a operação. Actualize antes de repetir.");
 return json;
}
export function quickJSON(body:unknown,method="POST"):RequestInit{return {method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)};}
