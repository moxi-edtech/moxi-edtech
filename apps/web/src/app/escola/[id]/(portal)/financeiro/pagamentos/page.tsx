import RecebimentosPage from "../recebimentos/page";

export const dynamic = "force-dynamic";

/** Endereço antigo: abre o mesmo ecrã de Recebimentos, já no histórico. */
export default function PagamentosPage(props: Parameters<typeof RecebimentosPage>[0]) {
  return (
    <RecebimentosPage
      params={props.params}
      searchParams={Promise.resolve(props.searchParams).then((filters) => ({ ...filters, vista: filters?.vista ?? "historico" as const }))}
    />
  );
}
