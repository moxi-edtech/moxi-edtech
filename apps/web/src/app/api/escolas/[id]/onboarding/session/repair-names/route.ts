import { NextResponse } from "next/server";

// Retired compatibility endpoint; never mutate sessions or their dependants.
// Existing clients receive a deterministic response instead of partial writes.
export async function POST() {
  return NextResponse.json({
    ok: false, code: "ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED",
    error: "As datas são geridas pelo calendário oficial.",
  }, { status: 410 });
}
