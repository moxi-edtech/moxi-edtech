export function documentPreviewKind(path:string|null|undefined){
 if(/\.(pdf|png|jpe?g|webp)$/i.test(path??""))return "media" as const;
 if(/\.(xlsx|xls|csv)$/i.test(path??""))return "sheet" as const;
 return null;
}
export function safeDocumentMediaType(bytes:Uint8Array,declared:string,path:string){
 const ext=path.split(".").pop()?.toLowerCase();
 const starts=(v:number[])=>v.every((n,i)=>bytes[i]===n);
 if(ext==="pdf"&&declared==="application/pdf"&&starts([37,80,68,70,45]))return declared;
 if(ext==="png"&&declared==="image/png"&&starts([137,80,78,71,13,10,26,10]))return declared;
 if(["jpg","jpeg"].includes(ext??"")&&declared==="image/jpeg"&&starts([255,216,255]))return declared;
 if(ext==="webp"&&declared==="image/webp"&&starts([82,73,70,70])&&[87,69,66,80].every((n,i)=>bytes[8+i]===n))return declared;
 return null;
}
export const documentPending=(status:string)=>["pendente","processando","em_revisao_parceiro","pronto_para_klasse"].includes(status);
