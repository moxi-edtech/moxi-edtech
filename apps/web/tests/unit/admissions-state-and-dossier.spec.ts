import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  admissionStateCopy, buildAdmissionDossier, initialAdmissionState,
  isAdmissionDocumentCorrectionEvent, resolveAdmissionState,
} from '../../src/lib/admissoes/admission-state'
import { DEFAULT_DOCUMENTOS_ADMISSAO } from '../../src/lib/admissoes/reserva'
import { getAdmissionInboxNextStep } from '../../src/lib/admissoes/inbox-next-step'

const docs = DEFAULT_DOCUMENTOS_ADMISSAO
const certificate = 'escola/pedido/certificado_1796719379273.pdf'

test('new and legacy submissions are received, without invented correction', () => {
  assert.equal(initialAdmissionState(false, false), 'submetida')
  assert.equal(initialAdmissionState(true, false), 'pre_candidatura')
  assert.equal(initialAdmissionState(false, true), 'lista_espera')
  for (const dados of [{}, { pendencias: [] }, { pendencias: null }, { documentos: { certificado_habilitacoes: certificate } }]) {
    const state = resolveAdmissionState('pendente', dados)
    assert.equal(admissionStateCopy(state).label, 'Pedido recebido')
    assert.equal(getAdmissionInboxNextStep(state).action, 'review_documents')
  }
  assert.equal(isAdmissionDocumentCorrectionEvent({ from_status: null, to_status: 'pendente', metadata: { source: 'public_form' } }), false)
})

test('the same dossier recognises the certificate both for the family and the secretary', () => {
  for (const id of ['certificado_habilitacoes', 'notas']) {
    const dossier = buildAdmissionDossier(docs, { documentos: { [id]: certificate, reserva_expira_at: '2026-12-08' } }, 'submetida')
    assert.equal(dossier.length, 4)
    assert.equal(dossier.filter(doc => doc.path).length, 1)
    assert.deepEqual(dossier.find(doc => doc.path), {
      id: 'certificado_habilitacoes', label: 'Certificado ou declaração', status: 'review', path: certificate,
    })
  }
  const replacement = 'escola/pedido/certificado_1796719479273.pdf'
  const dossier = buildAdmissionDossier(docs, { documentos: { certificado_habilitacoes: certificate, notas: replacement } }, 'documentos_reenviados')
  assert.equal(dossier.find(doc => doc.path)?.path, replacement)
})

test('real corrections preserve the exact request key and reason, even for custom documents', () => {
  const dados = {
    documentos: { certificado_habilitacoes: certificate },
    pendencias: [{ id: 'notas', motivo: 'Falta a última página.' }, { id: 'declaração', label: 'Declaração adicional', motivo: 'Envie a declaração.' }],
  }
  const state = resolveAdmissionState('pendente', dados)
  assert.equal(state, 'pendente')
  assert.equal(isAdmissionDocumentCorrectionEvent({ from_status: 'submetida', to_status: 'pendente', metadata: { pendencias: dados.pendencias } }), true)
  const dossier = buildAdmissionDossier(docs, dados, state)
  assert.deepEqual(dossier.filter(doc => doc.status === 'rejected').map(doc => [doc.id, doc.path, doc.motivo]),
    [['notas', certificate, 'Falta a última página.'], ['declaração', undefined, 'Envie a declaração.']])
  assert.equal(getAdmissionInboxNextStep(state, 'documentos').action, 'review_history')
  assert.equal(buildAdmissionDossier(docs, dados, 'documentos_reenviados').filter(doc => doc.status === 'rejected').length, 0)
})

test('approval, payment review, confirmed enrolment and terminal states stay distinct', () => {
  const states = ['lista_espera', 'aprovada', 'aguardando_pagamento', 'aguardando_compensacao', 'matriculado', 'rejeitada', 'arquivada']
  assert.equal(new Set(states.map(status => admissionStateCopy(status).label)).size, states.length)
  assert.match(admissionStateCopy('aprovada').family, /ainda não foi concluída/)
  assert.match(admissionStateCopy('aguardando_compensacao').family, /Não precisa de pagar novamente/)
  assert.equal(resolveAdmissionState('convertida'), 'matriculado')
})

test('the real public and school entry points consume the same read model', () => {
  const root = 'src/app/api/'
  const paths = ['public/admissoes/[escolaSlug]/consultar', 'secretaria/admissoes/lead', 'secretaria/admissoes/radar']
  for (const path of paths) assert.match(readFileSync(root + path + '/route.ts', 'utf8'), /status: resolveAdmissionState/)
  const selector = readFileSync(root + paths[0] + '/route.ts', 'utf8')
  assert.match(selector, /buildAdmissionDossier\(getDocumentosAdmissaoCatalogoFromConfig/)
  assert.match(readFileSync('src/components/secretaria/AdmissoesInboxClient.tsx', 'utf8'), /buildAdmissionDossier/)
})
