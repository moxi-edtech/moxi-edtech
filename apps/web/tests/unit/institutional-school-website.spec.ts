import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { emptyWebsiteContent, readWebsiteContent, websiteContentSchema } from "../../src/lib/school-website-content";
const file = "12345678-1234-1234-1234-123456789abc.jpg";
test("legacy editorial data retains all existing text and receives optional institutional defaults", () => {
  const legacy = { about: "Apresentação", mission: "Missão", values: "Valores", gallery: [{file,caption:"Pátio"}], news:[{title:"Aviso",body:"Informação"}] };
  const next = readWebsiteContent(legacy);
  assert.equal(next.about, legacy.about); assert.deepEqual(next.gallery, legacy.gallery);
  assert.equal(next.news[0].kind, "news"); assert.equal(next.heroTitle, ""); assert.equal(next.coverFile, "");
});
test("cover must be a selected gallery file and contacts must be valid", () => {
  const content = {...emptyWebsiteContent(), gallery:[{file,caption:"Pátio"}],coverFile:file, email:"secretaria@example.org",phone:"+244 923 000 000",address:"Morada institucional"};
  assert.equal(websiteContentSchema.safeParse(content).success,true);
  for (const patch of [{coverFile:"https://example.org/photo.jpg"},{gallery:[]},{email:"javascript:alert(1)"},{phone:"123;45678"}]) assert.equal(websiteContentSchema.safeParse({...content,...patch}).success,false);
});
test("editorial UTF-8 payload cannot exceed the existing JSONB size budget", () => {
  const news = Array.from({length:8},(_,i)=>({title:"Evento "+i,body:"😀".repeat(1000),kind:"event" as const}));
  assert.equal(websiteContentSchema.safeParse({...emptyWebsiteContent(),about:"界".repeat(3000),news}).success,false);
});
test("institutional content precedes digital services and uses published tenant-bound images only", () => {
  const landing = readFileSync(new URL("../../src/app/(publico)/escolas/[escolaSlug]/page.tsx", import.meta.url),"utf8");
  const editor = readFileSync(new URL("../../src/components/escola/settings/WebsitePaletteSettings.tsx", import.meta.url),"utf8");
  for (const id of ["instituicao","oferta","galeria","noticias","contactos"]) assert.ok(landing.indexOf(`id="${id}"`) < landing.indexOf('id="servicos"'));
  assert.match(landing,/photos.find\(photo => photo.file === content.coverFile\)/);
  assert.match(landing,/websiteGalleryPath\(school.id, photo.file\)/);
  assert.match(landing,/Powered by/);
  assert.match(editor,/coverFile: p.coverFile === photo.file \? "" : p.coverFile/);
  assert.match(editor,/Publicar alterações/);
});
