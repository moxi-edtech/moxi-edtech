import { missingProfessorPage } from "@/lib/server/professor-http-404";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) { return missingProfessorPage((await params).id); }
