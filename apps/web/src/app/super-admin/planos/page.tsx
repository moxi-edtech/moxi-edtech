import { redirect } from "next/navigation";

export default function SuperAdminPlanosPage() {
  redirect("/super-admin/configuracoes?section=planos");
}
