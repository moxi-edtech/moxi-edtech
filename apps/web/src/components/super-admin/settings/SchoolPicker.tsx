"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Building2, Check, ChevronDown, Globe2, Search } from "lucide-react";

export type School = { id: string; nome: string | null };
type Page = { query: string; items: School[]; next: number | null };

/** One control to find and choose what is being configured: a school, or the whole platform.
 * The directory is only read when the list is opened; further pages follow the scroll. */
export function SchoolPicker({ value, label, platformLabel, platformNote, pending = false, disabled, autoOpen, onSelect }: {
  value: string; label: string; platformLabel: string; platformNote?: string; pending?: boolean; disabled?: boolean; autoOpen?: boolean;
  onSelect: (school: School | null) => void;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [offset, setOffset] = useState(0);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(0);

  useEffect(() => { if (autoOpen) setOpen(true); }, [autoOpen]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(text.trim()); setOffset(0); }, 200);
    return () => window.clearTimeout(timer);
  }, [text]);

  const current = page?.query === query ? page : null;
  const loaded = !!current && (offset === 0 || current.next !== offset);
  useEffect(() => {
    if (!open || loaded) return;
    const controller = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const params = new URLSearchParams({ mode: "settings-target", q: query, offset: String(offset) });
        const response = await fetch(`/api/super-admin/escolas/list?${params}`, { cache: "no-store", signal: controller.signal });
        const result = await response.json();
        if (!response.ok || !result.ok || !Array.isArray(result.items)) throw new Error();
        if (controller.signal.aborted) return;
        const next = typeof result.nextOffset === "number" && result.nextOffset > offset ? result.nextOffset : null;
        setPage(previous => {
          const before = offset > 0 && previous?.query === query ? previous.items : [];
          return { query, next, items: [...new Map<string, School>([...before, ...result.items].map(item => [item.id, item])).values()] };
        });
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [open, loaded, query, offset, retry]);

  // The platform entry leads the list only while nothing is being searched.
  const searching = text.trim() !== "";
  const settled = text.trim() === query;
  const schools = settled ? current?.items ?? [] : [];
  const options: (School | null)[] = searching ? schools : [null, ...schools];
  const more = () => { if (loaded && current?.next != null) setOffset(current.next); };
  const nearEnd = (element: HTMLElement) => element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  useEffect(() => {
    if (open && list.current && loaded && current?.next != null && list.current.scrollHeight <= list.current.clientHeight) setOffset(current.next);
  }, [open, loaded, current]);
  useEffect(() => { if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }); }, [open, active]);

  function close() { setOpen(false); setText(""); setActive(0); trigger.current?.focus({ preventScroll: true }); }
  function choose(option: School | null) { close(); onSelect(option); }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === "Tab") setOpen(false);
    else if (event.key === "ArrowDown") { event.preventDefault(); if (active >= options.length - 1) more(); setActive(Math.min(active + 1, options.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(active - 1, 0)); }
    else if (event.key === "Enter") { event.preventDefault(); const option = options[active]; if (option !== undefined) choose(option); }
  }

  const isCurrent = (option: School | null) => !pending && (option?.id ?? "") === value;
  const Icon = value || pending ? Building2 : Globe2;
  return <div ref={root} className="relative w-full sm:w-80">
    <button ref={trigger} type="button" id="settings-school" aria-label={`Escola: ${label}`} aria-haspopup="listbox" aria-expanded={open} title={label} data-value={value} disabled={disabled}
      onClick={() => open ? close() : setOpen(true)}
      className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-input bg-card px-3 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 disabled:opacity-60">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-klasse-green" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
    {open && <div className="absolute right-0 z-30 mt-1 w-full overflow-hidden rounded-xl border border-border bg-card shadow-lg">
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <input ref={input} type="text" role="combobox" aria-label="Pesquisar escola" aria-expanded aria-controls={listId} aria-autocomplete="list" aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
          autoComplete="off" maxLength={120} placeholder="Pesquisar escola" value={text} onChange={event => { setText(event.target.value); setActive(0); }} onKeyDown={onKeyDown}
          className="min-h-11 w-full border-0 bg-transparent p-0 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-0" />
      </div>
      <ul ref={list} id={listId} role="listbox" aria-label="Escolas" onScroll={event => { if (nearEnd(event.currentTarget)) more(); }} className="max-h-72 overflow-y-auto p-1">
        {options.map((option, index) => <li key={option?.id ?? "klasse"} id={`${listId}-${index}`} role="option" aria-selected={isCurrent(option)} data-active={index === active}
          onPointerMove={() => { if (index !== active) setActive(index); }} onClick={() => choose(option)}
          className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground ${index === active ? "bg-muted" : ""} ${option ? "" : "font-medium"}`}>
          <span className="min-w-0 flex-1">{option ? option.nome || option.id : platformLabel}{!option && platformNote && <span className="block text-xs font-normal text-muted-foreground">{platformNote}</span>}</span>
          {isCurrent(option) && <Check aria-hidden="true" className="size-4 shrink-0 text-klasse-green" />}
        </li>)}
      </ul>
      {failed ? <p role="alert" className="px-3 pb-3 text-sm text-destructive">Não foi possível carregar as escolas. <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button></p>
        : !loaded || !settled ? <p role="status" className="px-3 pb-3 text-sm text-muted-foreground">A carregar…</p>
        : searching && !schools.length ? <p role="status" className="px-3 pb-3 text-sm text-muted-foreground">Nenhuma escola encontrada.</p> : null}
    </div>}
  </div>;
}
