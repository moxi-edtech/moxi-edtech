"use client";

import { useRef, useState } from "react";

export default function PautaDigestCheck({checksum}: {checksum: string}) {
  const [message, setMessage] = useState("");
  const revision = useRef(0);
  return (
    <div className="mt-5 rounded-lg border border-border p-4">
      <p className="text-sm font-medium">Conferir PDF</p>
      <p className="mt-1 text-xs text-muted-foreground">Compare o seu PDF com o original.</p>
      <label className="mt-3 inline-flex min-h-10 max-w-full items-center justify-center rounded-lg border border-klasse-green-200 px-3 py-2 text-sm font-medium text-klasse-green-700 cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-klasse-gold-500 dark:border-klasse-green-500 dark:text-klasse-green-300">
        Escolher PDF
        <input type="file" accept="application/pdf,.pdf" aria-label="Escolher PDF" className="sr-only"
        onChange={async event => {
          const current = ++revision.current;
          const file = event.target.files?.[0];
          setMessage("");
          if (!file) return;
          if (file.size > 32 * 1024 * 1024) { setMessage("O ficheiro excede 32 MB."); return; }
          try {
            const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
            if (revision.current !== current) return;
            const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
            setMessage(hex === checksum ? "O PDF corresponde ao original." : "O PDF não corresponde ao original.");
          } catch { if (revision.current === current) setMessage("Não foi possível conferir o PDF."); }
        }}/>
      </label>
      <p className="mt-2 text-sm font-medium text-foreground" aria-live="polite">{message}</p>
    </div>
  );
}
