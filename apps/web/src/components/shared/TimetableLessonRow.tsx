import React, { type ReactNode } from "react";

export function TimetableLessonRow({ start, end, title, detail, interval = false, empty = false }: {
  start: string; end: string; title: string; detail?: ReactNode; interval?: boolean; empty?: boolean;
}) {
  return <div className={`flex min-w-0 items-start gap-3 px-3 py-3 text-sm ${interval || empty ? "bg-muted/30" : "bg-card"}`}>
    <div className="w-[6rem] shrink-0 text-xs tabular-nums text-muted-foreground">{start.slice(0,5) + "–" + end.slice(0,5)}</div>
    <div className="min-w-0 flex-1"><p className={`break-words ${interval || empty ? "text-muted-foreground" : "font-semibold text-foreground"}`}>{title}</p>{detail && <div className="mt-1 break-words text-xs text-muted-foreground">{detail}</div>}</div>
  </div>;
}
