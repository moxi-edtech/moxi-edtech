// Lei 8/25, anexo. Partial catalogue: absence is not proof of invalid geography.
// Institutional wording remains subject to verification against municipal statutes.
export const MUNICIPAL_CATALOG_COMPLETE = false;
const entries = [
 ["Luanda","Ingombota","AOLDA0501","da Ingombota"],
 ["Luanda","Cacuaco","AOLDA0502","de Cacuaco"],
 ["Luanda","Cazenga","AOLDA0503","do Cazenga"],
 ["Luanda","Viana","AOLDA0504","de Viana"],
 ["Luanda","Belas","AOLDA0505","de Belas"],
 ["Luanda","Kilamba Kiaxi","AOLDA0506","do Kilamba Kiaxi"],
 ["Luanda","Talatona","AOLDA0507","de Talatona"],
 ["Luanda","Mussulo","AOLDA0508","do Mussulo"],
 ["Luanda","Sambizanga","AOLDA0509","do Sambizanga"],
 ["Luanda","Rangel","AOLDA0510","do Rangel"],
 ["Luanda","Maianga","AOLDA0511","da Maianga"],
] as const;
const key = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toLowerCase();
const index = new Map(entries.map(([province, municipality, code, wording]) => [
 key(province)+":"+key(municipality), {province, municipality, code, proposedDesignation:"Administração Municipal "+wording}
]));
export function findMunicipality(province: string, municipality: string) {
 return index.get(key(province)+":"+key(municipality)) ?? null;
}
