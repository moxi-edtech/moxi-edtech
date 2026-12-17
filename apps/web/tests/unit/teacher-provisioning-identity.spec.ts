import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isNewTeacherIdentity, isDuplicateTeacherEmail } from '../../src/lib/professores/provisioning-identity.ts'

const context = { requestId: 'request-test', escolaId: 'school-test', email: 'teacher@example.invalid' }
const identity = { id: 'user-test', email: context.email, app_metadata: { teacher_provisioning_id: context.requestId, escola_id: context.escolaId } }

test('only the newly created identity for the exact request and school is accepted', () => {
  assert.equal(isNewTeacherIdentity(identity, context), true)
  assert.equal(isNewTeacherIdentity({...identity, email: 'TEACHER@example.invalid'}, context), true)
  assert.equal(isNewTeacherIdentity({...identity, email: 'other@example.invalid'}, context), false)
  assert.equal(isNewTeacherIdentity(identity, {...context, escolaId:'other'}), false)
  assert.equal(isNewTeacherIdentity(identity, {...context, requestId:'another'}), false)
  assert.equal(isNewTeacherIdentity({...identity, id:''}, context), false)
  assert.equal(isNewTeacherIdentity({...identity, last_sign_in_at:'2026-12-11'}, context), false)
  assert.equal(isNewTeacherIdentity({...identity, deleted_at:'2026-12-11'}, context), false)
  assert.equal(isNewTeacherIdentity({...identity, app_metadata:{}}, context), false)
})
test('user-editable metadata is not authority', () => {
  const impostor = {...identity, app_metadata:{}, user_metadata:identity.app_metadata}
  assert.equal(isNewTeacherIdentity(impostor, context), false)
})
test('duplicate email conflicts are distinguished from uncertain transport', () => {
  for (const code of ['email_exists','user_already_exists']) assert.equal(isDuplicateTeacherEmail({code}), true)
  assert.equal(isDuplicateTeacherEmail(new Error('User already registered')), true)
  for (const error of [null, new Error('fetch failed'), {code:'unexpected_failure'}, 'already exists']) assert.equal(isDuplicateTeacherEmail(error), false)
})
test('route preserves institutional authorization, direct Auth and canonical academic writer', () => {
  const route = readFileSync(new URL('../../src/app/api/escolas/[id]/professores/create/route.ts', import.meta.url),'utf8')
  assert.ok(!route.includes('callAuthAdminJob'))
  for (const part of ["import 'server-only'", "supabase.auth.getUser()", "rpc('klasse_auth_session_live')", ".eq('tenant_type', 'k12')", "hasPermission(papelReq, 'criar_usuario')", "admin.auth.admin.createUser(markTemporaryPassword", "isNewTeacherIdentity(created.user", "'create_or_update_professor_academico'", "provisioning_id: requestId", "PROF_CREATE_RECONCILIATION_REQUIRED", "result?.ok === true", "buildCredentialsEmail", "senha_temp: tempPassword", "'Cache-Control': 'private, no-store'"]) {
    assert.ok(route.includes(part), part)
  }
  assert.equal(route.split('if (!await canCreateTeacher())').length, 3)
  assert.ok(route.indexOf("if (!await canCreateTeacher())") < route.indexOf("admin.auth.admin.createUser"))
})
