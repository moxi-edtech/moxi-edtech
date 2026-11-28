"use client";
import { useEffect, useState, type ReactNode } from "react";
import { reportSchema, type OperationalSnapshot, type ReportSection } from "@/lib/super-admin/operational-report";
import { WorkspaceLink } from "./workspace-navigation";

const number = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 });
const kz = (n: number) => number.format(n) + " Kz";
const titles = { billing: "Subscrições SaaS", academic: "Rematrículas em reconciliação", usage: "Utilização do produto", infra: "PostgreSQL" };
const button = "rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50";
function Metric({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rounded-xl border border-border bg-card p-3"><dt className="text-sm text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums">{children}</dd></div>;
}

export function ReportDetails({ report }: { report: OperationalSnapshot }) {
  switch (report.section) {
    case "billing": {
      const { mrr, schools, conflicts, received, receiptConflicts } = report.data;
      return <><dl className="grid gap-3 sm:grid-cols-2"><Metric label="MRR contratual">{mrr === null ? "Indisponível" : kz(mrr)}</Metric><Metric label="Recebido e confirmado · 30 dias">{received === null ? "Indisponível" : kz(received)}</Metric><Metric label="Escolas com subscrição activa">{number.format(schools)}</Metric></dl>
        {receiptConflicts > 0 && <p role="status">Rever {receiptConflicts} pagamentos confirmados com vínculo ou valor inválido.</p>}
        {conflicts > 0 && <p role="status">Rever os contratos de {conflicts} escolas antes de apurar o MRR.</p>}
        <WorkspaceLink className="text-sm underline" href="/super-admin/cobrancas">Consultar cobranças</WorkspaceLink></>;
    }
    case "academic":
      return <><p>{report.data.total} escolas com pendências</p><ul className="space-y-2">{report.data.items.map(row => <li key={row.id} className="rounded-xl border border-border bg-card p-3 text-sm">
        <WorkspaceLink href={"/super-admin/escolas/" + row.id} className="font-semibold underline">{row.school}</WorkspaceLink>
        <p>{row.reconciliation} para reconciliar · {row.legacy} para revisão histórica</p>
        <p className="text-muted-foreground">Mais antiga em {new Date(row.oldest).toLocaleDateString("pt-AO", { timeZone: "Africa/Luanda" })}</p></li>)}</ul></>;
    case "usage": {
      const { visits, people, ranking, desk, firstReportAt } = report.data;
      return <><dl className="grid gap-3 sm:grid-cols-2"><Metric label="Visitas reportadas (janelas de 5 min)">{number.format(visits)}</Metric><Metric label="Utilizadores nas páginas instrumentadas">{number.format(people)}</Metric>
        <Metric label="Atendimentos concluídos">{desk.closed} de {desk.started} iniciados{desk.started > 0 && " · " + number.format(100 * desk.closed / desk.started) + "%"}</Metric><Metric label="Atendimentos cancelados">{desk.cancelled}</Metric><Metric label="Atendimentos ainda abertos">{desk.open}</Metric></dl>
        <p className="text-xs text-muted-foreground">Só páginas instrumentadas; visitas repetidas à mesma página por utilizador e escola são agrupadas em janelas de 5 minutos. Cancelamento não significa abandono.{firstReportAt && " Primeiro registo observado no período: " + new Date(firstReportAt).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" }) + "."}</p>
        <h4 className="font-semibold">Páginas mais visitadas por portal</h4>
        {ranking.length === 0 ? <p>Sem visualizações reportadas no período.</p> : <ol className="space-y-2">{ranking.map(row => <li key={row.portal + "/" + row.entity} className="flex flex-wrap justify-between gap-2 border-b border-border py-2 text-sm"><span>{row.portal.replace(/_/g, " ")} · {row.entity.replace(/_/g, " ")}</span><span>{row.views} visitas · {row.people} utilizadores</span></li>)}</ol>}</>;
    }
    case "infra": {
      const d = report.data;
      return <><dl className="grid gap-3 sm:grid-cols-2"><Metric label="Tamanho da base">{number.format(d.dbBytes / 1048576)} MiB</Metric><Metric label="Conexões actuais">{d.connections}</Metric>
        <Metric label="Blocos lidos">{number.format(d.blocksRead)}</Metric><Metric label="Blocos encontrados em cache">{number.format(d.bufferHits)}</Metric>
        <Metric label="Tempo acumulado de leitura">{d.readMs === null ? "Indisponível" : number.format(d.readMs) + " ms"}</Metric></dl>
        {d.resetAt && <p className="text-sm text-muted-foreground">Contadores desde {new Date(d.resetAt).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" })}.</p>}</>;
    }
  }
}

export default function OperationalReport({ section }: { section: ReportSection }) {
  const [offset, setOffset] = useState(0);
  const [days, setDays] = useState(30);
  const period = section === "usage" ? days : 30;
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{ key: string; data: OperationalSnapshot | null }>();
  const key = section + "/" + offset + "/" + period + "/" + revision;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch("/api/super-admin/reports?" + new URLSearchParams({ section, offset: String(offset), days: String(period) }), { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("unavailable");
      const data = reportSchema.parse(await response.json());
      if (data.section !== section) throw new Error("unexpected section");
      if (!controller.signal.aborted) setResult({ key, data });
    }
    load().catch(() => { if (!controller.signal.aborted) setResult({ key, data: null }); });
    return () => controller.abort();
  }, [key, section, offset, period]);
  const current = result?.key === key ? result.data : undefined;
  return <section aria-label={titles[section]} className="min-w-0 space-y-4"><h3 className="font-semibold">{titles[section]}</h3>
    {section === "usage" && <label className="flex flex-wrap items-center gap-2 text-sm">Período <select className="rounded-xl border border-border bg-background px-3 py-2" value={days} onChange={e => setDays(Number(e.target.value))}><option value={1}>Últimas 24 horas</option><option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option></select></label>}
    {current === undefined ? <p role="status">A carregar…</p> : current === null ? <div role="alert">Indicador indisponível. <button className={button} onClick={() => refresh(n => n + 1)}>Tentar novamente</button></div> : <ReportDetails report={current} />}
    {section === "academic" && current?.section === "academic" && (offset > 0 || current.data.total > 25) && <div className="flex gap-3"><button className={button} disabled={offset === 0} onClick={() => setOffset(n => Math.max(n - 25, 0))}>Anterior</button><button className={button} disabled={offset + 25 >= current.data.total} onClick={() => setOffset(n => n + 25)}>Seguinte</button></div>}
  </section>;
}
