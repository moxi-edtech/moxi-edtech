import type { NextRequest } from "next/server";
import { getSchoolStaffAvailability, provisionSchoolStaff } from "@/lib/auth/school-staff-provision.server";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return getSchoolStaffAvailability((await params).id);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return provisionSchoolStaff(req, (await params).id);
}
