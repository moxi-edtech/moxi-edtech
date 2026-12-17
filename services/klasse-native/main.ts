import { createNativeProcessor } from "./server";
const server = createNativeProcessor(process.env.KLASSE_NATIVE_PROCESSOR_TOKEN ?? "");
server.listen(Number(process.env.PORT ?? "8080"),"0.0.0.0");
