import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeAngolanPhone, angolanPhoneInput, formatAngolanPhone } from "../../src/lib/phone/angola";

test("Angolan phone accepts optional, national, international and formatted numbers", () => {
 for(const v of ["923456789", "923 456 789", "+244 923 456 789", "00244923456789", "244923456789"]) assert.equal(normalizeAngolanPhone(v),"+244923456789");
 for(const v of ["", " ", null, undefined]) assert.equal(normalizeAngolanPhone(v),null);
 for(const v of ["+55 11 99999-9999","+24492345678","1234567890","92345678x","++244923456789"]) assert.equal(normalizeAngolanPhone(v),undefined);
 assert.equal(angolanPhoneInput("+244 923 456 789"),"923456789");
 assert.equal(formatAngolanPhone("923456789"),"923 456 789");
 assert.equal(normalizeAngolanPhone(angolanPhoneInput("+55 11 99999-9999")),undefined);
 assert.equal(normalizeAngolanPhone(angolanPhoneInput("9234567890")),undefined);
});
