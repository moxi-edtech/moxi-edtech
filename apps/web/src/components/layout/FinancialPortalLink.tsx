"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { buildContextualPortalHref, getEscolaParamFromPath } from "@/lib/navigation";

/** UI adapter for shared financial pages. Route authority remains server-side. */
export function FinancialPortalLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const school = getEscolaParamFromPath(pathname);
  const targetSchool = getEscolaParamFromPath(href);
  const financial = /^\/escola\/[^/]+\/(?:operacoes\/)?financeiro(?:[/?#]|$)/.test(href);
  if (!financial || !school || targetSchool !== school) return <Link {...props} href={href} />;
  const [target, fragment] = href.split("#", 2);
  const [path, query] = target!.split("?", 2);
  const params = new URLSearchParams(query);
  const year = search?.get("ano_letivo_id");
  if (year && !params.has("ano_letivo_id")) params.set("ano_letivo_id", year);
  const contextual = buildContextualPortalHref(school, path!, pathname);
  return <Link {...props} href={contextual + (params.size ? "?" + params.toString() : "") + (fragment === undefined ? "" : "#" + fragment)} />;
}
