import * as XLSX from "xlsx";
import { detectIntakeHeader } from "../crm/student-intake";

export type ImportTable = {
  headers: string[];
  rows: { rowNumber: number; values: Record<string, string> }[];
};

/** Shared by the browser mapper and the server. The legacy mapper is name-based:
 * duplicate headers cannot be represented safely, so use the position-based CRM flow.
 */
export function readStudentImportTable(input: ArrayBuffer | string, filename = ""): ImportTable {
  const workbook = typeof input === "string"
    ? XLSX.read(input, { type: "string", raw: true, cellFormula: false })
    : XLSX.read(input, { type: "array", raw: true, cellFormula: false, cellDates: true, dateNF: "yyyy-mm-dd" });
  const name = workbook.SheetNames.find(n => n === "Importacao_Alunos" || n === "Lista_Professores") ?? workbook.SheetNames[0];
  const sheet = name ? workbook.Sheets[name] : undefined;
  if (!sheet?.["!ref"]) return { headers: [], rows: [] };
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  if (range.e.c >= 120 || range.e.r >= 50005) throw new Error("Divida a lista em folhas de até 50.000 linhas e 120 colunas.");
  const grid = XLSX.utils.sheet_to_json<string[]>(sheet, {
    header: 1, raw: false, dateNF: "yyyy-mm-dd", defval: "", blankrows: true,
    range: { s: { r: 0, c: 0 }, e: range.e },
  }).map(row => row.map(value => String(value ?? "").trim()));
  // Date-typed cells use a locale-independent date, unlike general display formats.
  if (typeof input !== "string") {
    for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell?.t === "d" && cell.v instanceof Date && Number.isFinite(cell.v.getTime())) {
        const d = cell.v;
        grid[r][c] = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
      }
    }
  }
  const first = grid[0]?.[0] ?? "";
  const template = first.includes("KLASSE") && /Modelo de Importação|Importação|Mapa de Atribuições/.test(first);
  const headerIndex = template ? 3 : detectIntakeHeader(grid);
  const headerRow = grid[headerIndex] ?? [];
  const active = headerRow.flatMap((value, column) => value ? [{ value, column }] : []);
  const seen = new Set<string>();
  for (const { value } of active) {
    const key = value.toLocaleLowerCase("pt").replace(/\s+/g, " ").trim();
    if (seen.has(key)) throw new Error("Existem títulos de coluna repetidos. Utilize a importação por posição no CRM ou renomeie as colunas antes de continuar.");
    seen.add(key);
  }
  const allowed = new Set(active.map(h => h.column));
  const rows = grid.slice(headerIndex + 1).flatMap((cells, index) => {
    if (!cells.some(Boolean)) return [];
    const rowNumber = headerIndex + index + 2;
    if (cells.some((value, column) => value && !allowed.has(column))) throw new Error(`Linha ${rowNumber}: existem dados numa coluna sem título.`);
    return [{ rowNumber, values: Object.fromEntries(active.map(h => [h.value, cells[h.column] ?? ""])) }];
  });
  return { headers: active.map(h => h.value), rows };
}

export async function readStudentImportFile(file: Blob, filename = ""): Promise<ImportTable> {
  const bytes = await file.arrayBuffer();
  const b = new Uint8Array(bytes);
  const xlsx = /\.(xlsx|xls)$/i.test(filename) || file.type.includes("spreadsheet") || (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04);
  return readStudentImportTable(xlsx ? bytes : new TextDecoder().decode(bytes), filename);
}
