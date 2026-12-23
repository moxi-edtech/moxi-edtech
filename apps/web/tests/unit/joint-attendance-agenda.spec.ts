import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkJointAttendance, jointAttendanceAvailability } from '../../src/lib/professor/link-joint-attendance'
const members = ['a','b','c'].map(turma_id => ({turma_id, slot_id: 'slot-'+turma_id, disciplina_id: 'math'}))
const joint = {kind:'joint' as const, members}
const proofs = members.map(m => ({group_id:'group', occurrence_no:2, turma_id:m.turma_id, slot_id:m.slot_id, subject_id:m.disciplina_id,available_from:'2026-12-21T08:00:00Z'}))

test('all three original slots prove exactly one physical occurrence', () => {
  assert.deepEqual(linkJointAttendance([joint],[...proofs].reverse())[0].attendance,{groupId:'group',occurrenceNo:2,availableFrom:'2026-12-21T08:00:00Z'})
})
test('legacy, incomplete, wrong subject or wrong slot cannot infer a group', () => {
  for (const rows of [[], proofs.slice(0,2), [...proofs.slice(0,2),{...proofs[2], subject_id:'history'}], [...proofs.slice(0,2),{...proofs[2], slot_id:'different'}]]) {
    assert.equal(linkJointAttendance([joint],rows)[0].attendance,undefined)
  }
})
test('duplicates, alternate occurrence proof, and extra member fail closed', () => {
  for (const rows of [[...proofs,proofs[0]],[...proofs,...proofs.map(p=>({...p,occurrence_no:3}))],[...proofs,{...proofs[0],turma_id:'d'}]]) {
    assert.equal(linkJointAttendance([joint],rows)[0].attendance,undefined)
  }
})
test('individual lessons never turn into grouped attendance', () => {
  assert.equal(linkJointAttendance([{kind:'individual',members:[members[0]]}],proofs)[0].attendance,undefined)
})

test('no historical grouped capture before registration and no early attendance',()=>{
 assert.equal(jointAttendanceAvailability('2026-12-21T08:00:00Z','2026-12-21','08:00',new Date('2026-12-21T09:00:00Z')),'legacy')
 assert.equal(jointAttendanceAvailability('2026-12-21T08:00:00Z','2026-12-21','10:00',new Date('2026-12-21T08:30:00Z')),'future')
 assert.equal(jointAttendanceAvailability('2026-12-21T08:00:00Z','2026-12-21','10:00',new Date('2026-12-21T09:00:00Z')),'ready')
 assert.equal(linkJointAttendance([joint],[...proofs.slice(0,2),{...proofs[2],available_from:'2026-12-21T09:00:00Z'}])[0].attendance,undefined)
})
