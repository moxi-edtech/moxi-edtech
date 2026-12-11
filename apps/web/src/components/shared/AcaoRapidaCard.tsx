import Link from "next/link";
import { operationalCardTone, operationalCardIconClasses } from "@/lib/ui/operational-card-tone";
import type { ReactNode, Ref } from "react";
import { ChevronRight, Lock } from "lucide-react";

type AcaoRapidaCardProps = {
  icon: ReactNode;
  label: string;
  sublabel?: string;
  href?: string;
  prefetch?: boolean;
  onClick?: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  dialogOpen?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  compact?: boolean;
  dashboardCompact?: boolean;
  /** Same dashboard card with reduced spacing for academic mobile portals. */
  mobileCompact?: boolean;
  /** Opt-in tile layout for dashboard shortcuts; leaves all operational rows unchanged. */
  portalTile?: boolean;
  /** Portal home: quiet icon treatments and no decorative shadows. */
  portalClean?: boolean;
  emphasizeSublabel?: boolean;
  /** Missing data is not a disabled destination. */
  unavailable?: boolean;
  /** A confirmed operational pending item, independent of the legacy static variant. */
  needsAttention?: boolean;
  variant?: "green" | "yellow";
};

export default function AcaoRapidaCard({
  icon,
  label,
  sublabel,
  href,
  prefetch,
  onClick,
  buttonRef,
  dialogOpen,
  disabled = false,
  disabledReason,
  compact = false,
  dashboardCompact = false,
  mobileCompact = false,
  portalTile = false,
  portalClean = false,
  emphasizeSublabel = false,
  unavailable = false,
  needsAttention = false,
  variant = "green",
}: AcaoRapidaCardProps) {
  const colorClasses = variant === "yellow"
    ? "bg-amber/10 text-amber dark:text-amber-300"
    : "bg-emerald/10 text-emerald dark:text-emerald-300";

  if (dashboardCompact) {
    const tone = operationalCardTone({ unavailable: disabled || unavailable, needsAttention });
    const iconTone = portalClean
      ? (tone === "neutral" || tone === "attention" ? "bg-muted text-foreground" : "bg-accent text-accent-foreground")
      : operationalCardIconClasses[tone];
    const className = (portalTile
      ? "group flex h-full min-h-24 w-full min-w-0 flex-col items-start gap-3 rounded-xl border border-border bg-card p-3 text-left" + (mobileCompact ? " max-md:min-h-16 max-md:gap-1 max-md:px-2 max-md:py-1.5" : "")
      : portalClean
      ? "group flex h-full min-h-16 w-full min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 text-left" + (mobileCompact ? " max-md:min-h-14 max-md:py-2" : "")
      : mobileCompact
      ? "group flex h-full min-h-16 w-full min-w-0 items-center gap-2.5 rounded-xl border border-border bg-card p-3 text-left shadow-sm"
      : "group flex h-full min-h-[88px] w-full min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm") + " klasse-portal-operational-card transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
    const content = (
      <>
        <span aria-hidden="true" data-portal-tone={tone} className={`flex shrink-0 items-center justify-center rounded-xl ${portalClean ? "h-9 w-9 [&>svg]:size-[18px]" : "h-8 w-8 [&>svg]:size-4"} ${portalTile && mobileCompact ? "max-md:h-7 max-md:w-7 max-md:[&>svg]:size-4" : ""} ${iconTone}`}>
          {disabled ? <Lock className="h-4 w-4" /> : icon}
        </span>
        <span className={portalTile ? "w-full min-w-0 flex-1" : "min-w-0 flex-1"}>
          <span className={portalTile ? "block break-words text-[13px] font-medium leading-[1.4] text-foreground sm:text-sm" : "block text-sm font-medium leading-[1.4] text-foreground"}>{label}</span>
          {sublabel && <span className={`mt-1 block break-words leading-[1.45] ${portalTile && mobileCompact ? "max-md:mt-0.5" : ""} ${emphasizeSublabel ? "text-base font-semibold tabular-nums text-foreground" : "text-xs text-muted-foreground"}`}>{sublabel}</span>}
          {disabled && disabledReason && <span className="mt-1 block text-xs leading-snug text-muted-foreground">{disabledReason}</span>}
        </span>
        {!portalTile && !disabled && (href || onClick) && <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" />}
      </>
    );
    if (disabled) return <div aria-disabled="true" className={className + " opacity-60"}>{content}</div>;
    if (onClick) return <button ref={buttonRef} type="button" onClick={onClick} aria-haspopup={dialogOpen !== undefined ? "dialog" : undefined} aria-expanded={dialogOpen} className={className + " hover:border-ring"}>{content}</button>;
    if (href) return <Link href={href} prefetch={prefetch} className={className + " hover:border-ring"}>{content}</Link>;
    return <div className={className}>{content}</div>;
  }

  const inner = (
    <div className={`relative group flex flex-col items-start gap-2 border border-border bg-card p-4 shadow-sm transition hover:border-ring hover:shadow-md rounded-xl`}>
      <div className={`flex items-center justify-center ${compact ? "h-9 w-9 rounded-lg" : "h-10 w-10 rounded-lg"} ${colorClasses}`}>
        {disabled ? <Lock className="h-4 w-4 text-muted-foreground" /> : icon}
      </div>
      <div>
        {sublabel ? (
          <>
            <p
              className={`text-[10px] font-bold uppercase tracking-widest ${
                disabled ? "text-muted-foreground" : "text-muted-foreground"
              }`}
            >
              {label}
            </p>
            <p
              className={`mt-1 text-sm font-semibold leading-snug ${
                disabled ? "text-muted-foreground" : "text-foreground"
              }`}
            >
              {sublabel}
            </p>
          </>
        ) : (
          <p className={`text-sm font-semibold leading-snug ${disabled ? "text-muted-foreground" : "text-foreground"}`}>
            {label}
          </p>
        )}
      </div>
      {disabled && disabledReason && (
        <div
          className="absolute -top-2 left-1/2 -translate-x-1/2 -translate-y-full w-48 rounded-lg bg-klasse-dark px-3 py-2 text-[11px] text-white opacity-0 group-hover:opacity-100 transition"
        >
          {disabledReason}
        </div>
      )}
    </div>
  );

  if (disabled) {
    return <div className="cursor-not-allowed">{inner}</div>;
  }

  if (onClick) {
    return (
      <button ref={buttonRef} type="button" onClick={onClick} aria-haspopup={dialogOpen !== undefined ? "dialog" : undefined} aria-expanded={dialogOpen} className="text-left">
        {inner}
      </button>
    );
  }

  if (href) {
    return (
      <Link href={href} prefetch={prefetch} className="block">
        {inner}
      </Link>
    );
  }

  return inner;
}
