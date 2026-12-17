import { missingProfessorPage } from "@/lib/server/professor-http-404";
export const dynamic = "force-dynamic";
export async function GET() { return missingProfessorPage(); }
