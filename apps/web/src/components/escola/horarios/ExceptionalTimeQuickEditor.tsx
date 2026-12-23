"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

type Shift = "matinal" | "tarde" | "noite";
const days = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function ExceptionalTimeQuickEditor(props: {
  schoolId: string; yearId: string; turmaId: string; defaultTurn: Shift;
  subjects: readonly { id: string; nome: string }[];
  peers: readonly { id: string; nome: string }[];
  disabled: boolean; onBusyChange: (busy: boolean) => void; onCreated: (item: { slot_id: string; disciplina_excepcional_id: string }) => void;
}) {
  const [subject, setSubject] = useState("");
  const [peer, setPeer] = useState("");
  const [day, setDay] = useState(5);
  const [shift, setShift] = useState<Shift>(props.defaultTurn);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const lock = useRef(false);
  const save = async () => {
    if (props.disabled || lock.current || !subject || !start || end <= start) return;
    lock.current = true; setBusy(true); props.onBusyChange(true); setFeedback(null);
    try {
      const response = await fetch(`/api/escolas/${encodeURIComponent(props.schoolId)}/horarios/tempos-especiais`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          yearId: props.yearId, turmaId: props.turmaId, peerId: peer || undefined,
          subjectId: subject, day, start, end, shift,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error ?? "Não foi possível confirmar o tempo.");
      setFeedback({ ok: true, message: "Tempo criado. Nenhuma aula foi publicada." });
      props.onCreated({ slot_id: data.item?.slot_id, disciplina_excepcional_id: subject });
    } catch (error) {
      setFeedback({ ok: false, message: error instanceof Error ? error.message : "Não foi possível confirmar o tempo." });
    } finally {
      lock.current = false; setBusy(false); props.onBusyChange(false);
    }
  };
  const field = "min-h-10 w-full rounded-md border border-border bg-background px-2";
  return <details className="mb-3 rounded-lg border border-border px-3 py-2 text-sm">
    <summary className="cursor-pointer font-medium">Adicionar tempo fora da grelha</summary>
    <p className="mt-2 text-muted-foreground">Só aparece nas turmas que seleccionar. A grelha da escola não muda.</p>
    <fieldset disabled={props.disabled || busy} className="mt-2 grid gap-2 sm:grid-cols-3">
      <label>Disciplina<select className={field} value={subject} onChange={e => setSubject(e.target.value)}>
        <option value="">Seleccione</option>{props.subjects.map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
      </select></label>
      <label>Partilhar também com<select className={field} value={peer} onChange={e => setPeer(e.target.value)}>
        <option value="">Só esta turma</option>{props.peers.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
      </select></label>
      <label>Dia<select className={field} value={day} onChange={e => setDay(Number(e.target.value))}>
        {days.map((label,i) => <option key={label} value={i+1}>{label}</option>)}
      </select></label>
      <label>Turno<select className={field} value={shift} onChange={e => setShift(e.target.value as Shift)}>
        <option value="matinal">Manhã</option><option value="tarde">Tarde</option><option value="noite">Noite</option>
      </select></label>
      <label>Início<input className={field} type="time" value={start} onChange={e => setStart(e.target.value)}/></label>
      <label>Fim<input className={field} type="time" value={end} onChange={e => setEnd(e.target.value)}/></label>
    </fieldset>
    <Button className="mt-3" type="button" size="sm" variant="outline"
      disabled={props.disabled || busy || !subject || !start || end <= start} onClick={() => void save()}>
      {busy ? "A criar…" : "Criar tempo"}
    </Button>
    {feedback && <p className="mt-2" role={feedback.ok ? "status" : "alert"}>{feedback.message}</p>}
  </details>;
}

