import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('globals.css começa pelo @import do Tailwind, senão o Vite ignora-o', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim()
  assert.ok(css.startsWith('@import "tailwindcss";'))
})
