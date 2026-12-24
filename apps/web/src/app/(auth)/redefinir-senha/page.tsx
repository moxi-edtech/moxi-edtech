import type { Metadata } from "next";
import RedefinirSenhaForm from "./form";

// E03: token vem no fragmento (#t=); referrer desligado nesta pagina.
export const metadata: Metadata = {
  title: "Redefinir senha — KLASSE",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function RedefinirSenhaPage() {
  return <RedefinirSenhaForm />;
}
