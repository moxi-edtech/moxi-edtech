/**
 * Analisador estático de fetches sequenciais em rotas API.
 * Ver fetch-sequential-guard.spec.ts para regras, tectos e limites.
 */
import assert from "node:assert/strict";

export type FetchMetrics = {
  sequentialAwaits: number;
  loopAwaits: number;
  getUser: number;
};

/** Remove strings/comentários preservando linhas e posições aproximadas. */
function stripNoise(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1] ?? "";
    if (c === "/" && next === "/") {
      while (i < n && source[i] !== "\n") { out += " "; i++; }
    } else if (c === "/" && next === "*") {
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += "  ";
      i += 2;
    } else if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      out += " ";
      i++;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") { out += "  "; i += 2; continue; }
        // Template literal: ${...} contém código real; mantém-no.
        if (quote === "`" && source[i] === "$" && source[i + 1] === "{") {
          let depth = 0;
          while (i < n) {
            out += source[i];
            if (source[i] === "{") depth++;
            if (source[i] === "}") { depth--; i++; if (depth === 0) break; continue; }
            i++;
          }
          continue;
        }
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      out += " ";
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Intervalos [start,end) dentro de Promise.all(...) / Promise.allSettled(...). */
function parallelRanges(code: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const re = /Promise\.(?:all|allSettled)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    for (; i < code.length; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") { depth--; if (depth === 0) break; }
    }
    ranges.push([m.index, i]);
  }
  return ranges;
}

/** Intervalos de corpo de loop: for/while (...) { ... } e .map(async ...). */
function loopRanges(code: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const re = /\b(?:for|while)\s*\(|\.(?:map|forEach)\s*\(\s*async\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    // Avança até ao bloco { ... } ou ao fim da expressão do .map(async.
    let i = m.index + m[0].length;
    let paren = m[0].includes("(") ? 1 : 0;
    while (i < code.length && paren > 0) {
      if (code[i] === "(") paren++;
      else if (code[i] === ")") paren--;
      i++;
    }
    // Corpo: bloco entre chaves ou statement único até ';'
    while (i < code.length && /\s/.test(code[i])) i++;
    if (code[i] === "{") {
      let depth = 0;
      const start = i;
      for (; i < code.length; i++) {
        if (code[i] === "{") depth++;
        else if (code[i] === "}") { depth--; if (depth === 0) break; }
      }
      ranges.push([start, i]);
    } else if (m[0].startsWith(".")) {
      // .map(async (x) => { ... }) — corpo é o resto da chamada.
      ranges.push([m.index, i]);
    }
  }
  return ranges;
}

const inRanges = (ranges: Array<[number, number]>, pos: number) =>
  ranges.some(([a, b]) => pos > a && pos < b);

function analyzeSegment(source: string, code: string): FetchMetrics & { exceptions: number } {
  const parallel = parallelRanges(code);
  const loops = loopRanges(code);
  const lines = source.split("\n");
  let sequentialAwaits = 0;
  let loopAwaits = 0;
  let exceptions = 0;
  const re = /\bawait\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) {
    const pos = m.index;
    if (inRanges(parallel, pos)) continue;
    // `await Promise.all(...)` é 1 estágio paralelo, não sequencial.
    if (/^\s*Promise\.(?:all|allSettled)\s*\(/.test(code.slice(pos + 5, pos + 40))) continue;
    if (inRanges(loops, pos)) { loopAwaits++; continue; }
    const lineNo = code.slice(0, pos).split("\n").length - 1;
    const prev = lines[lineNo - 1] ?? "";
    const marker = prev.match(/fetch-guard:\s*sequential-ok\s*[—-]\s*(.+)$/);
    if (marker) {
      assert.ok(
        marker[1].trim().length >= 20,
        `fetch-guard: sequential-ok exige razão auditável (>=20 chars), linha ${lineNo}`,
      );
      exceptions++;
      continue;
    }
    sequentialAwaits++;
  }
  const getUser = (code.match(/auth\.getUser\s*\(/g) ?? []).length;
  return { sequentialAwaits, loopAwaits, getUser, exceptions };
}


/**
 * Métricas da rota = handler GET (leitura interactiva), porque é esse o
 * custo por abertura de ecrã. Escritas (POST/PUT/DELETE) ficam fora:
 * sequencial aí é muitas vezes ordem/CAS legítima. Sem GET, métricas zero.
 */
export function analyzeRoute(source: string): FetchMetrics & { exceptions: number } {
  const code = stripNoise(source);
  const handlerRe = /export\s+(?:async\s+)?function\s+GET\b/g;
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = handlerRe.exec(code))) starts.push(m.index);
  if (starts.length === 0) return { sequentialAwaits: 0, loopAwaits: 0, getUser: 0, exceptions: 0 };
  const lines = source.split("\n");
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (pos: number) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  let worst: FetchMetrics & { exceptions: number } = { sequentialAwaits: 0, loopAwaits: 0, getUser: 0, exceptions: 0 };
  for (let s = 0; s < starts.length; s++) {
    const from = starts[s];
    let to = s + 1 < starts.length ? starts[s + 1] : code.length;
    const nextHandler = /export\s+(?:async\s+)?function\s+(?:POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
    nextHandler.lastIndex = from + 10;
    const nh = nextHandler.exec(code);
    if (nh && nh.index < to) to = nh.index;
    // Excepções sequential-ok vivem em comentários: preserva as linhas do segmento.
    const segSource = lines.slice(lineOf(from), lineOf(to)).join("\n");
    const seg = analyzeSegment(segSource, code.slice(from, to));
    worst = {
      sequentialAwaits: Math.max(worst.sequentialAwaits, seg.sequentialAwaits),
      loopAwaits: Math.max(worst.loopAwaits, seg.loopAwaits),
      getUser: Math.max(worst.getUser, seg.getUser),
      exceptions: worst.exceptions + seg.exceptions,
    };
  }
  return worst;
}
