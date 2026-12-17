import { nativeProcessorRequest, useNativeProcessor, NATIVE_LOGO_LIMIT } from "../runtime/native-processor-client";
export const MAX_LOGO_BYTES = NATIVE_LOGO_LIMIT;
export async function normalizeIntakeLogo(file: File) {
  if (!["image/png","image/jpeg","image/webp"].includes(file.type) || !file.size || file.size > MAX_LOGO_BYTES) throw new Error("Use uma imagem PNG, JPG ou WebP até 2 MB.");
  if (!useNativeProcessor()) {
    const { normalizeIntakeLogoNative } = await import("./school-intake-image-native");
    return normalizeIntakeLogoNative(file);
  }
  try {
    const result = await nativeProcessorRequest("logo", file, file.type, MAX_LOGO_BYTES);
    const bytes = Buffer.from(result.bytes);
    if (result.contentType !== "image/png" || bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a") throw new Error("Invalid processor response");
    return bytes;
  } catch { throw new Error("Não foi possível ler a imagem. Escolha outro logótipo."); }
}

export function intakeLogoPath(data:unknown,id:string):string|null {
  if(!data||typeof data!=="object"||!("logo_path" in data))return null;
  const path=data.logo_path;
  return typeof path==="string"&&path.startsWith(id+"/logo/")&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/.test(path.slice(id.length+6))?path:null;
}

