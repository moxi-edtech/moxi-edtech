import { NextResponse } from "next/server";

// Compatibility endpoint: approval was retired; prepare the curriculum before creating a turma.
export async function POST() {
  return NextResponse.json({ ok: false, error: "Crie as turmas na estrutura académica antes de importar.", code: "TURMA_APPROVAL_RETIRED" }, { status: 410 });
}
