import {
  findMunicipalityByCodes,
  provinceByCode,
} from "./territorialMunicipalities";

/**
 * Território canónico da escola (Lei 8/25): códigos, nunca texto livre.
 * `provincia_codigo` ex.: AOHLA18; `municipio_codigo` ex.: AOHLA1804.
 * Ausente = ainda não configurado: os documentos omitem a tutela
 * territorial, nunca inventam autoridade. Município só com província
 * e só quando pertence a essa província no catálogo.
 */
export type TerritorioEscola = {
  provinciaCodigo: string | null;
  municipioCodigo: string | null;
  provincia: string | null;
  municipio: string | null;
};

export const TERRITORIO_VAZIO: TerritorioEscola = {
  provinciaCodigo: null,
  municipioCodigo: null,
  provincia: null,
  municipio: null,
};

const codigo = (valor: unknown) =>
  typeof valor === "string" && valor.trim() ? valor.trim().toUpperCase() : null;

/** Resolve códigos guardados para nomes do catálogo; inválido omite. */
export function resolverTerritorioEscola(
  provinciaCodigo: unknown,
  municipioCodigo: unknown,
): TerritorioEscola {
  const prov = provinceByCode(codigo(provinciaCodigo));
  if (!prov) return TERRITORIO_VAZIO;
  const mun = findMunicipalityByCodes(prov.code, codigo(municipioCodigo));
  return {
    provinciaCodigo: prov.code,
    municipioCodigo: mun?.code ?? null,
    provincia: prov.name,
    municipio: mun?.municipality ?? null,
  };
}

export type ValidacaoTerritorio =
  | { ok: true; territorio: TerritorioEscola }
  | { ok: false; status: 400 | 409; error: string };

/**
 * Validação de escrita partilhada (configuração e onboarding): código
 * desconhecido ou município de outra província é recusado; alterar um
 * território já registado exige confirmação explícita, porque muda o
 * cabeçalho de todos os documentos da escola.
 */
export function validarTerritorioEscola(input: {
  provinciaCodigo: unknown;
  municipioCodigo: unknown;
  actual?: TerritorioEscola | null;
  confirmarAlteracao?: boolean;
}): ValidacaoTerritorio {
  const provCodigo = codigo(input.provinciaCodigo);
  const munCodigo = codigo(input.municipioCodigo);
  if (!provCodigo && !munCodigo) {
    return { ok: true, territorio: TERRITORIO_VAZIO };
  }
  const prov = provinceByCode(provCodigo);
  if (!prov) {
    return { ok: false, status: 400, error: "Seleccione uma província válida." };
  }
  let mun: ReturnType<typeof findMunicipalityByCodes> = null;
  if (munCodigo) {
    mun = findMunicipalityByCodes(prov.code, munCodigo);
    if (!mun) {
      return {
        ok: false,
        status: 400,
        error: "O município seleccionado não pertence à província indicada.",
      };
    }
  }
  const territorio: TerritorioEscola = {
    provinciaCodigo: prov.code,
    municipioCodigo: mun?.code ?? null,
    provincia: prov.name,
    municipio: mun?.municipality ?? null,
  };
  const actual = input.actual;
  const alterou =
    actual?.provinciaCodigo &&
    (actual.provinciaCodigo !== territorio.provinciaCodigo ||
      actual.municipioCodigo !== territorio.municipioCodigo);
  if (alterou && !input.confirmarAlteracao) {
    return {
      ok: false,
      status: 409,
      error:
        "A província/município já registados mudam o cabeçalho de todos os documentos. Confirme a alteração para guardar.",
    };
  }
  return { ok: true, territorio };
}
