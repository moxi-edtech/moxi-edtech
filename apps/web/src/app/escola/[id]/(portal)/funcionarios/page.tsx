"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Plus, Users, ChevronLeft, ChevronRight } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import NovoFuncionarioPage from "./novo/page";
import { Button } from "@/components/ui/Button";
import { SCHOOL_STAFF_DISPLAY_LABELS } from "@/lib/auth/institutional-staff";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import {
  UserGroupIcon,
  PlusIcon,
  MagnifyingGlassIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
} from "@heroicons/react/24/outline";

type Funcionario = {
  user_id: string;
  nome: string | null;
  email: string | null;
  telefone: string | null;
  numero_processo_login?: string | null;
  papel: string | null;
  created_at: string | null;
  last_login: string | null;
};

const papelLabels: Record<string, string> = {
  ...SCHOOL_STAFF_DISPLAY_LABELS,
  admin: "Administrador",
  staff_admin: "Staff Admin",
  secretaria: "Secretaria",
  financeiro: "Financeiro",
};

export default function FuncionariosPage({ embedded = false, secretaryOnly = false }: { embedded?: boolean; secretaryOnly?: boolean } = {}) {
  const p = useParams() as Record<string, string | string[] | undefined>;
  const escolaId = useMemo(() => (Array.isArray(p.id) ? p.id[0] : (p.id ?? "")), [p.id]);
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [items, setItems] = useState<Funcionario[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!escolaId) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        setError(null);
        const params = new URLSearchParams();
        if (secretaryOnly) { params.set("papel", "secretaria"); params.set("page", String(page)); }
        else if (search.trim()) params.set("q", search.trim());
        const res = await fetch(`/api/escolas/${escolaId}/funcionarios?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao carregar funcionários");
        if (active) { setItems(json.items || []); setTotal(json.total ?? 0); }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Erro ao carregar funcionários");
      } finally {
        if (active) setLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [escolaId, search, secretaryOnly, page, revision]);

  if (secretaryOnly) return (
    <div className={`${PORTAL_PAGE_INSET} space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-klasse-green"><Users className="h-6 w-6" /> Funcionários</h1>
        <Button tone="gold" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Novo secretário</Button>
      </div>
      <section className="rounded-xl border border-border bg-card">
        <div className="border-b border-border p-4"><h2 className="font-semibold">Secretaria</h2></div>
        {loading ? <p role="status" className="p-4 text-sm text-muted-foreground">A carregar…</p> : error ? <div role="alert" className="p-4 text-sm"><p>Não foi possível carregar os funcionários.</p><Button variant="outline" tone="gray" onClick={() => setRevision(n => n + 1)}>Tentar novamente</Button></div> : !items.length ? <p className="p-6 text-sm text-muted-foreground">Nenhum secretário cadastrado.</p> : (
          <div className="divide-y divide-border">
            {items.map(item => <div key={item.user_id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <div className="min-w-0"><div className="font-medium break-words">{item.nome || "Sem nome"}</div><div className="break-all text-muted-foreground">{item.email || "—"}</div>{item.telefone && <div className="text-muted-foreground">{item.telefone}</div>}</div>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs">{item.last_login ? "Já acedeu" : "Primeiro acesso pendente"}</span>
            </div>)}
          </div>
        )}
        {total > 20 && <div className="flex items-center justify-between gap-2 border-t border-border p-3 text-sm"><Button tone="gray" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage(n => n - 1)}><ChevronLeft className="h-4 w-4" /> Anterior</Button><span>Página {page} de {Math.ceil(total / 20)}</span><Button tone="gray" variant="outline" disabled={page * 20 >= total || loading} onClick={() => setPage(n => n + 1)}>Seguinte <ChevronRight className="h-4 w-4" /></Button></div>}
      </section>
      <ModalShell open={open} title="Novo secretário" onClose={() => { if (!busy) setOpen(false); }} surfaceClassName="max-w-lg">
        {open && <NovoFuncionarioPage embedded secretaryOnly onBusyChange={setBusy} onClose={() => setOpen(false)} onCreated={() => { setPage(1); setRevision(n => n + 1); }} />}
      </ModalShell>
    </div>
  );

  return (
    <div className={embedded ? "" : `${PORTAL_PAGE_INSET} space-y-6`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <UserGroupIcon className="w-7 h-7 text-emerald" />
          <h1 className="text-3xl font-bold text-emerald">Funcionários</h1>
        </div>
        {!embedded && (
          <Link href={buildPortalHref(escolaParam, "/funcionarios/novo")}>
            <Button tone="gold">
              <PlusIcon className="w-5 h-5" />
              Novo Funcionário
            </Button>
          </Link>
        )}
      </div>

      {!embedded && (
        <div className="flex border-b border-border">
          {["funcionarios", "novo"].map((tab) => (
            <Link
              key={tab}
              href={
                tab === "novo" ? buildPortalHref(escolaParam, "/funcionarios/novo") : buildPortalHref(escolaParam, "/funcionarios")
              }
              className={`px-6 py-3 font-medium relative ${
                tab === "funcionarios"
                  ? "text-amber"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab === "novo" ? "Cadastrar" : "Funcionários"}
              {tab === "funcionarios" && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber" />
              )}
            </Link>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-emerald">Equipe cadastrada</h2>
            <p className="text-sm text-muted-foreground">Busque por nome, e-mail, telefone ou login.</p>
          </div>
          <div className="relative w-full max-w-sm">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar funcionário"
              className="w-full rounded-xl border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none focus:border-amber focus:ring-4 focus:ring-amber/20"
            />
          </div>
        </div>

        {loading && <div className="text-sm text-muted-foreground">Carregando funcionários...</div>}
        {!loading && error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}
        {!loading && !error && items.length === 0 && (
          <div className="rounded-xl border border-border bg-muted p-4 text-sm text-muted-foreground">
            Nenhum funcionário encontrado.
          </div>
        )}

        {!loading && !error && items.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full text-sm">
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  <th className="p-3 text-left">Nome</th>
                  <th className="p-3 text-left">Contato</th>
                  <th className="p-3 text-left">Papel</th>
                  <th className="p-3 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.user_id}>
                    <td className="p-3">
                      <div className="font-semibold text-foreground">{item.nome || "Sem nome"}</div>
                      <div className="text-xs text-muted-foreground">
                        Login: {item.email || "—"}
                      </div>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      <div>{item.email || "—"}</div>
                      <div className="text-xs text-muted-foreground">{item.telefone || "—"}</div>
                    </td>
                    <td className="p-3 text-muted-foreground">
                      {item.papel ? (papelLabels[item.papel] || item.papel) : "—"}
                    </td>
                    <td className="p-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${
                          item.last_login
                            ? "bg-emerald/10 text-emerald"
                            : "bg-amber/10 text-amber"
                        }`}
                      >
                        {item.last_login ? (
                          <CheckCircleIcon className="h-3.5 w-3.5" />
                        ) : (
                          <ExclamationCircleIcon className="h-3.5 w-3.5" />
                        )}
                        {item.last_login ? "Ativo" : "Pendente"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
