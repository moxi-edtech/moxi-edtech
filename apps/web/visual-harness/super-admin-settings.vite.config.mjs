import base from "./vite.config.mjs";
import { fileURLToPath } from "node:url";
export default {...base,resolve:{...base.resolve,alias:[{find:"@/lib/supabaseClient",replacement:fileURLToPath(new URL("./super-admin-settings-db.ts",import.meta.url))},...base.resolve.alias]}};
