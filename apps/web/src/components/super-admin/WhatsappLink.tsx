import { MessageCircle } from "lucide-react";
import { whatsappUrl } from "@/lib/crm/whatsapp";

export default function WhatsappLink({ phone }: { phone: string | null }) {
  const url = whatsappUrl(phone);
  if (!url) return null;
  return <a className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium" href={url} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} />WhatsApp</a>;
}
