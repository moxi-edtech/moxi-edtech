import Link from "next/link";
import { FinancialPortalLink } from "./FinancialPortalLink";
import { ChevronRight } from "lucide-react";
import React from 'react';

type Breadcrumb = {
  label: string;
  href?: string;
};

type DashboardHeaderProps = {
  title: string;
  description?: string;
  largeDesktopTitle?: boolean;
  breadcrumbs?: Breadcrumb[];
  actions?: React.ReactNode;
  contextualFinancialNavigation?: boolean;
};

export function DashboardHeader({
  title,
  description,
  largeDesktopTitle = false,
  breadcrumbs,
  actions,
  contextualFinancialNavigation = false,
}: DashboardHeaderProps) {
  const BreadcrumbLink = contextualFinancialNavigation ? FinancialPortalLink : Link;
  return (
    <div className="space-y-2">
      {/* Breadcrumbs */}
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav className="klasse-dashboard-breadcrumbs flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {breadcrumbs.map((bc, idx) => (
            <span key={idx} className="flex items-center gap-1">
              {bc.href ? (
                <BreadcrumbLink
                  href={bc.href}
                  className="hover:text-muted-foreground transition"
                >
                  {bc.label}
                </BreadcrumbLink>
              ) : (
                <span className="text-muted-foreground">{bc.label}</span>
              )}
              {idx < breadcrumbs.length - 1 && (
                <ChevronRight className="h-3 w-3" />
              )}
            </span>
          ))}
        </nav>
      )}

      {/* Title + Actions */}
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className={`klasse-dashboard-header-title text-xl font-semibold text-foreground tracking-tight ${largeDesktopTitle ? "lg:text-2xl" : ""}`}>
            {title}
          </h1>
          {description && (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {description}
            </p>
          )}
        </div>

        {actions && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
    </div>
  );
}
