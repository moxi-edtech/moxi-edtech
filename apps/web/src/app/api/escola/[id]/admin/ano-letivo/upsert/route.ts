import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// The legacy backup setup wizard must never create or activate sessions.
// Provisioning and the canonical academic lifecycle own these operations.
export async function POST() {
  return NextResponse.json({
    ok: false,
    code: "ACADEMIC_YEAR_CONTROLLED_WRITE_REQUIRED",
    error: "O ano lectivo é gerido pelo KLASSE. Utilize o fluxo oficial de preparação.",
  }, { status: 410 });
}
