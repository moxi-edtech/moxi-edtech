"use client";

import { useRef, useState } from "react";

export default function PautaDigestCheck({checksum}: {checksum: string}) {
  const [message, setMessage] = useState("");
  const revision = useRef(0);
  return (
    <div className="mt-5 rounded-lg border border-border p-4">
      <p className="text-sm font-medium">Verificar integridade do ficheiro PDF</p>
      <p className="mt-1 text-xs text-muted-foreground">Seleccione o PDF descarregado. A comparação é feita neste dispositivo, sem enviar o documento.</p>
      <input type="file" accept="application/pdf,.pdf" aria-label="PDF para comparar" className="mt-3 w-full min-w-0 max-w-full text-sm"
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
            setMessage(hex === checksum ? "O ficheiro corresponde ao original registado." : "O ficheiro não corresponde ao original registado.");
          } catch { if (revision.current === current) setMessage("Não foi possível comparar neste dispositivo."); }
        }}/>
      <p className="mt-2 text-sm font-medium text-foreground" aria-live="polite">{message}</p>
    </div>
  );
}
