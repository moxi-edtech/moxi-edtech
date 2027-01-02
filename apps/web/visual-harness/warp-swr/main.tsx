import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@/lib/supabaseClient";
import { usePortalReadEpoch, usePortalSWR } from "@/components/aluno/usePortalSWR";

const auth = createClient().auth;
declare global {
  interface Window {
    fixtureAuth: {
      signIn(email: string, password: string): Promise<{ userId: string; newSession: boolean }>;
      signOut(): Promise<void>;
    };
  }
}

let previousRefresh: string | undefined;
window.fixtureAuth = {
  async signIn(email, password) {
    const { data, error } = await auth.signInWithPassword({ email, password });
    if (error || !data.session) throw new Error("Local GoTrue login failed.");
    const newSession = previousRefresh !== data.session.refresh_token;
    previousRefresh = data.session.refresh_token;
    return { userId: data.session.user.id, newSession };
  },
  async signOut() {
    const { error } = await auth.signOut({ scope: "local" });
    if (error) throw new Error("Local GoTrue logout failed.");
  },
};

function Reader({ student }: { student: string }) {
  const [payload, setPayload] = useState<string>();
  const [error, setError] = useState<string>();
  const { refresh } = usePortalSWR({
    key: `fixture-${student}`,
    url: `/api/warp-swr/read?student=${encodeURIComponent(student)}`,
    intervalMs: 600_000,
    parse: input => (input as { label: string }).label,
    onData: value => { setPayload(value); setError(undefined); },
    onError: setError,
  });
  return <section>
    <output aria-label="Cache payload">{payload ?? "empty"}</output>
    <output aria-label="Cache error">{error ?? "none"}</output>
    <button onClick={() => { void refresh(); void refresh(); }}>Refresh twice</button>
  </section>;
}

function App() {
  const epoch = usePortalReadEpoch();
  const [student, setStudent] = useState("a");
  return <main>
    <output aria-label="Auth state">{epoch ? "signed in" : "signed out"}</output>
    <button onClick={() => setStudent(value => value === "a" ? "b" : "a")}>Switch student</button>
    {epoch ? <Reader student={student} key={JSON.stringify([epoch, student])} /> : null}
  </main>;
}

createRoot(document.querySelector("#app")!).render(<App />);
