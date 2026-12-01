"use client";

import { useRef, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ModalShell } from "@/components/ui/ModalShell";
import { ManualSmsComposer, type SmsRecipientItem } from "./ManualSmsComposer";

export function StudentSmsDialog({school, student}: {school: string; student: SmsRecipientItem}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [started, setStarted] = useState(false);
  const [notice, setNotice] = useState("");

  return <div className="flex flex-wrap items-center justify-end gap-2">
    <span role="status" className="text-sm text-muted-foreground">{notice}</span>
    <Button ref={trigger} variant="outline" aria-haspopup="dialog" onClick={() => {
      setNotice("");
      setStarted(true);
      setOpen(true);
    }}><Send /> Enviar SMS</Button>
    {started && <ManualSmsComposer school={school} initialStudent={student} dialog={{
      open,
      onQueued: () => {
        setNotice("SMS registado na fila.");
        setOpen(false);
      },
      render: form => <ModalShell open={open} title="Enviar SMS" onClose={() => setOpen(false)}
        onRestoreFocus={() => trigger.current?.focus({preventScroll:true})}>{form}</ModalShell>,
    }} />}
  </div>;
}
