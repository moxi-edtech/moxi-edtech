export async function load(url,context,nextLoad){
 if(url.endsWith('/components/layout/operacoes/print/lesson-plan-document.module.css')){
  return {format:'module',shortCircuit:true,source:'export default new Proxy({}, {get: (_target,key)=>String(key)});'};
 }
 return nextLoad(url,context);
}
