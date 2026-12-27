import { downloadFilenameFromDisposition } from "@/lib/documentos/nominalExportOptions";

export async function validatePautaPdfResponse(response:Response){
 const contentType=response.headers.get("content-type")??"";
 if(!response.ok){
  const result: {error?:unknown}=contentType.includes("json")?await response.json().catch(()=>({})):{};
  const message=typeof result.error==="string"&&result.error.trim()?result.error:null;
  throw new Error(message??(response.status===401?"A sessão expirou. Volte a entrar.":response.status===403?"Não tem acesso à pauta desta turma.":"Não foi possível baixar a pauta. Tente novamente."));
 }
 if(!contentType.toLowerCase().includes("application/pdf"))throw new Error("O servidor não devolveu um PDF. Tente novamente.");
 const blob=await response.blob();
 const signature=new TextDecoder().decode(await blob.slice(0,5).arrayBuffer());
 if(signature!=="%PDF-")throw new Error("O ficheiro recebido é inválido. Tente novamente.");
 return blob;
}

export async function downloadPautaPdf(url:string,fallback:string,signal:AbortSignal){
 const response=await fetch(url,{cache:"no-store",credentials:"same-origin",signal});
 const blob=await validatePautaPdfResponse(response);
 if(signal.aborted)return;
 const objectUrl=URL.createObjectURL(blob);
 const link=document.createElement("a");
 link.href=objectUrl;link.download=downloadFilenameFromDisposition(response.headers.get("content-disposition"))??fallback;
 try{document.body.appendChild(link);link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);}
}
