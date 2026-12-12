import {fileURLToPath} from "node:url";import path from "node:path";
const dir=path.dirname(fileURLToPath(import.meta.url));
export default {
 cacheDir:path.join(process.env.TMPDIR??"/private/tmp","klasse-pedagogical-parity-vite"),
 root:dir,publicDir:path.resolve(dir,"../../public"),
 server:{fs:{allow:[path.resolve(dir,"../../../..")]}},
 resolve:{dedupe:["react","react-dom"],alias:[
 {find:"@/features/turmas/actions",replacement:path.resolve(dir,"turma-server-action.ts")},
 {find:"@/hooks/useEscolaId",replacement:path.resolve(dir,"school.ts")},
 {find:"next/navigation",replacement:path.resolve(dir,"navigation.ts")},
 {find:"next/link",replacement:path.resolve(dir,"../next-link.tsx")},
 {find:"next/dynamic",replacement:path.resolve(dir,"../next-dynamic.tsx")},
 {find:"~",replacement:path.resolve(dir,"../../src")},{find:"@",replacement:path.resolve(dir,"../../src")},
 {find:"react-dom",replacement:path.resolve(dir,"../../node_modules/react-dom")},
 {find:"react",replacement:path.resolve(dir,"../../node_modules/react")}
 ]},
 esbuild:{jsx:"automatic",jsxImportSource:"react"},css:{postcss:path.resolve(dir,"../..")},
 define:{"process.env.NODE_ENV":JSON.stringify("test")}
};
