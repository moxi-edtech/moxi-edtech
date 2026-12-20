type PrintableAccess = { nome?: string | null; login?: string | null; senha?: string | null };

/** Print only explicitly issued credentials; never print the surrounding student list. */
export function printStudentAccessCredentials(items: PrintableAccess[], audience: "student" | "teacher" | "staff" = "student"): boolean {
  const portal = audience === "teacher" ? "Portal do Professor" : audience === "staff" ? "Portal do Funcionário" : "Portal do Aluno";
  const recipient = audience === "teacher" ? "Professor" : audience === "staff" ? "Funcionário" : "Aluno";
  const credentials = items.filter(item => item.login && item.senha);
  if (credentials.length === 0) return false;
  const popup = window.open("", "_blank", "width=900,height=750");
  if (!popup) return false;
  popup.opener = null;
  const doc = popup.document;
  doc.title = "KLASSE · Credenciais de acesso";
  doc.documentElement.lang = "pt-AO";
  const style = doc.createElement("style");
  style.textContent = `
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 12px; font: 13px system-ui, sans-serif; color: #020617; }
    main { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    article { border: 1px solid #64748b; border-radius: 8px; padding: 14px; break-inside: avoid; overflow-wrap: anywhere; }
    h1 { font-size: 15px; margin: 0 0 10px; color: #1F6B3B; }
    h2 { font-size: 15px; margin: 0 0 8px; }
    p { margin: 5px 0; }
    .credential { font-family: ui-monospace, monospace; font-weight: 700; }
    .hint { font-size: 11px; color: #475569; margin-top: 12px; }
    @media print { body { padding: 0; } }
  `;
  doc.head.append(style);
  const main = doc.createElement("main");
  const add = (parent: HTMLElement, tag: "h1" | "h2" | "p", value: string, className?: string) => {
    const el = doc.createElement(tag);
    el.textContent = value;
    if (className) el.className = className;
    parent.append(el);
  };
  for (const item of credentials) {
    const slip = doc.createElement("article");
    add(slip, "h1", "KLASSE · " + portal);
    add(slip, "h2", item.nome || recipient);
    add(slip, "p", "Utilizador: " + item.login, "credential");
    add(slip, "p", "Senha temporária: " + item.senha, "credential");
    add(slip, "p", "Aceda a app.klasse.ao e altere a senha no primeiro acesso.", "hint");
    add(slip, "p", audience === "student" ? "Documento confidencial — entregar apenas ao aluno ou encarregado autorizado." : "Documento confidencial — entregar apenas ao titular da conta.", "hint");
    main.append(slip);
  }
  doc.body.replaceChildren(main);
  popup.addEventListener("afterprint", () => popup.close(), { once: true });
  popup.focus();
  popup.requestAnimationFrame(() => popup.requestAnimationFrame(() => popup.print()));
  return true;
}
