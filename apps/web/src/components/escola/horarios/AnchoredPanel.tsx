"use client";
import * as React from "react";

/** Painel junto a uma célula, na camada de topo: não estica a linha nem é cortado pelo quadro.
 * Sem `slotKey` abre por baixo da célula onde está. Com `slotKey` é um aviso: ocupa essa célula, não
 * tapa as outras horas nem recebe cliques, e qualquer gesto seguinte o fecha. */
export function AnchoredPanel({ slotKey, onDismiss, children, ...props }: React.HTMLAttributes<HTMLDivElement> & {
  slotKey?: string; onDismiss?: () => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const dismiss = React.useRef(onDismiss);
  React.useEffect(() => { dismiss.current = onDismiss; });
  React.useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const anchor = slotKey
      ? panel.closest("[data-timetable-board]")?.querySelector(`[data-timetable-slot="${CSS.escape(slotKey)}"]`)
      : panel.closest("[data-timetable-slot]");
    if (!anchor) return;
    panel.setAttribute("popover", "manual");
    panel.showPopover?.();
    const place = () => {
      const box = anchor.getBoundingClientRect();
      if (slotKey) {
        Object.assign(panel.style, { left: box.left + 4 + "px", width: box.width - 8 + "px", right: "auto", bottom: "auto" });
        panel.style.top = Math.max(8, box.top + (box.height - panel.offsetHeight) / 2) + "px";
        return;
      }
      const width = Math.min(288, window.innerWidth - 16);
      const below = window.innerHeight - box.bottom - 12, above = box.top - 12, up = below < 220 && above > below;
      Object.assign(panel.style, { width: width + "px", left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + "px", right: "auto",
        maxHeight: Math.max(96, up ? above : below) + "px", top: up ? "auto" : box.bottom + 4 + "px", bottom: up ? window.innerHeight - box.top + 4 + "px" : "auto" });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [slotKey]);
  React.useEffect(() => {
    if (!slotKey) return;
    const close = () => dismiss.current?.();
    const key = (event: KeyboardEvent) => {
      // Esc fecha só o aviso: a disciplina continua na mão e o diálogo aberto.
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
      close();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", key, true); };
  }, [slotKey]);
  return <div {...props} ref={ref} onClick={(event) => event.stopPropagation()}
    className={"fixed m-0 overflow-y-auto rounded-xl border border-border bg-card text-sm text-foreground shadow-lg " + (slotKey ? "pointer-events-none " : "") + (props.className ?? "")}>{children}</div>;
}
