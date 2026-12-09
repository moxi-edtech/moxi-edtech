import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contrastRatio } from "../../scripts/visual/color-contrast.mjs";

test("RGB black/white contrast is 21:1", () => {
  assert.ok(Math.abs(contrastRatio("rgb(0, 0, 0)", "rgb(255, 255, 255)") - 21) < 0.001);
});
test("OKLCH CSS tokens have WCAG AA contrast in light and dark", () => {
  assert.ok(contrastRatio("oklch(0.145 0 0)", "oklch(1 0 0)") > 4.5);
  assert.ok(contrastRatio("oklch(0.985 0 0)", "oklch(0.205 0 0)") > 4.5);
});
test("identical colors fail the contrast threshold", () => {
  assert.equal(contrastRatio("oklch(1 0 0)", "oklch(1 0 0)"), 1);
});
test("transparent or unsupported CSS values fail explicitly", () => {
  assert.throws(() => contrastRatio("rgba(0,0,0,0)", "rgb(255,255,255)"));
  assert.throws(() => contrastRatio("transparent", "rgb(255,255,255)"));
  assert.throws(() => contrastRatio("oklch(1 0 0 / 0.2)", "rgb(255,255,255)"));
});

test("theme controls switch semantic foreground and background without intermediate contrast loss", () => {
  for (const file of ["ThemeToggle.tsx", "ThemePreferences.tsx"]) {
    const source = readFileSync(new URL("../../src/components/" + file, import.meta.url), "utf8");
    assert.match(source, /text-foreground hover:bg-muted/);
    assert.doesNotMatch(source, /\btransition-(?:colors|all)\b/);
  }
});

test("receivings CTA pairs official gold surface and gold foreground for both themes", () => {
  const source = readFileSync(new URL("../../src/components/layout/klasse/PortalActionBanner.tsx", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /<PortalActionRow icon=\{BellRing\}[\s\S]*?label="Ver recebimentos"/);
  const link = source.match(/<button ref=\{triggerRef\}[\s\S]*?<\/button>/)?.[0];
  assert.ok(link, "receivings CTA missing");
  assert.match(link, /\bbg-klasse-gold\b/);
  assert.match(link, /\btext-klasse-gold-900\b/);
  assert.doesNotMatch(link, /\bdark:(?:bg|text)-/);
  // The brand pair is invariant under theme changes. Read the actual shared
  // Tailwind palette rather than duplicating a hardcoded color in this test.
  const tokens = readFileSync(new URL("../../../../packages/design-tokens/tailwind.cjs", import.meta.url), "utf8");
  const gold = tokens.match(/gold: \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(gold);
  const bg = gold.match(/DEFAULT: "(#[0-9A-Fa-f]{6})"/)?.[1];
  const fg = gold.match(/900: "(#[0-9A-Fa-f]{6})"/)?.[1];
  assert.ok(bg && fg);
  const rgb = hex => "rgb(" + [1,3,5].map(i => parseInt(hex.slice(i,i+2),16)).join(",") + ")";
  const ratio = contrastRatio(rgb(fg),rgb(bg));
  assert.ok(ratio >= 4.5, "Gold CTA must meet AA: " + ratio.toFixed(2));
  console.log("Receivings CTA contrast (Claro/Escuro): " + ratio.toFixed(2) + ":1");
});
