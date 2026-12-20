import assert from "node:assert/strict";
import test from "node:test";
import { privateProofLink, privateProofPath, proofBelongsToSchool, proofBelongsToPayment } from "../../lib/private-proof";

const project = "https://example.supabase.co";
const prefix = project + "/storage/v1/object/public/formacao-comprovativos/";
test("proof locators enforce storage origin, bucket, and tenant", () => {
  assert.equal(privateProofPath(prefix + "school/course/file.pdf", project), "school/course/file.pdf");
  assert.equal(privateProofPath(prefix + "school/course/%2Fother.pdf", project), null);
  assert.equal(privateProofPath(prefix.replace("example.supabase.co", "other.example") + "school/course/file.pdf", project), null);
  assert.equal(privateProofPath(prefix + "school/course/%252e%252e/file.pdf", project), null);
  assert.equal(proofBelongsToSchool("school/course/file.pdf", "school"), true);
  assert.equal(proofBelongsToSchool("other/course/file.pdf", "school"), false);
  assert.equal(proofBelongsToSchool("school/course/sub/file.pdf", "school"), false);
  assert.equal(privateProofLink("staging", "id", prefix + "school/course/file.pdf"), "/api/formacao/comprovativos/staging/id?format=pdf");
});
test("payment locators bind student and obligation", () => {
  const path = "comprovativos-mensalidade/pagamentos/school/student/item-123.pdf";
  assert.equal(proofBelongsToPayment(path, "school", "student", "item"), true);
  assert.equal(proofBelongsToPayment(path, "school", "other", "item"), false);
  assert.equal(proofBelongsToPayment(path, "other", "student", "item"), false);
  assert.equal(proofBelongsToPayment(path, "school", "student", "different"), false);
});
