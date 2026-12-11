import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSchoolStaffAvailability, provisionSchoolStaff } from "@/lib/auth/school-staff-provision.server";

export const dynamic = "force-dynamic";

function schoolId(req: NextRequest) {
  return z.string().uuid().safeParse(req.nextUrl.searchParams.get("schoolId"));
}

export async function GET(req: NextRequest) {
  const school = schoolId(req);
  if (!school.success) return NextResponse.json({ ok: false }, { status: 400 });
  return getSchoolStaffAvailability(school.data, true);
}

export async function POST(req: NextRequest) {
  const school = schoolId(req);
  if (!school.success) return NextResponse.json({ ok: false, error: "Seleccione uma escola." }, { status: 400 });
  return provisionSchoolStaff(req, school.data, true);
}
