// UI/admission declaration only: never an AGT identity verification or a payment.
export type AcquirerKind = "person" | "organization";
export type AcquirerRole = "self" | "responsible_person" | "sponsor";
export type AcquirerDeclaration = {
  kind: AcquirerKind;
  role: AcquirerRole;
  name: string;
  nif: string;
};
export type AcquirerSelection =
  | { source: "existing"; acquirerId: string; role: AcquirerRole; saveDefault: boolean }
  | { source: "manual"; declaration: AcquirerDeclaration; saveDefault: boolean };

export function normalizeAcquirerDeclaration(input: AcquirerDeclaration): AcquirerDeclaration | null {
  const { kind, role } = input;
  if (kind !== "person" && kind !== "organization") return null;
  if (role !== "self" && role !== "responsible_person" && role !== "sponsor") return null;
  if (kind === "organization" && role !== "sponsor") return null;
  if (typeof input.name !== "string" || typeof input.nif !== "string") return null;
  const name = input.name.trim().replace(/\s+/g, " ");
  const nif = input.nif.trim().toUpperCase();
  if (!name || name.length > 200 || /^consumidor final$/i.test(name) ||
      !/^[A-Z0-9]{1,32}$/.test(nif) || !/\d/.test(nif) || /^(?:0+|9+)$/.test(nif)) return null;
  return { kind, role, name, nif };
}

export type SavedAcquirer = {
  id: string;
  kind: AcquirerKind;
  name: string;
  nif: string;
};
