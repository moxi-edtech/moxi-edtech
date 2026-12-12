/** Shared visual identity; only the caller supplies authorized fields. */
export default function TeacherCardIdentity({name,subtitle,initialFallback}:{name:string|null|undefined;subtitle?:string|null;initialFallback?:string|null}) {
  const label=name?.trim() || "Sem nome";
  return <>
    <div aria-hidden="true" className="h-8 w-8 rounded-xl bg-klasse-green/10 flex items-center justify-center flex-shrink-0 text-[11px] font-black text-klasse-green dark:text-klasse-green-300">{(name?.trim() || initialFallback?.trim() || "?").charAt(0).toUpperCase()}</div>
    <div className="min-w-0">
      <p className="text-sm font-bold text-foreground truncate group-hover:text-klasse-green dark:hover:text-klasse-green-300 transition-colors">{label}</p>
      {subtitle && <p className="text-xs text-muted-foreground truncate">{subtitle}</p>}
    </div>
  </>;
}
