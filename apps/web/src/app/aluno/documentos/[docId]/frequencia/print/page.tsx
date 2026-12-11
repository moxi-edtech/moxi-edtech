import PrintDocument from "@/app/secretaria/documentos/_print/DeclaracaoFrequenciaPrintDocument";

export const dynamic = "force-dynamic";
export default async function PrintPage({ params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params;
  return <PrintDocument docId={docId} requireStudentOwnership />;
}
