import test from "node:test";
import assert from "node:assert/strict";
import { angolaDateTimeInput, parseAngolaDateTimeInput } from "../../src/lib/crm/school-implementation";

test("views and saves deadlines in Angola time", () => {
  assert.equal(angolaDateTimeInput("2026-12-09T18:27:00+00:00"), "2026-12-09T19:27");
  assert.equal(parseAngolaDateTimeInput("2026-12-09T19:27"), "2026-12-09T18:27:00.000Z");
  assert.equal(angolaDateTimeInput("2026-12-09T23:30:00Z"), "2026-12-10T00:30");
});
test("blank dates clear the deadline and impossible dates are rejected", () => {
  assert.equal(parseAngolaDateTimeInput(""), null);
  assert.equal(parseAngolaDateTimeInput("2026-02-29T12:00"), undefined);
  assert.equal(parseAngolaDateTimeInput("2026-12-04T18:00Z"), undefined);
});
