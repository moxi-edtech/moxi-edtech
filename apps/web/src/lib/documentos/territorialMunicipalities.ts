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
 ["Luanda","Samba","AOLDA0512","da Samba"],
 ["Luanda","Camama","AOLDA0513","do Camama"],
 ["Luanda","Mulenvos","AOLDA0514","dos Mulenvos"],
 ["Luanda","Kilamba","AOLDA0515","do Kilamba"],
 ["Luanda","Hoji ya Henda","AOLDA0516","do Hoji ya Henda"],
 ["Icolo e Bengo","Catete","AOIBE0601","de Catete"],
 ["Icolo e Bengo","Quiçama","AOIBE0602","da Quiçama"],
 ["Icolo e Bengo","Calumbo","AOIBE0603","do Calumbo"],
 ["Icolo e Bengo","Cabiri","AOIBE0604","do Cabiri"],
 ["Icolo e Bengo","Cabo Ledo","AOIBE0605","do Cabo Ledo"],
 ["Icolo e Bengo","Bom Jesus","AOIBE0606","do Bom Jesus"],
 ["Icolo e Bengo","Sequele","AOIBE0607","do Sequele"],
] as const;
const key = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toLowerCase();
const index = new Map(entries.map(([province, municipality, code, wording]) => [
 key(province)+":"+key(municipality), {province, municipality, code, proposedDesignation:"Administração Municipal "+wording}
]));
export function findMunicipality(province: string, municipality: string) {
 return index.get(key(province)+":"+key(municipality)) ?? null;
}
