import sharp from "sharp";

export const MAX_LOGO_BYTES=2*1024*1024;
const mimeFormats: Record<string,string>={"image/png":"png","image/jpeg":"jpeg","image/webp":"webp"};

export async function normalizeIntakeLogo(file:File) {
  if(!Object.prototype.hasOwnProperty.call(mimeFormats,file.type)||file.size===0||file.size>MAX_LOGO_BYTES) throw new Error("Use uma imagem PNG, JPG ou WebP até 2 MB.");
  try {
    const image=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:16_000_000,failOn:"warning"});
    const metadata=await image.metadata();
    if(metadata.format!==mimeFormats[file.type]||(metadata.pages??1)>1) throw Error("Formato inválido");
    const bytes=await image.rotate().resize(1024,1024,{fit:"inside",withoutEnlargement:true}).png({compressionLevel:9,palette:true,quality:90}).toBuffer();
    if(bytes.length>MAX_LOGO_BYTES)throw Error("Imagem demasiado grande");
    return bytes;
  } catch { throw new Error("Não foi possível ler a imagem. Escolha outro logótipo."); }
}

export function intakeLogoPath(data:unknown,id:string):string|null {
  if(!data||typeof data!=="object"||!("logo_path" in data))return null;
  const path=data.logo_path;
  return typeof path==="string"&&path.startsWith(id+"/logo/")&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/.test(path.slice(id.length+6))?path:null;
}

