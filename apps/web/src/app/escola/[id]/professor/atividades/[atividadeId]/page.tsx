import ProfessorAtividadeDetalhesPage from "@/app/professor/atividades/[id]/page";

export default async function Page({ params }: { params: Promise<{ id: string; atividadeId: string }> }) {
  const { atividadeId } = await params;
  return <ProfessorAtividadeDetalhesPage params={Promise.resolve({ id: atividadeId })} />;
}
