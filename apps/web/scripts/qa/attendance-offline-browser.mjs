import { createServer } from 'node:http';import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs';import { spawn,execFileSync } from 'node:child_process';import { tmpdir } from 'node:os';import { join,resolve,dirname } from 'node:path';import { fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../../..');
const buildDir=mkdtempSync(join(tmpdir(),'klasse-attendance-bundle-'));
const base=join(root,'apps/web/src/lib/offline');
const imports=`import { readAttendanceDraft,writeAttendanceDraft,readAttendanceAction,clearOfflineData } from ${JSON.stringify(join(base,'store'))};\nimport { attendanceContextKey } from ${JSON.stringify(join(base,'attendance'))};\nimport { enqueueOfflineAction,processOfflineQueue } from ${JSON.stringify(join(base,'queue'))};\nObject.assign(window,{attendanceTest:{readAttendanceDraft,writeAttendanceDraft,readAttendanceAction,clearOfflineData,attendanceContextKey,enqueueOfflineAction,processOfflineQueue}});`;
writeFileSync(join(buildDir,'entry.ts'),imports);
execFileSync(process.env.ESBUILD_BIN||join(root,'node_modules/.bin/esbuild'),[join(buildDir,'entry.ts'),'--bundle','--platform=browser','--outfile='+join(buildDir,'bundle.js')],{stdio:'inherit'});
const scope={actorId:'a',escolaId:'s',professorId:'p',anoLetivoId:'y'},wrong={...scope,actorId:'b'};let active=scope,posts=0;
const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(join(buildDir,'bundle.js')));}else if(req.url==='/api/professor/presencas'){res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');if(req.method==='POST'){posts++;res.end(JSON.stringify({ok:true}));}else res.end(JSON.stringify({ok:true,scope:active}));}else{res.setHeader('Content-Type','text/html');res.end('<script src="/bundle.js"></script>');}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const dir=mkdtempSync(join(tmpdir(),'klasse-attendance-browser-'));const chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--disable-gpu','--no-first-run','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:['ignore','ignore','pipe']});
const assert=(v,m)=>{if(!v)throw Error(m);console.log('PASS:',m)};
try{
const address=await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('Chrome startup timeout')),10000);chrome.stderr.on('data',b=>{const m=b.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/);if(m){clearTimeout(t);resolve(new URL(m[1]).host)}})});
async function page(){const info=await(await fetch('http://'+address+'/json/new?'+encodeURIComponent(url),{method:'PUT'})).json();const ws=new WebSocket(info.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});let id=0;const pending=new Map();ws.onmessage=e=>{const x=JSON.parse(e.data);if(pending.has(x.id)){pending.get(x.id)(x);pending.delete(x.id)}};const send=(method,params)=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});const run=async expression=>{const x=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(x.result?.exceptionDetails)throw Error(JSON.stringify(x.result.exceptionDetails));return x.result?.result?.value};for(let i=0;i<30;i++){if(await run('!!window.attendanceTest'))break;await new Promise(r=>setTimeout(r,100))};return{run,ws};}
const a=await page(),b=await page();const ctx=JSON.stringify({...scope,turmaId:'t',disciplinaId:'d',data:'2026-12-14'}), key=await a.run('attendanceTest.attendanceContextKey('+ctx+')'),k=JSON.stringify(key);
const draft=await a.run('attendanceTest.writeAttendanceDraft('+k+',null,{student:"falta"})');
assert((await b.run('attendanceTest.readAttendanceDraft('+k+')')).marks.student==='falta','draft committed and restored in second tab');
const rev=JSON.stringify(draft.revision);const results=await Promise.all([a.run('attendanceTest.writeAttendanceDraft('+k+','+rev+',{student:"presente"}).then(()=>true,()=>false)'),b.run('attendanceTest.writeAttendanceDraft('+k+','+rev+',{student:"atraso"}).then(()=>true,()=>false)')]);
assert(results.filter(Boolean).length===1,'compare-and-set rejects simultaneous stale draft');
const latest=await a.run('attendanceTest.readAttendanceDraft('+k+')');
const request={type:'professor_presencas',attendanceScope:scope,attendanceContextId:key,expectedDraftRevision:latest.revision,url:'/api/professor/presencas',method:'POST',headers:{'Content-Type':'application/json','idempotency-key':'one'},body:JSON.stringify({presencas:[{aluno_id:'student',status:latest.marks.student}]})};
const submit='attendanceTest.enqueueOfflineAction('+JSON.stringify(request)+').then(()=>true,()=>false)';
const submitted=await Promise.all([a.run(submit),b.run(submit)]);
assert(submitted.filter(Boolean).length===1,'atomic draft-to-queue prevents duplicate across tabs');
assert(await b.run('attendanceTest.readAttendanceDraft('+k+')')===null,'draft removed only after committed queue write');
await a.run('attendanceTest.clearOfflineData()');assert((await b.run('attendanceTest.readAttendanceAction('+k+')')).status==='pending','pending preserved after logout cleanup');
active=wrong;await Promise.all([a.run('attendanceTest.processOfflineQueue()'),b.run('attendanceTest.processOfflineQueue()')]);assert(posts===0,'other authenticated account cannot replay scoped item');
active=scope;await Promise.all([a.run('attendanceTest.processOfflineQueue()'),b.run('attendanceTest.processOfflineQueue()')]);assert(posts===1,'Web Locks permit one replay across tabs');
assert((await a.run('attendanceTest.readAttendanceAction('+k+')')).status==='synced','server receipt persisted');
const c=await page();assert((await c.run('attendanceTest.readAttendanceAction('+k+')')).status==='synced','receipt recovered by reopened page');
a.ws.close();b.ws.close();c.ws.close();
}finally{chrome.kill();server.close();setTimeout(()=>{try{rmSync(dir,{recursive:true,force:true});rmSync(buildDir,{recursive:true,force:true})}catch{}},500)}
