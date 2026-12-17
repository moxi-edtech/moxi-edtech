import { SaftXsdValidationError, type SaftXsdValidationResult } from "./saftXsdValidator-types";
import { nativeProcessorRequest, useNativeProcessor, NativeProcessorError, NATIVE_XML_LIMIT } from "../runtime/native-processor-client";
export { SaftXsdValidationError, type SaftXsdValidationResult } from "./saftXsdValidator-types";

export async function validateSaftXmlWithXsd({ xml, xsdVersion }: {xml: string; xsdVersion: string}): Promise<SaftXsdValidationResult> {
  if (!useNativeProcessor()) {
    const { validateSaftXmlWithXsdNative } = await import("./saftXsdValidator-native");
    return validateSaftXmlWithXsdNative({xml,xsdVersion});
  }
  const validatedAt = new Date().toISOString();
  if (xsdVersion !== "AO_SAFT_1.01") throw new SaftXsdValidationError({code:"XSD_UNSUPPORTED_VERSION", message:"Versão XSD não suportada.", xsdVersion, xsdPath:null, validatedAt});
  const xsdPath = "SAF-T-AO1.01_01.xsd";
  try {
    if (Buffer.byteLength(xml) > NATIVE_XML_LIMIT) throw new NativeProcessorError(413);
    const response = await nativeProcessorRequest("saft",xml,"application/xml",4096);
    const result = JSON.parse(new TextDecoder().decode(response.bytes));
    if (response.contentType !== "application/json" || result.ok !== true || result.validator !== "xmllint" || result.xsdVersion !== xsdVersion || result.xsdPath !== xsdPath || !Number.isFinite(Date.parse(result.validatedAt)) || typeof result.output !== "string") throw new NativeProcessorError(502);
    return {ok:true, validator:"xmllint", xsdVersion, xsdPath, validatedAt:result.validatedAt, output:result.output};
  } catch (cause) {
    const invalid = cause instanceof NativeProcessorError && cause.status === 422;
    throw new SaftXsdValidationError({code:invalid?"XSD_VALIDATION_FAILED":"XSD_VALIDATOR_UNAVAILABLE", message:invalid?"XML SAF-T(AO) inválido no XSD oficial.":"Validação XSD indisponível; exportação bloqueada.", xsdVersion, xsdPath, validatedAt});
  }
}
