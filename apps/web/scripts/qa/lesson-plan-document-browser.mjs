import {createServer} from 'node:http';import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';import {spawn,execFileSync} from 'node:child_process';import {tmpdir} from 'node:os';import {join,resolve,dirname} from 'node:path';import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const bundleDir=mkdtempSync(join(tmpdir(),'klasse-plan-doc-bundle-'));
const source="import React from \"react\";\nimport {createRoot} from \"react-dom/client\";\nimport LessonPlanDocument from \"__COMPONENT__\";\nconst plan={id:\"synthetic-plan\",data:\"2026-12-13\",updated_at:\"2026-12-13T12:00:00Z\",status:\"enviado\",tema:\"Funções de exemplo\",professor_nome:\"Professor de teste\",turma_nome:\"10.ª A\",disciplina_nome:\"Matemática\",turno:\"M\",escola_nome:\"Escola de teste\",escola_logo_url:null,arquivo_url:\"javascript:alert(1)\",created_at:\"2026-12-13T10:00:00Z\",submitted_at:\"2026-12-13T11:00:00Z\",approved_at:null,returned_reason:null,objetivos:\"Sumário de teste\",competencias:\"Objetivo de teste\",conteudos:\"Texto longo para verificar impressão. \".repeat(600),metodologia:\"Procedimento demonstrativo\",recursos:\"Quadro\",atividades:\"Livro\",avaliacao:\"Motivação de teste\",tarefa_casa:\"Exercícios\",anotacoes_alunos_avaliados:\"Anotação fictícia\",observacoes:\"FIM DO PLANO\"};\nconst root=createRoot(document.getElementById(\"app\")!);root.render(<><div id=\"other\">NÃO IMPRIMIR PAINEL</div><LessonPlanDocument plan={plan}/></>);\nObject.assign(window,{removePlan:()=>root.render(<div>Encerrado</div>),printCalls:0});\nwindow.print=()=>{(window as any).printCalls++};\n".replace('__COMPONENT__',join(root,'apps/web/src/components/layout/operacoes/LessonPlanDocument'));
writeFileSync(join(bundleDir,'entry.tsx'),source);
execFileSync(process.env.ESBUILD_BIN||join(root,'node_modules/.bin/esbuild'),[join(bundleDir,'entry.tsx'),'--bundle','--jsx=automatic','--tsconfig='+join(root,'apps/web/tsconfig.json'),'--platform=browser','--outfile='+join(bundleDir,'bundle.js')],{stdio:'inherit',env:{...process.env,NODE_PATH:[join(root,'apps/web/node_modules'),join(root,'node_modules'),process.env.NODE_PATH].filter(Boolean).join(':')}});

const server=createServer((req,res)=>{if(req.url==='/bundle.js'||req.url==='/bundle.css'){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(readFileSync(join(bundleDir,req.url.slice(1))));}else{res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="app"></div><script src="/bundle.js"></script>');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const dir=mkdtempSync(join(tmpdir(),'klasse-plan-print-'));const chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:['ignore','ignore','pipe']});
const assert=(v,m)=>{if(!v)throw Error(m);console.log('PASS:',m)};
try{
const address=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Chrome startup timeout')),10000);chrome.stderr.on('data',b=>{const m=b.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);if(m){clearTimeout(t);resolve(new URL(m[1]).host)}})});
const info=await(await fetch('http://'+address+'/json/new?'+encodeURIComponent(url),{method:'PUT'})).json();const ws=new WebSocket(info.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});let id=0;const pending=new Map();ws.onmessage=e=>{const x=JSON.parse(e.data);if(pending.has(x.id)){pending.get(x.id)(x);pending.delete(x.id)}};const send=(method,params={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});const run=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.result?.exceptionDetails)throw Error(JSON.stringify(x.result.exceptionDetails));return x.result?.result?.value};
for(let i=0;i<40;i++){if(await run('!!document.querySelector("[data-lesson-plan-print-root]")'))break;await new Promise(r=>setTimeout(r,100))}
assert(await run('document.querySelector("#app article").textContent.includes("Sumário de teste") && document.querySelector("#app article").textContent.includes("FIM DO PLANO")'),'full content including canonical labels and long final field');
assert(await run('document.querySelector("#app article").textContent.includes("Manhã") && document.querySelector("#app article").textContent.includes("Escola de teste")'),'school and academic context');
assert(await run('document.querySelector("#app article a")===null'),'unsafe attachment link rejected');
assert(await run('document.querySelector("#app article footer").textContent.includes("Documento gerado pelo KLASSE · klasse.ao")'),'system attribution in preview');
assert(await run('window.printCalls===0 && getComputedStyle(document.querySelector("[data-lesson-plan-print-root]")).display==="none"'),'no automatic print and hidden print root');
await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
assert(await run('document.documentElement.scrollWidth<=window.innerWidth'),'mobile document without horizontal overflow');
await run('document.querySelector("button").click()');
assert(await run('window.printCalls===1 && document.body.classList.contains("printing-lesson-plan")'),'explicit print only');
await send('Emulation.setEmulatedMedia',{media:'print'});
assert(await run('getComputedStyle(document.querySelector("#app")).display==="none" && getComputedStyle(document.querySelector("[data-lesson-plan-print-root]")).display==="block"'),'only selected document visible in print');
assert(await run('document.querySelector("[data-lesson-plan-print-root]").textContent.includes("FIM DO PLANO") && getComputedStyle(document.querySelector("[data-lesson-plan-print-root]")).overflowY==="visible"'),'long document retains content, no clipping');
// Verify actual generated multipage PDF text, when Poppler is installed.
const pdf=await send('Page.printToPDF',{preferCSSPageSize:true,displayHeaderFooter:false,printBackground:true});
if(!pdf.result?.data)throw Error("PDF rendering failed");
const pdfPath=join(bundleDir,"plan-test.pdf");writeFileSync(pdfPath,Buffer.from(pdf.result.data,"base64"));
try {
 const pages=execFileSync(process.env.PDFTOTEXT_BIN||"pdftotext",["-layout",pdfPath,"-"],{encoding:"utf8"}).split("\f").filter(page=>page.trim());
 assert(pages.length>1,"actual PDF spans multiple pages");
 assert(pages.every(page=>page.includes("Documento gerado pelo KLASSE · klasse.ao")),"attribution on every printed page");
 assert(pages.at(-1).includes("FIM DO PLANO")&&pages.every(page=>!page.includes("NÃO IMPRIMIR PAINEL")),"PDF preserves final content and isolates school document");
} catch(cause) { if(cause.code==="ENOENT")console.log("SKIP: pdftotext unavailable");else throw cause; }
await run('window.dispatchEvent(new Event("afterprint"))');
assert(await run('!document.body.classList.contains("printing-lesson-plan") && !document.querySelector("[data-print-active]")'),'afterprint restores UI');
await send('Emulation.setEmulatedMedia',{media:'screen'});
await run('document.querySelector("button").click();removePlan()');await new Promise(r=>setTimeout(r,100));
assert(await run('!document.body.classList.contains("printing-lesson-plan") && !document.querySelector("[data-lesson-plan-print-root]")'),'closing review removes print content and cleanup');
ws.close();
}finally{chrome.kill();server.close();setTimeout(()=>{try{rmSync(dir,{recursive:true,force:true});rmSync(bundleDir,{recursive:true,force:true})}catch{}},500)}
