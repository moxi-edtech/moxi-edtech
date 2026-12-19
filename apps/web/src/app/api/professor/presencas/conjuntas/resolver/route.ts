import { handleSharedAttendance } from "@/lib/professor/shared-attendance-http";

export function POST(request: Request) {
  return handleSharedAttendance(request, "resolve");
}

