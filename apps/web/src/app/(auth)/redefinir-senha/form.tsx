"use client";
import { useEffect, useRef, useState } from "react";

export default function RedefinirSenhaForm() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [state, setState] = useState<"form" | "done" | "error">("form");
  const [message, setMessage] = useState("");
  const tokenRef = useRef("");

  useEffect(() => {
    // Token no fragmento: nunca vai ao servidor/logs/referer. Limpar ja.
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    tokenRef.current = hash.get("t") ?? "";
    window.history.replaceState(window.history.state, "", "/redefinir-senha");
  }, []);

  async function submit() {
    if (password.length < 8) { setMessage("A nova senha precisa de pelo menos 8 caracteres."); return; }
    if (password !== confirm) { setMessage("As senhas não coincidem."); return; }
    const res = await fetch("/api/auth/whatsapp-reset", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: tokenRef.current, password }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok) setState("done");
    else { setState("error"); setMessage(data?.error ?? "Link inválido ou expirado."); }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 px-6 text-sm">
      <h1 className="text-xl font-semibold text-[#1F6B3B]">Redefinir senha</h1>
      {state === "done" ? (
        <p>Senha alterada. As sessões anteriores foram encerradas e terão de entrar outra vez. <a className="underline" href="/login">Entrar</a></p>
      ) : (
        <>
          <label>Nova senha
            <input type="password" autoComplete="new-password" value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border px-3 py-2" />
          </label>
          <label>Confirmar nova senha
            <input type="password" autoComplete="new-password" value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="mt-1 w-full rounded-xl border px-3 py-2" />
          </label>
          {message && <p role="alert">{message}</p>}
          <button onClick={submit} className="rounded-xl bg-[#E3B23C] px-4 py-2 font-semibold">
            Guardar nova senha
          </button>
        </>
      )}
    </main>
  );
}
