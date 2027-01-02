import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { createAdmissionPrintGrant, verifyAdmissionPrintGrant, ADMISSION_PRINT_TTL } from "../../src/lib/admissoes/print-access";
import { drawValidationQr } from "../../src/lib/pdf/qr";
import { INSIGNIA_MED_DATA } from "../../src/lib/provas/insignia-med";
import { safeLogoData } from "../../src/lib/provas/branding";

const scope = {
  escolaId: "00000000-0000-4000-8000-000000000001",
  alunoId: "00000000-0000-4000-8000-000000000002",
  docId: "00000000-0000-4000-8000-000000000003",
};
test("admission print grants are bounded, signed and document-specific", () => {
  const previous = process.env.ADMISSION_PRINT_SECRET;
  process.env.ADMISSION_PRINT_SECRET = "synthetic-test-secret-not-a-real-secret-123456";
  try {
    const now = 1796800000;
    const token = createAdmissionPrintGrant(scope, now)!;
    assert.deepEqual(verifyAdmissionPrintGrant(token, scope.docId, now), { ...scope, exp: now + ADMISSION_PRINT_TTL });
    assert.equal(verifyAdmissionPrintGrant(token, scope.alunoId, now), null);
    assert.equal(verifyAdmissionPrintGrant(token, scope.docId, now + ADMISSION_PRINT_TTL), null);
    assert.equal(verifyAdmissionPrintGrant(undefined, scope.docId, now), null);
    assert.equal(verifyAdmissionPrintGrant(token.slice(0,-1) + (token.endsWith("0") ? "1" : "0"), scope.docId, now), null);
    const [payload, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload,"base64url").toString());
    claims.escolaId = scope.alunoId;
    assert.equal(verifyAdmissionPrintGrant(Buffer.from(JSON.stringify(claims)).toString("base64url")+"."+signature, scope.docId, now), null);
    process.env.ADMISSION_PRINT_SECRET = "short";
    assert.equal(createAdmissionPrintGrant(scope,now), null);
    const previousService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      delete process.env.ADMISSION_PRINT_SECRET;
      process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-unrelated-key-012345678901234567";
      assert.equal(createAdmissionPrintGrant(scope,now), null);
      assert.equal(verifyAdmissionPrintGrant(token, scope.docId, now), null);
    } finally {
      if (previousService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = previousService;
    }
  } finally {
    if (previous === undefined) delete process.env.ADMISSION_PRINT_SECRET;
    else process.env.ADMISSION_PRINT_SECRET = previous;
  }
});

const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
test("public print gates the privileged read and scopes it to active enrollment proof", () => {
  const page = src("app/(publico)/admissoes/[escolaSlug]/consultar/print/page.tsx");
  assert.ok(page.indexOf("if (!grant)") < page.indexOf("const supabase = supabaseServerRole()"));
  assert.match(page, /escolaId !== grant.escolaId/);
  for (const clause of ['.eq("id", docId)', '.eq("escola_id", grant.escolaId)', '.eq("aluno_id", grant.alunoId)', '.eq("tipo", "comprovante_matricula")', '.is("revoked_at", null)']) assert.ok(page.includes(clause), clause);
  const route = src("app/api/public/admissoes/[escolaSlug]/consultar/route.ts");
  assert.ok(route.indexOf("if (!isAuthorized)") < route.indexOf("printGrant = createAdmissionPrintGrant"));
  assert.match(route, /httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict"/);
  assert.match(src("app/secretaria/documentos/_print/getDocumento.ts"), /\.is\("revoked_at", null\)/);
});
test("student print routes reuse a single explicit ownership check", () => {
  for (const route of ["cartao", "ficha", "frequencia"]) {
    const page = src(`app/aluno/documentos/[docId]/${route}/print/page.tsx`);
    assert.match(page, /<PrintDocument docId=\{docId\} requireStudentOwnership/);
    assert.doesNotMatch(page, /getDocumentoEmitido\(/);
  }
});
test("PDF validation QR is local and preserves a quiet zone", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([200,200]);
  drawValidationQr(page, "https://app.klasse.ao/documentos/synthetic?hash="+"a".repeat(64), 20,20,80);
  const bytes = await pdf.save();
  assert.equal(Buffer.from(bytes.subarray(0,5)).toString(), "%PDF-");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  assert.doesNotMatch(src("lib/pdf/qr.ts"), /fetch\(|quickchart/);
});
test("proof insignia is an embedded PNG, independent of runtime filesystem and sharp", () => {
  assert.equal(safeLogoData(INSIGNIA_MED_DATA), INSIGNIA_MED_DATA);
  assert.equal(Buffer.from(INSIGNIA_MED_DATA.split(",")[1],"base64").subarray(1,4).toString(),"PNG");
  assert.doesNotMatch(src("lib/provas/loadInstitution.ts"), /node:fs|sharp|readFile\(/);
});
