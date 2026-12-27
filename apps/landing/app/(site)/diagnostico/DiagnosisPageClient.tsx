'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { campaignFromQuery, clearCommercialSubmission, commercialSubmissionId } from '../../lib/commercial-attribution'
import { confirmationPath } from '../../lib/lead-confirmation'
import { QUESTIONS, priority, type Answers } from './questions'
import s from './Diagnosis.module.css'

const RESULT = QUESTIONS.length

export function DiagnosisPageClient() {
  const searchParams = useSearchParams()
  const [step, setStep] = useState(0)
  const [answers, setAnswers] = useState<Answers>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const pending = useRef(false)
  const requestId = useRef<string | null>(null)
  // Guarda o contacto já escrito: o formulário sai do ecrã quando se muda uma resposta.
  const contact = useRef<Record<string, string>>({})
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)

  useEffect(() => {
    if (!moved.current) return
    heading.current?.focus({ preventScroll: true })
    // Entre perguntas a página só se move se o título tiver saído do ecrã.
    const top = heading.current?.getBoundingClientRect().top ?? 0
    if (step === RESULT || top < 140 || top > window.innerHeight * 0.6) heading.current?.scrollIntoView({ block: 'start' })
  }, [step])

  const goTo = (next: number) => { moved.current = true; setStep(next) }
  const complete = QUESTIONS.every((q) => answers[q.id] !== undefined)

  function choose(value: number) {
    const next = { ...answers, [QUESTIONS[step].id]: value }
    setAnswers(next)
    // Quem voltou atrás para corrigir uma resposta regressa logo ao resultado.
    goTo(QUESTIONS.every((q) => next[q.id] !== undefined) ? RESULT : step + 1)
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    const data: Record<string, string> = {}
    new FormData(e.currentTarget).forEach((value, key) => { if (typeof value === 'string') data[key] = value })
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...data,
          alunos: Number(data.alunos),
          intent: 'diagnostico',
          submissionId: requestId.current ?? (requestId.current = commercialSubmissionId('diagnostico')),
          answers,
          afiliado: searchParams.get('afiliado') ?? searchParams.get('ref'),
          utm: campaignFromQuery(searchParams),
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error('unconfirmed')
      clearCommercialSubmission('diagnostico')
      requestId.current = null
      if (result.confirmationUrl === confirmationPath('diagnostico')) {
        window.location.assign(confirmationPath('diagnostico'))
        return
      }
      setDone(true)
    } catch {
      setError('Não foi possível confirmar o pedido. Verifique a ligação e tente novamente.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (step === RESULT && complete) {
    const first = priority(answers)
    const action = first?.options[answers[first.id]! - 1].action
    return (
      <div className={s.shell}>
        <header className={s.resultHead}>
          <h1 ref={heading} tabIndex={-1}>{first ? <>Comece <span>{first.start}.</span></> : <>A sua escola <span>está bem organizada.</span></>}</h1>
          <p>{first
            ? <><strong>Esta semana:</strong> {action}</>
            : 'Nas cinco áreas, o trabalho já está no lugar certo. Vale a pena manter o registo em dia.'}</p>
        </header>

        <div className={s.resultGrid}>
          <section className={s.sheet} aria-labelledby="leitura">
            <h2 id="leitura">O que nos disse</h2>
            <dl>
              {QUESTIONS.map((q, i) => {
                const option = q.options[answers[q.id]! - 1]
                return (
                  <div key={q.id} className={q === first ? s.first : undefined}>
                    <dt>{q.topic}</dt>
                    <dd>
                      <b>{option.label}</b>
                      <span>{option.reading}</span>
                      <button type="button" onClick={() => goTo(i)} aria-label={`Mudar a resposta sobre ${q.topic.toLowerCase()}`}>Mudar</button>
                    </dd>
                  </div>
                )
              })}
            </dl>
            <p className={s.note}>Esta leitura vem só das suas cinco respostas. Não substitui uma visita à escola.</p>
          </section>

          {done ? (
            <section className={s.form} role="status">
              <h2>Pedido recebido.</h2>
              <p>A nossa equipa entrará em contacto para conversar sobre estas respostas.</p>
              <a className="btn-p" href="https://wa.me/244933349106?text=Ol%C3%A1%21%20J%C3%A1%20enviei%20o%20diagn%C3%B3stico%20de%20gest%C3%A3o%20escolar.">Continuar no WhatsApp</a>
            </section>
          ) : (
            <form className={s.form} onSubmit={submit} onChange={(e) => { const field = e.target as unknown as HTMLInputElement; contact.current[field.name] = field.value }}>
              <h2>Quer ver isto com a nossa equipa?</h2>
              <p>Recebemos as suas respostas e ligamos já a saber por onde começar.</p>
              <label>Nome<input name="nome" defaultValue={contact.current.nome} autoComplete="name" required minLength={2} maxLength={120} /></label>
              <label>Escola ou colégio<input name="escola" defaultValue={contact.current.escola} autoComplete="organization" required minLength={2} maxLength={160} /></label>
              <label>Alunos
                <select name="alunos" required defaultValue={contact.current.alunos ?? ''}>
                  <option value="" disabled>Seleccione</option>
                  <option value="100">Até 100</option>
                  <option value="300">101 a 500</option>
                  <option value="800">501 a 1000</option>
                  <option value="1500">Mais de 1000</option>
                </select>
              </label>
              <label>WhatsApp<input name="whatsapp" defaultValue={contact.current.whatsapp} type="tel" autoComplete="tel" placeholder="9XXXXXXXX" required maxLength={25} /></label>
              <label>E-mail<input name="email" defaultValue={contact.current.email} type="email" autoComplete="email" required maxLength={254} /></label>
              <input className={s.trap} tabIndex={-1} autoComplete="off" name="website" aria-hidden="true" />
              {error && <p role="alert" className={s.error}>{error}</p>}
              <button className="btn-p" disabled={busy}>{busy ? 'A guardar...' : 'Pedir contacto'}</button>
              <small>O pedido não tem compromisso.</small>
            </form>
          )}
        </div>
      </div>
    )
  }

  const question = QUESTIONS[step]
  return (
    <div className={s.shell}>
      <div className={s.quiz}>
        <div className={step > 0 ? s.asideStarted : s.aside}>
          <h1>Onde é que a sua escola <span>perde mais tempo?</span></h1>
          <p>Responda a cinco perguntas. No fim, vê por onde começar, sem deixar o contacto.</p>
          <ol className={s.index}>
            {QUESTIONS.map((q, i) => {
              const value = answers[q.id]
              return (
                <li key={q.id} aria-current={i === step ? 'step' : undefined}>
                  <span>{q.topic}</span>
                  <b>{value ? q.options[value - 1].label : ''}</b>
                </li>
              )
            })}
          </ol>
        </div>

        <section className={s.question} aria-labelledby="pergunta">
          <p className={s.count}>{step + 1} de {QUESTIONS.length}</p>
          <h2 id="pergunta" ref={heading} tabIndex={-1}>{question.title}</h2>
          <div className={s.options}>
            {question.options.map((option, i) => (
              <button key={question.id + i} type="button" aria-pressed={answers[question.id] === i + 1} onClick={() => choose(i + 1)}>{option.label}</button>
            ))}
          </div>
          {step > 0 && <button type="button" className={s.back} onClick={() => goTo(step - 1)}>Pergunta anterior</button>}
        </section>
      </div>
    </div>
  )
}
