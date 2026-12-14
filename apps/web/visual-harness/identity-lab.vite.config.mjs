import path from "node:path";
import {fileURLToPath} from "node:url";
import fixture from "./vite.config.mjs";
const root=path.dirname(fileURLToPath(import.meta.url));
export default {
 ...fixture,
 publicDir:false,
 resolve:{...fixture.resolve,alias:[{find:"next/image",replacement:path.join(root,"identity-lab-image.tsx")},...fixture.resolve.alias]},
 build:{outDir:path.join(root,"dist-identity-lab"),emptyOutDir:true,sourcemap:false,rollupOptions:{input:{editor:path.join(root,"identity-lab.html"),profiles:path.join(root,"institutional-access.html")}}},
};
