/** Draft territorial vocabulary. Do not treat this as a certified municipal catalogue. */
const provinces = {
  Bengo: "do Bengo", Benguela: "de Benguela", "Bié": "do Bié",
  Cabinda: "de Cabinda", Cuando: "do Cuando", Cubango: "do Cubango",
  "Cuanza-Norte": "do Cuanza-Norte", "Cuanza-Sul": "do Cuanza-Sul",
  Cunene: "do Cunene", Huambo: "do Huambo", "Huíla": "da Huíla",
  "Icolo e Bengo": "do Icolo e Bengo", Luanda: "de Luanda",
  "Lunda-Norte": "da Lunda-Norte", "Lunda-Sul": "da Lunda-Sul",
  Malanje: "de Malanje", Moxico: "do Moxico", "Moxico Leste": "do Moxico Leste",
  Namibe: "do Namibe", "Uíge": "do Uíge", Zaire: "do Zaire",
} as const;

export const PROVINCE_NAMES: string[] = Object.keys(provinces);

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
const provinceNames = new Map(Object.entries(provinces).map(([name, label]) => [normalize(name), label]));
// Grafias do anexo da Lei 8/25 sem hífen resolvem para a mesma província.
for (const [alias, canonical] of [["Cuanza Norte","Cuanza-Norte"],["Cuanza Sul","Cuanza-Sul"],["Lunda Norte","Lunda-Norte"],["Lunda Sul","Lunda-Sul"]] as const) {
  provinceNames.set(normalize(alias), provinces[canonical]);
}

export type InstitutionalHeaderInput = {
  schoolName: string;
  province?: string | null;
  municipality?: string | null;
  authority: "institutional" | "ministerial" | "provincial" | "municipal";
};

export type InstitutionalHeaderResult =
  | { ok: true; lines: string[] }
  | { ok: false; reason: "SCHOOL_REQUIRED" | "PROVINCE_UNKNOWN" | "MUNICIPALITY_UNVERIFIED" };

export function resolveInstitutionalHeader(input: InstitutionalHeaderInput): InstitutionalHeaderResult {
  const school = input.schoolName.trim();
  if (!school) return { ok: false, reason: "SCHOOL_REQUIRED" };
  const lines: string[] = [];
  if (input.authority !== "institutional") lines.push("República de Angola");
  if (input.authority === "ministerial") lines.push("Ministério da Educação");
  if (input.authority === "provincial" || input.authority === "municipal") {
    const province = provinceNames.get(normalize(input.province ?? ""));
    if (!province) return { ok: false, reason: "PROVINCE_UNKNOWN" };
    lines.push("Governo Provincial " + province, "Gabinete Provincial da Educação");
    if (input.authority === "municipal") {
      // Fail closed until the municipal catalogue and institutional wording are certified.
      return { ok: false, reason: "MUNICIPALITY_UNVERIFIED" };
    }
  }
  lines.push(school);
  return { ok: true, lines };
}

/** Rótulo provincial com preposição certificada no vocabulário (ex.: "da Huíla"). */
export function provincialLabel(province: string | null | undefined): string | null {
  return provinceNames.get(normalize(province ?? "")) ?? null;
}
