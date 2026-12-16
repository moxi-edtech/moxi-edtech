import AlunoDossierPage from "@/app/secretaria/(portal-secretaria)/alunos/[id]/page";

type Params = {
  id: string;
  alunoId: string;
};

export default async function AlunoDossierEscolaPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams?: Promise<{ ano?: string }>;
}) {
  const { id, alunoId } = await params;

  return AlunoDossierPage({ params: Promise.resolve({ id: alunoId }), escolaId: id, searchParams });
}
