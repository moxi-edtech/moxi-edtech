import type { ReactNode } from "react";

export function OperationsDashboardHeading({title,description}:{title:string;description:string}){
  return <div className="flex items-start justify-between gap-4"><div>
    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
    <p className="mt-1 text-sm text-muted-foreground">{description}</p>
  </div></div>;
}

export function OperationsDashboardOverview({title,description,children}:{title:string;description?:string;children:ReactNode}){
  return <section aria-label={title} className="min-w-0 space-y-4">
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
    {children}
  </section>;
}

/** Shared academic flow after the daily counters. Slots contain only data and
 * actions the caller is already authorized to supply. Finance belongs outside. */
export function OperationsDashboardAcademicSections({progress,quickActions,metrics}:{
  progress?:ReactNode;quickActions?:ReactNode;metrics:ReactNode;
}){
  return <>
    {progress}
    {quickActions}
    <OperationsDashboardOverview title="Visão geral académica">{metrics}</OperationsDashboardOverview>
  </>;
}
