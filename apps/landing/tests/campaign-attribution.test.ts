import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canonicalUrl } from '../app/lib/canonical-host'
import { campaignHref } from '../app/lib/commercial-attribution'
import { campaignMetadata } from '../app/lib/lead-confirmation'
import { leadProfile } from '../app/lib/lead-profile'

test('www keeps path and every ad parameter; the canonical host is left alone', () => {
  assert.equal(canonicalUrl('https://www.klasse.ao/financeiro-escolar?gclid=a%2Bb&gad_campaignid=1', 'www.klasse.ao'), 'https://klasse.ao/financeiro-escolar?gclid=a%2Bb&gad_campaignid=1')
  assert.equal(canonicalUrl('https://klasse.ao/?gclid=a', 'klasse.ao'), null)
  // Caminho com // não pode virar redireccionamento para outro domínio.
  assert.equal(new URL(canonicalUrl('https://www.klasse.ao//evil.example/x', 'www.klasse.ao')!).host, 'klasse.ao')
})
test('campaign follows internal links only, and never overrides or adds personal data', () => {
  const from = 'https://klasse.ao/?gclid=x&gad_campaignid=7&email=a@b.c&ref=CODE'
  assert.equal(campaignHref('/financeiro-escolar', from), '/financeiro-escolar?gclid=x&gad_campaignid=7&afiliado=CODE')
  assert.equal(campaignHref('/demonstracao?gclid=y#form', from), '/demonstracao?gclid=y&gad_campaignid=7&afiliado=CODE#form')
  for (const href of ['#precos', '/#precos', 'https://wa.me/1', 'https://app.klasse.ao/login', 'mailto:a@b.c', '/guia.pdf']) assert.equal(campaignHref(href, from), null, href)
  assert.equal(campaignHref('/demonstracao', 'https://klasse.ao/'), null)
})
test('campaign ID from Google is stored', () => assert.deepEqual(campaignMetadata({ gad_campaignid: '7', gad_source: '5' }), { gad_campaignid: '7', gad_source: '5' }))
test('profile keeps known answers only and never rejects the lead', () => {
  assert.deepEqual(leadProfile({ segmento: 'publica', cargo: 'Direcção', provincia: 'Moxico Leste', alunos: '1501' }), { segmento: 'publica', cargo: 'Direcção', provincia: 'Moxico Leste', alunos_faixa: 'Mais de 1500' })
  assert.deepEqual(leadProfile({ segmento: 'x', cargo: '', provincia: 3, alunos: 120 }), {})
})
