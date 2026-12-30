"use client";
import * as React from "react";
import { suggestSubjects } from "@/lib/horarios/quick-entry";
import type { TeacherBusy } from "@/lib/horarios/teacher-occupancy";
import { timetableProgress, type SchedulerAula } from "./SchedulerBoard";

/** Célula em escrita: digitar, Enter desce, Tab avança, Esc cancela. */
export function SubjectEntry({ label, seed, subjects, busy, canJoin, onChoose, onLeave, onClose }: {
  label: string; seed: string; subjects: SchedulerAula[]; busy?: Record<string, TeacherBusy>; canJoin?: boolean;
  onChoose: (id: string, move: "down" | "right") => void;
  onLeave: (move: "down" | "right" | "stay") => void; onClose: () => void;
}) {
  const [text, setText] = React.useState(seed);
  const [picked, setPicked] = React.useState<number | null>(null);
  const input = React.useRef<HTMLInputElement>(null), list = React.useRef<HTMLUListElement>(null);
  const listId = React.useId();
  const taken = (id: string) => Boolean(busy?.[id] && !(canJoin && busy[id].join));
  const matches = suggestSubjects(text, subjects);
  // Sem texto, primeiro quem pode dar aula neste tempo.
  const found = text.trim() ? matches : [...matches.filter((item) => !taken(item.id)), ...matches.filter((item) => taken(item.id))];
  // Sem texto nada fica escolhido: Enter só avança.
  const active = picked !== null ? Math.min(picked, found.length - 1) : text.trim() ? 0 : -1;

  React.useLayoutEffect(() => {
    const field = input.current, menu = list.current;
    if (!field || !menu) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    // Camada de topo do browser: o quadro e o diálogo recortam o que sai da célula.
    menu.setAttribute("popover", "manual");
    menu.showPopover?.();
    const place = () => {
      const box = field.getBoundingClientRect(), below = window.innerHeight - box.bottom - 12, above = box.top - 12, up = below < 200 && above > below;
      Object.assign(menu.style, { left: Math.max(8, Math.min(box.left, window.innerWidth - Math.max(box.width, 240) - 8)) + "px", width: Math.max(box.width, 240) + "px",
        maxHeight: Math.min(320, up ? above : below) + "px", top: up ? "auto" : box.bottom + 4 + "px", bottom: up ? window.innerHeight - box.top + 4 + "px" : "auto" });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, []);
  React.useEffect(() => { if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" }); }, [active]);

  return <div data-subject-entry className="flex min-h-20 flex-1 items-center">
    <input ref={input} role="combobox" aria-label={label} aria-expanded aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} autoComplete="off" spellCheck={false}
      placeholder="Disciplina" value={text} onBlur={onClose}
      onChange={(event) => { setText(event.target.value); setPicked(null); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (found.length) setPicked((active + (event.key === "ArrowDown" ? 1 : active < 0 ? 0 : -1) + found.length) % found.length);
        } else if (event.key === "Enter" || event.key === "Tab" && !event.shiftKey) {
          event.preventDefault();
          const move = event.key === "Enter" ? "down" : "right";
          if (active >= 0 && found[active]) onChoose(found[active].id, move);
          else if (!text.trim()) onLeave(move);
        } else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onLeave("stay"); }
      }}
      className="min-h-11 w-full min-w-0 rounded-xl border border-klasse-gold bg-card px-3 text-sm text-foreground outline-none ring-4 ring-klasse-gold/20" />
    <ul ref={list} id={listId} role="listbox" aria-label="Disciplinas" className="fixed m-0 overflow-y-auto rounded-xl border border-border bg-card p-1.5 text-sm text-foreground shadow-lg">
      {found.map((subject, index) => {
        const progress = timetableProgress(subject);
        return <li key={subject.id} id={`${listId}-${index}`} role="option" aria-selected={index === active}
          onPointerDown={(event) => event.preventDefault()} onClick={() => onChoose(subject.id, "down")}
          className={"flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg px-3 hover:bg-muted " + (index === active ? "bg-muted font-medium" : "")}>
          <span className={"min-w-0 break-words " + (taken(subject.id) ? "text-muted-foreground" : "")}>{subject.disciplina}{busy?.[subject.id] && <span className={"block text-xs font-normal " + (taken(subject.id) ? "text-muted-foreground" : "text-klasse-green")}>{taken(subject.id) ? `Professor na ${busy[subject.id].short ?? busy[subject.id].label}` : `Juntar com ${busy[subject.id].label}`}</span>}</span>
          <span className="shrink-0 text-xs font-normal text-muted-foreground">{progress.expected === null ? progress.allocated : `${progress.allocated}/${progress.expected}`}</span>
        </li>;
      })}
      {!found.length && <li role="presentation" className="px-3 py-3 text-muted-foreground">Sem disciplina com esse nome</li>}
    </ul>
  </div>;
}
