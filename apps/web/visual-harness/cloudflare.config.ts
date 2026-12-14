// Only for the synthetic identity visual lab. Never a production target.
import {defineConfig,defineWorker} from "cf/config";
export default defineConfig({worker:defineWorker({
 name:"klasse-app-homologacao",
 compatibilityDate:"2026-11-23",
 workersDev:process.env.KLASSE_ID_VISUAL_ACCESS_VERIFIED==="true",
 previewUrls:false,
 assets:{htmlHandling:"none",notFoundHandling:"none"},
})});
