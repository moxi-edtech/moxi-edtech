"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { isRecoveryRateLimited, RECOVERY_RETRY_SECONDS, recoveryRetryRemaining } from "@/lib/auth/recovery-fragment";
import { CheckCircle2, Loader2, Mail, AlertCircle } from "lucide-react";
import { requestPasswordRecovery } from "@/lib/auth/recovery-issuer";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function RecoveryRequestForm() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const retryDeadline = useRef(0);
  const [retrySeconds, setRetrySeconds] = useState(0);

  useEffect(() => {
    if (retrySeconds === 0) return;
    const timer = window.setTimeout(() => setRetrySeconds(recoveryRetryRemaining(retryDeadline.current, Date.now())), 1000);
    return () => window.clearTimeout(timer);
  }, [retrySeconds]);

  const startCooldown = () => {
    retryDeadline.current = Date.now() + RECOVERY_RETRY_SECONDS * 1000;
    setRetrySeconds(RECOVERY_RETRY_SECONDS);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    if (!address || inFlight.current) return;
    if (recoveryRetryRemaining(retryDeadline.current, Date.now()) > 0) return;
    inFlight.current = true;
    setLoading(true);
    setError("");
    setMessage("");

    try {
      const { error: recoveryError } = await requestPasswordRecovery(address, window.location.origin);
      // The same acknowledgement is used for known and unknown addresses.
      // Never expose provider messages or report an operational failure as success.
      if (isRecoveryRateLimited(recoveryError)) {
        startCooldown();
        setMessage("Se o e-mail estiver registado, consulte a caixa de entrada. Utilize apenas o link mais recente.");
        return;
      }
      if (recoveryError && recoveryError.code !== "user_not_found") {
        setError("Não foi possível solicitar o link. Tente novamente.");
        return;
      }
      startCooldown();
      setMessage("Se o e-mail estiver registado, consulte a caixa de entrada. Utilize apenas o link mais recente.");
    } catch {
      setError("Não foi possível solicitar o link. Tente novamente.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  return (
          <form onSubmit={handleSubmit} className="space-y-4" aria-busy={loading}>
            <Input id="recovery-email" name="email" label="E-mail" type="email" autoComplete="email"
              value={email} onChange={event => { setEmail(event.target.value); setMessage(""); setError(""); }}
              placeholder="nome@escola.co.ao" required disabled={loading} className="h-12" />
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
              </p>
            )}
            {message && (
              <p role="status" className="flex items-start gap-2 rounded-xl border border-klasse-green/20 bg-klasse-green/10 p-3 text-sm text-klasse-green dark:text-klasse-green-300">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {message}
              </p>
            )}
            <Button type="submit" fullWidth tone="gold" loading={loading} disabled={loading || retrySeconds > 0} className="h-12 font-semibold">
              {loading ? <><Loader2 size={16} className="animate-spin" /> A enviar...</> : <><Mail size={16} /> {retrySeconds > 0 ? `Reenviar em ${Math.floor(retrySeconds / 60)}:${String(retrySeconds % 60).padStart(2, "0")}` : message ? "Reenviar link" : "Enviar link"}</>}
            </Button>
          </form>
  );
}
