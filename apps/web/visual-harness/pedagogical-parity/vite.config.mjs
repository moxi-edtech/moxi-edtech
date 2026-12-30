import {fileURLToPath} from "node:url";import path from "node:path";
import {tmpdir} from "node:os";
import {accessSync,constants,mkdirSync} from "node:fs";
const dir=path.dirname(fileURLToPath(import.meta.url));
// The isolated CI runner is Linux; /private/tmp is a macOS-only fallback.
// Fail before starting the server if the dependency cache cannot be written.
const cacheDir=path.resolve(process.env.KLASSE_PEDAGOGICAL_VITE_CACHE_DIR ?? path.join(tmpdir(),"klasse-pedagogical-parity-vite"));
mkdirSync(cacheDir,{recursive:true});
accessSync(cacheDir,constants.R_OK|constants.W_OK|constants.X_OK);
export default {
 cacheDir,
 root:dir,publicDir:path.resolve(dir,"../../public"),
 server:{fs:{allow:[path.resolve(dir,"../../../..")]}},
 resolve:{dedupe:["react","react-dom"],alias:[
 {find:"@/lib/supabaseClient",replacement:path.resolve(dir,"timetable-auth.ts")},
 {find:"@/features/turmas/actions",replacement:path.resolve(dir,"turma-server-action.ts")},
 {find:"@/hooks/useEscolaId",replacement:path.resolve(dir,"school.ts")},
 {find:"next/navigation",replacement:path.resolve(dir,"navigation.ts")},
 {find:"next/link",replacement:path.resolve(dir,"../next-link.tsx")},
 {find:"next/dynamic",replacement:path.resolve(dir,"../next-dynamic.tsx")},
 {find:"~",replacement:path.resolve(dir,"../../src")},{find:"@",replacement:path.resolve(dir,"../../src")},
 {find:"react-dom",replacement:path.resolve(dir,"../../node_modules/react-dom")},
 {find:"react",replacement:path.resolve(dir,"../../node_modules/react")}
 ]},
 // Pre-bundle the dashboard's observed direct dependencies together, rather than
 // letting a lazy modal trigger re-optimization and a full page reload mid-test.
 // The grades drawer imports the official PDF renderer; optimize its package
 // graph so CommonJS dependencies (including base64-js) are not served as ESM.
 optimizeDeps:{
  noDiscovery:true,
  include:["react","react-dom","react-dom/client","react/jsx-runtime","react/jsx-dev-runtime",
   "@dnd-kit/core","@heroicons/react/24/outline","@radix-ui/react-dialog","@radix-ui/react-slot",
   "@react-pdf/renderer","@supabase/ssr","@supabase/supabase-js","class-variance-authority","clsx","framer-motion",
   "katex","lucide-react","recharts","tailwind-merge","xlsx","zod"]
 },
 esbuild:{jsx:"automatic",jsxImportSource:"react"},css:{postcss:path.resolve(dir,"../..")},
 define:{"process.env.NODE_ENV":JSON.stringify("test"),"process.env.NEXT_PUBLIC_SUPABASE_URL":JSON.stringify("http://127.0.0.1:1"),"process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY":JSON.stringify("fixture-only"),"process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY":JSON.stringify("fixture-only"),"process.env.NEXT_PUBLIC_SUPABASE_REALTIME_ENABLED":JSON.stringify("false")}
};
