import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { createElement, type ReactElement } from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { normalizeIntakeLogoNative } from "../../apps/web/src/lib/crm/school-intake-image-native";
import { validateSaftXmlWithXsdNative } from "../../apps/web/src/lib/fiscal/saftXsdValidator-native";
import { SaftXsdValidationError } from "../../apps/web/src/lib/fiscal/saftXsdValidator-types";
import { PautaGeralV1 } from "../../apps/web/src/templates/pdf/ministerio/PautaGeralV1";
import { PautaAnualV1 } from "../../apps/web/src/templates/pdf/ministerio/PautaAnualV1";
import type { PautaGeralPayload } from "../../apps/web/src/lib/pedagogico/pauta-geral-types";
import type { PautaAnualPayload } from "../../apps/web/src/lib/pedagogico/pauta-anual-types";
import { NATIVE_LOGO_LIMIT, NATIVE_XML_LIMIT, NATIVE_PDF_LIMIT } from "../../apps/web/src/lib/runtime/native-processor-client";

const digest = (s: string) => createHash("sha256").update(s).digest();
class RequestLimit extends Error {}
async function readBounded(req: IncomingMessage, limit: number) {
  const declared = req.headers["content-length"];
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > limit)) throw new RequestLimit();
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += b.length; if (size > limit) throw new RequestLimit();
    chunks.push(b);
  }
  return Buffer.concat(chunks, size);
}
function send(res: ServerResponse, status: number, type: string, body: Buffer | string) {
  res.writeHead(status, {"Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options":"nosniff"});
  res.end(body);
}
const json = (res: ServerResponse, status: number, data: unknown) => send(res, status, "application/json", JSON.stringify(data));
export function createNativeProcessor(token: string) {
  if (token.length < 32) throw new Error("Native processor requires a dedicated secret");
  const expected = digest("Bearer " + token);
  let active = 0;
  const server = createServer(async (req, res) => {
    if (!timingSafeEqual(expected, digest(req.headers.authorization ?? ""))) { json(res, 401, {error:"unauthorized"}); return; }
    if (req.method !== "POST") { json(res, 405, {error:"method"}); return; }
    const op = req.url;
    if (!["/v1/logo","/v1/saft","/v1/pauta-geral","/v1/pauta-anual"].includes(op ?? "")) { json(res,404,{error:"not_found"}); return; }
    if (active >= 2) { json(res,503,{error:"busy"}); return; }
    active++;
    try {
      const contentType = req.headers["content-type"] ?? "";
      if (op === "/v1/logo") {
        if (!["image/png","image/jpeg","image/webp"].includes(contentType)) { json(res,415,{error:"media"}); return; }
        const bytes = await readBounded(req,NATIVE_LOGO_LIMIT);
        const result = await normalizeIntakeLogoNative(new File([new Uint8Array(bytes)],"logo",{type:contentType}));
        send(res,200,"image/png",result); return;
      }
      if (op === "/v1/saft") {
        if (contentType !== "application/xml") { json(res,415,{error:"media"}); return; }
        const xml = (await readBounded(req,NATIVE_XML_LIMIT)).toString("utf8");
        // No DTD or external entities are needed in the official SAF-T document.
        if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) { json(res,422,{error:"invalid_xml"}); return; }
        const result = await validateSaftXmlWithXsdNative({xml,xsdVersion:"AO_SAFT_1.01"});
        // Evidence is returned without temporary filesystem paths or input content.
        json(res,200,{ok:true,validator:result.validator,xsdVersion:result.xsdVersion,validatedAt:result.validatedAt,xsdPath:"SAF-T-AO1.01_01.xsd",output:"XML validated against official XSD"});
        return;
      }
      if (contentType !== "application/json") { json(res,415,{error:"media"}); return; }
      const payload = JSON.parse((await readBounded(req,NATIVE_LOGO_LIMIT)).toString("utf8"));
      if (!payload || typeof payload.metadata !== "object" || !Array.isArray(payload.alunos) || !Array.isArray(payload.disciplinas) || payload.alunos.length > 1000 || payload.disciplinas.length > 100) { json(res,422,{error:"invalid_payload"}); return; }
      const element = op === "/v1/pauta-geral"
        ? createElement(PautaGeralV1,payload as PautaGeralPayload)
        : createElement(PautaAnualV1,payload as PautaAnualPayload);
      const pdf = await renderToBuffer(element as unknown as ReactElement<DocumentProps>);
      if (pdf.length > NATIVE_PDF_LIMIT) { json(res,413,{error:"output_limit"}); return; }
      send(res,200,"application/pdf",pdf);
    } catch(error) {
      if (error instanceof RequestLimit) { if (!res.destroyed) json(res,413,{error:"size"}); }
      else if (error instanceof SaftXsdValidationError) json(res,error.code === "XSD_VALIDATION_FAILED" ? 422 : 503,{error:error.code});
      else if (op === "/v1/logo") json(res,422,{error:"invalid_image"});
      else json(res,500,{error:"processing_failed"});
    } finally { active--; }
  });
  server.requestTimeout=30_000; server.headersTimeout=10_000; server.keepAliveTimeout=5_000;
  return server;
}
