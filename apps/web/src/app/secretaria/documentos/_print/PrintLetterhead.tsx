import type { ReactNode } from "react";
import {
  linhasCabecalhoDocumento,
  type TutelaDocumento,
} from "@/lib/pdf/cabecalhoDocumento";

/**
 * Cabeçalho canónico dos documentos escolares impressos.
 *
 * Extraído da variante que estava copiada em cinco páginas de impressão
 * (frequência, boletim-trimestral, ficha, cartão, comprovante-matricula). Ao
 * adoptá-lo num documento novo, o resultado fica igual ao dos restantes sem
 * voltar a copiar o markup — que é precisamente como as cinco cópias
 * divergiram.
 *
 * Componente de servidor: sem "use client", para poder ser consumido tanto por
 * Server Components (FinalDocumentPrint) como por páginas que já imprimem.
 *
 * O logótipo cai para a Insígnia da República quando a escola não tem um
 * configurado — é o mesmo fallback que os restantes documentos usam.
 */
export function PrintLetterhead({
  escolaNome,
  logoUrl,
  titulo,
  data,
  numero,
  tutela = "ministerio",
  provincia,
  municipio,
  provinciaCodigo,
  municipioCodigo,
}: {
  escolaNome?: string | null;
  logoUrl?: string | null;
  /** Tutela efectiva; provincial só imprime com geografia validada. */
  tutela?: TutelaDocumento;
  provincia?: string | null;
  municipio?: string | null;
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  /** Título do documento, ex.: "Certificado de Habilitações". */
  titulo: string;
  /** Data por extenso já formatada. Omitida, a linha não é renderizada. */
  data?: string | null;
  /** Identificação do documento (nº sequencial, código). ReactNode para
   *  acomodar os dois formatos que os documentos usam hoje. */
  numero?: ReactNode;
}) {
  // Mesmo contrato do cabeçalho comum (PDF): tutela territorial só
  // com província/município validados no catálogo Lei 8/25; sem
  // geografia canónica, nenhuma autoridade é inventada.
  const linhas = linhasCabecalhoDocumento({
    escola: escolaNome,
    documento: titulo,
    natureza: "oficial",
    tutela,
    provincia,
    municipio,
    provinciaCodigo,
    municipioCodigo,
  });
  return (
    <header className="space-y-2 text-center">
      <div className="flex justify-center">
        <img
          src={logoUrl ?? "/insignia_med.png"}
          alt="Insígnia da República de Angola"
          className="h-20 w-20 max-h-20 max-w-20 object-contain"
        />
      </div>
      {linhas.tutela.map((linha) => (
        <p key={linha} className="text-xs font-semibold uppercase text-muted-foreground">
          {linha}
        </p>
      ))}
      {linhas.escola ? (
        <h1 className="text-2xl font-semibold">{linhas.escola}</h1>
      ) : null}
      <p className="text-sm font-semibold uppercase">{titulo}</p>
      {data ? <p className="text-xs text-muted-foreground">Data: {data}</p> : null}
      {numero ? <p className="text-[11px] text-muted-foreground">{numero}</p> : null}
    </header>
  );
}
