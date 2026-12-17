"use client";
import { Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
export default function SchoolPortalLinks({url,label="portal da escola"}:{url:string;label?:string}) {
 const [status,setStatus]=useState("");
 const style="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium";
 return <div className="flex flex-wrap items-center gap-2">
  <button type="button" className={style} onClick={async()=>{try{await navigator.clipboard.writeText(url);setStatus("Link copiado.");}catch{setStatus("Abra o link e copie o endereço.");}}}><Copy size={16}/>Copiar link{label==="candidatura"?" de candidatura":""}</button>
  <a className={style} href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/>Abrir {label}</a>
  {status&&<span className="text-xs text-muted-foreground" role="status">{status}</span>}
 </div>;
}
