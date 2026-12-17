// Release metadata is set only by the operator after integrity verification and pilot approval.
 // Never accept a download destination from the request or from the school.
export function approvedWindowsRelease(raw:string|undefined,sha256:string|undefined,version:string|undefined) {
 if(!raw||!sha256||!version||!(/^[a-f0-9]{64}$/).test(sha256)||!(/^[0-9]+\.[0-9]+\.[0-9]+$/).test(version))return null;
 try{
  const url=new URL(raw);
  if(url.protocol!=="https:"||url.hostname!=="downloads.klasse.ao"||url.port||url.username||url.password||url.search||url.hash||
     url.pathname!=="/connect/"+version+"/KLASSE-Connect-Setup.exe")return null;
  return {url:url.href,sha256,version};
 }catch{return null;}
}
