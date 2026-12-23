"use client";
import { useId } from "react";

/** Escolher uma sala da escola ou escrever uma nova, no mesmo campo. */
export function JointRoomField({ value, rooms, disabled, onChange }: {
  value: string; rooms: readonly { id: string; nome: string }[]; disabled?: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  return <label className="grid min-w-0 gap-1 font-medium">Sala
    <input className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 py-2 font-normal focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
      list={id} value={value} disabled={disabled} maxLength={120} autoComplete="off" placeholder="Escolha ou escreva a sala"
      onFocus={(event) => event.currentTarget.select()} onChange={(event) => onChange(event.target.value)} />
    <datalist id={id}>{rooms.map((room) => <option key={room.id} value={room.nome} />)}</datalist>
  </label>;
}
