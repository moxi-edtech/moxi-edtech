import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import RecoveryRequestForm from "@/components/auth/RecoveryRequestForm";

export default function ForgotPasswordPage() {
  return (
    <main className="min-h-dvh w-full bg-background text-foreground">
      <section aria-labelledby="recovery-title" className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center px-4 py-8 sm:px-8">
        <div className="mb-6 flex items-center gap-2">
          <Image src="/logo-klasse-ui.png" width={40} height={40} alt="" className="object-contain" />
          <span className="text-xl font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">KLASSE</span>
        </div>
        <div className="w-full max-w-md space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm sm:p-7">
          <h1 id="recovery-title" className="text-2xl font-semibold tracking-tight text-klasse-green dark:text-klasse-green-300">Recuperar senha</h1>
          <RecoveryRequestForm />
          <p className="text-xs text-muted-foreground">Sem e-mail? Contacte a secretaria da sua escola.</p>
          <Link href="/login" className="flex min-h-10 items-center justify-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft size={16} /> Voltar ao login
          </Link>
        </div>
      </section>
    </main>
  );
}
