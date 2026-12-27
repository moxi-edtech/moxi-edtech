import test from 'node:test'
import assert from 'node:assert/strict'
import { QUESTIONS, priority } from '../app/(site)/diagnostico/questions'

const all=(value:number)=>Object.fromEntries(QUESTIONS.map(q=>[q.id,value]))

test('as perguntas usam as chaves que a API de pedidos exige',()=>{
  assert.deepEqual(QUESTIONS.map(q=>q.id),['matriculas','financeiro','pautas','comunicacao','controlo'])
})
test('só a última opção dispensa uma acção',()=>{
  for(const q of QUESTIONS) assert.deepEqual(q.options.map(o=>Boolean(o.action)),[true,true,true,false])
})
test('a prioridade é a resposta mais baixa e o primeiro empate',()=>{
  assert.equal(priority({...all(3),pautas:1})?.id,'pautas')
  assert.equal(priority(all(2))?.id,'matriculas')
  assert.equal(priority(all(4)),null)
})
