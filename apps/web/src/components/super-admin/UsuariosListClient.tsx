"use client";

/**
 * UsuariosListClient — Super Admin Portal
 * Design: Clean Enterprise — clareza, confiança institucional, legibilidade B2B.
 * Tokens KLASSE: superfícies semânticas light/dark.
 */

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useEffect, useRef, useState } from "react";
import { WorkspaceLink as Link } from "@/components/super-admin/workspace-navigation";
import { Check, Filter, Mail, Pencil, Plus, Search, Shield, ShieldOff, ShieldCheck, X } from "lucide-react";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";

// ─── Tipos ────────────────────────────────────────────────────────────────────

type Usuario = {
  id: string;
  nome: string | null;
  email: string;
  telefone: string | null;
  role: string;
  escola_nome: string | null;
  papel_escola: string | null;
  escola_id: string | null;
  ativo?: boolean | null;
  manageable?: boolean;
  status?: string | null;
  last_access?: string | null;
  last_access_ip?: string | null;
  last_access_location?: string | null;
};

type Escola = { id: string; nome: string };

// ─── Tokens & Mapas (Light/Dark) ────────────────────────────────────────────

const ROLE_META: Record<string, { bg: string; border: string; text: string; dot: string; label: string }> = {
  super_admin:  { bg: "bg-emerald/10", border: "border-emerald/30", text: "text-foreground", dot: "bg-emerald", label: "Super Admin"  },
  global_admin: { bg: "bg-amber/10", border: "border-amber/30", text: "text-foreground", dot: "bg-amber", label: "Global Admin" },
  admin:        { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  admin_escola: { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  staff_admin:  { bg: "bg-muted",  border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Admin"        },
  secretaria:   { bg: "bg-blue-50",    border: "border-blue-200",  text: "text-blue-700", dot: "bg-blue-500",  label: "Secretaria"   },
  financeiro:   { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-500", label: "Financeiro" },
  secretaria_financeiro: { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-500", label: "Sec. + Fin" },
  admin_financeiro: { bg: "bg-indigo-50", border: "border-indigo-200", text: "text-indigo-700", dot: "bg-indigo-500", label: "Director-Geral" },
  diretor: { bg: "bg-muted", border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Director da escola" },
  diretor_pedagogico: { bg: "bg-muted", border: "border-border", text: "text-foreground", dot: "bg-muted-foreground", label: "Director Pedagógico" },
  formacao_admin: { bg: "bg-emerald-50", border: "border-emerald-200", text: "text-emerald-700", dot: "bg-emerald-500", label: "Centro Admin" },
  formacao_secretaria: { bg: "bg-cyan-50", border: "border-cyan-200", text: "text-cyan-700", dot: "bg-cyan-500", label: "Centro Sec." },
  formacao_financeiro: { bg: "bg-teal-50", border: "border-teal-200", text: "text-teal-700", dot: "bg-teal-500", label: "Centro Fin." },
  formador: { bg: "bg-violet-50", border: "border-violet-200", text: "text-violet-700", dot: "bg-violet-500", label: "Formador" },
  user:         { bg: "bg-card",      border: "border-border", text: "text-muted-foreground", dot: "bg-border", label: "User"         },
};

const PAPEL_LABEL: Record<string, string> = {
  admin_escola:           "Director(a)",
  admin:                  "Administrador(a)",
  staff_admin:            "Coordenador(a)",
  financeiro:             "Financeiro",
  secretaria:             "Secretário(a)",
  secretaria_financeiro:  "Sec. + Financeiro",
  admin_financeiro:       "Director-Geral",
  diretor:                "Director da escola",
  diretor_pedagogico:     "Director Pedagógico",
  professor:              "Professor(a)",
  formacao_admin:         "Administrador(a) do centro",
  formacao_secretaria:    "Secretaria do centro",
  formacao_financeiro:    "Financeiro do centro",
  formador:               "Formador(a)",
};

const PAPEL_OPTIONS = [
  "admin_escola",
  "admin",
  "staff_admin",
  "secretaria",
  "financeiro",
  "secretaria_financeiro",
  "admin_financeiro",
  "professor",
  "formacao_admin",
  "formacao_secretaria",
  "formacao_financeiro",
  "formador",
];

const mapPapelToRole = (papel?: string | null) => {
  if (!papel) return "";
  return papel;
};

// ─── Helpers Visuais ──────────────────────────────────────────────────────────

function RoleBadge({ role }: { role: string }) {
  const m = ROLE_META[role] ?? ROLE_META["user"];
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium tracking-tight ${m.bg} ${m.border} border ${m.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${m.dot}`} />
      {m.label}
    </span>
  );
}

function SkeletonRow() {
  return (
    <tr className="border-b border-border">
      {Array.from({ length: 5 }).map((_, j) => (
        <td key={j} className="py-4 px-6">
          <div className="h-3 rounded-full bg-border animate-pulse" style={{ width: `${40 + (j * 15) % 40}%` }} />
        </td>
      ))}
    </tr>
  );
}

// Input reutilizável (Focado nos tokens KLASSE Light)
const inputCls = `w-full px-3 py-2 rounded-xl text-sm font-geist bg-card border border-border
  text-foreground placeholder:text-muted-foreground transition-all shadow-sm
  focus:outline-none focus:ring-4 focus:ring-ring/20 focus:border-ring`;

// ─── Password Helpers ─────────────────────────────────────────────────────────

const passwordRules = (pwd: string) => [
  { ok: pwd.length >= 8,          msg: "8+ chars"     },
  { ok: new TextEncoder().encode(pwd).length <= 72, msg: "Máximo de 72 bytes" },
  { ok: /[A-Z]/.test(pwd),        msg: "Maiúscula"    },
  { ok: /[a-z]/.test(pwd),        msg: "Minúscula"    },
  { ok: /\d/.test(pwd),           msg: "Número"       },
  { ok: /[^A-Za-z0-9]/.test(pwd), msg: "Especial"     },
];

function generateStrongPassword(len = 16) {
  const groups = ["ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz", "0123456789", "!@#$%^&*"];
  const all = groups.join("");
  const pickIndex = (max: number) => {
    const bytes = new Uint8Array(1);
    const limit = 256 - (256 % max);
    do { crypto.getRandomValues(bytes); } while (bytes[0]! >= limit);
    return bytes[0]! % max;
  };
  const chars = groups.map(group => group[pickIndex(group.length)]!);
  while (chars.length < len) chars.push(all[pickIndex(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = pickIndex(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

function formatLastAccess(value?: string | null) {
  if (!value) return "Nunca";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Nunca";
  return new Intl.DateTimeFormat("pt-AO", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

// ─── Export ───────────────────────────────────────────────────────────────────

export function SuperAdminUsuariosListClient() {
  return <ListaUsuarios />;
}

// ─── Componente Principal ─────────────────────────────────────────────────────

function ListaUsuarios() {
  const workspace = useSuperAdminWorkspace();
  const revision = workspace?.revision ?? 0;
  const { success, error: notifyError } = useToast();
  const confirm = useConfirm();
  const [usuarios, setUsuarios]   = useState<Usuario[]>([]);
  const [escolas,  setEscolas]    = useState<Escola[]>([]);
  const [loading,  setLoading]    = useState(true);
  const [erro,     setErro]       = useState<string | null>(null);
  
  // UI States
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [lifecycleRevision, setLifecycleRevision] = useState(0);
  const lifecycleFlight = useRef(false);
  const [editingId, setEditingId]   = useState<string | null>(null);
  const [editForm,  setEditForm]    = useState<Partial<Usuario>>({});
  const [saving,    setSaving]      = useState<string | null>(null);

  // Reset password modal
  const [resetUser,         setResetUser]         = useState<Usuario | null>(null);
  const [resetPassword,     setResetPassword]     = useState("");
  const [resetMustChange,   setResetMustChange]   = useState(true);
  const [resetError,        setResetError]        = useState<string | null>(null);
  const [resetLoading,      setResetLoading]      = useState(false);
  const [resetSaved, setResetSaved] = useState(false);
  const resetInFlight = useRef(false);
  const closeReset = () => { setResetUser(null); setResetPassword(""); setResetError(null); setResetSaved(false); setResetMustChange(true); };

  useWorkspaceGuard("users-reset", resetLoading || Boolean(saving), Boolean((resetUser && resetPassword) || editingId));

  // ── Fetch ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        setLoading(true); 
        setErro(null);
        
        // Simulação API
        const [usersRes, escolasRes] = await Promise.all([
          fetch("/api/super-admin/users/list", { cache: "no-store" }),
          fetch("/api/super-admin/escolas/list", { cache: "no-store" }),
        ]);
        
        if (!usersRes.ok || !escolasRes.ok) throw new Error("Falha na comunicação com os servidores KLASSE.");

        const usersJson   = await usersRes.json();
        const escolasJson = await escolasRes.json();

        const escolasArr = (escolasJson.items || []) as Escola[];
        const nameMap    = new Map(escolasArr.map(e => [String(e.id), e.nome]));

        const filtered = ((usersJson.items || []) as Usuario[])
          .filter(u => u.papel_escola !== "aluno" && u.status !== "excluido")
          .filter(u => u.papel_escola !== "formando" && u.role !== "formando")
          .map(u => ({
            ...u,
            escola_nome: u.escola_nome ?? (u.escola_id ? nameMap.get(String(u.escola_id)) ?? null : null),
          }));

        setUsuarios(filtered);
        setEscolas(escolasArr);
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro crítico de sistema.");
      } finally {
        setLoading(false);
      }
    })();
  }, [revision, lifecycleRevision]);

  // ── Handlers ────────────────────────────────────────────────────────────────
  const handleEdit = (u: Usuario) => {
    if (saving) return;
    setErro(null);
    setEditingId(u.id);
    setEditForm({ 
      nome: u.nome, email: u.email, telefone: u.telefone,
      role: u.escola_id ? (u.papel_escola ?? u.role) : u.role,
      escola_id: u.escola_id,
      papel_escola: u.papel_escola,
    });
  };

  const handleSave = async (uid: string) => {
    if (saving) return;
    const original = usuarios.find(u => u.id === uid);
    if (!original || editingId !== uid) return;
    try {
      setSaving(uid);
      setErro(null);
      const updates: Partial<Usuario> = {};
      if (editForm.nome !== undefined && editForm.nome !== original.nome) updates.nome = editForm.nome;
      if (editForm.email !== undefined && editForm.email.trim().toLowerCase() !== original.email.trim().toLowerCase()) updates.email = editForm.email.trim().toLowerCase();
      if (editForm.telefone !== undefined && editForm.telefone !== original.telefone) updates.telefone = editForm.telefone;
      const nextSchool = editForm.escola_id || null;
      const nextPapel = editForm.papel_escola || null;
      if (nextSchool !== original.escola_id) {
        updates.escola_id = nextSchool;
        if (nextSchool) updates.papel_escola = nextPapel || editForm.role || null;
      } else if (nextSchool && nextPapel !== original.papel_escola) {
        updates.papel_escola = nextPapel;
      }
      if (!nextSchool && editForm.role !== undefined && editForm.role !== original.role) updates.role = editForm.role;
      if (!Object.keys(updates).length) {
        setEditingId(null);
        success("Nenhuma alteração necessária.");
        return;
      }
      const res = await fetch("/api/super-admin/users/update", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, updates }),
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true) throw new Error(json?.error || "Não foi possível confirmar a gravação. Tente novamente.");

      setEditingId(null);
      // Refresh from the canonical reader; never replace the stored record with the draft.
      if (workspace) workspace.markChanged();
      else {
        const response = await fetch("/api/super-admin/users/list", { cache: "no-store" });
        const result = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(result?.items)) {
          notifyError("Alteração guardada, mas a lista não foi actualizada. Actualize a página.");
          return;
        }
        const saved = (result.items as Usuario[]).find(u => u.id === uid);
        if (!saved) {
          notifyError("Alteração guardada, mas o utilizador não foi encontrado na lista. Actualize a página.");
          return;
        }
        setUsuarios(prev => prev.map(u => u.id === uid ? {
          ...saved, escola_nome: saved.escola_nome ?? escolas.find(e => e.id === saved.escola_id)?.nome ?? null,
        } : u));
      }
      success("Utilizador actualizado", "As alterações foram guardadas.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Erro ao guardar.";
      setErro(message);
      notifyError(message);
    } finally { setSaving(null); }
  };

  const handleLifecycle = async (u: Usuario) => {
    if (saving || lifecycleFlight.current || u.manageable !== true || !u.escola_id || !u.email || typeof u.ativo !== 'boolean') return;
    lifecycleFlight.current = true;
    const nextActive = !u.ativo;
    try {
      const ok = await confirm({
        title: nextActive ? "Reactivar acesso" : "Suspender acesso",
        message: nextActive
          ? `Restaurar o acesso de ${u.email} à escola ${u.escola_nome || "seleccionada"}, com o cargo anterior?`
          : `Suspender o acesso de ${u.email} à escola ${u.escola_nome || "seleccionada"}? As sessões abertas serão terminadas. O histórico e o e-mail serão preservados.`,
        confirmLabel: nextActive ? "Reactivar" : "Suspender",
        variant: nextActive ? "default" : "danger",
      });
      if (!ok) return;
      setSaving(u.id);
      setErro(null);
      const res = await fetch("/api/super-admin/users/lifecycle", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache:"no-store",
        body: JSON.stringify({ userId:u.id, escolaId:u.escola_id, email:u.email, ativo:nextActive }),
      });
      const result=await res.json().catch(()=>null);
      if (!res.ok || result?.ok!==true || result.userId!==u.id || result.ativo!==nextActive)
        throw new Error(result?.error || "Não foi possível confirmar a alteração.");
      success(nextActive ? "Acesso reactivado" : "Acesso suspenso");
    } catch (e) {
      const message=e instanceof Error?e.message:"Não foi possível alterar o acesso.";
      setErro(message); notifyError(message);
    } finally {
      // Refresh even after an ambiguous response; never speculate about the new state.
      setLifecycleRevision(n=>n+1);
      lifecycleFlight.current=false;
      setSaving(null);
    }
  };

  const handleResetPassword = async () => {
    if (!resetUser || resetInFlight.current || resetSaved) return;
    const failed = passwordRules(resetPassword).find(r => !r.ok);
    if (failed) { setResetError(`Protocolo falhou: Necessita de ${failed.msg.toLowerCase()}.`); return; }
    
    resetInFlight.current = true;
    try {
      setResetLoading(true); setResetError(null);
      const res = await fetch("/api/super-admin/users/reset-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: resetUser.id, escolaId: resetUser.escola_id, password: resetPassword, mustChange: resetMustChange }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok || result?.ok !== true) throw new Error(result?.error || "Não foi possível definir a senha.");
      setResetSaved(true);
      workspace?.markChanged();
    } catch (e) {
      setResetError(e instanceof Error ? e.message : "Erro de sistema.");
    } finally { resetInFlight.current = false; setResetLoading(false); }
  };

  const handleResendInvite = async (u: Usuario) => {
    if (saving) return;
    try {
      setErro(null);
      setSaving(u.id);
      const res = await fetch("/api/super-admin/users/resend-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: u.id, mode: "recovery" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true || json?.emailStatus?.ok !== true) {
        throw new Error(json?.error || "Falha ao solicitar o link.");
      }
      success(`Link solicitado para ${u.email}.`, "Pedido aceite pelo serviço de autenticação. A entrega ainda não está confirmada.");
    } catch (e) {
      const message = e instanceof Error ? e.message : "Erro ao solicitar o link.";
      setErro(message);
      notifyError(message);
    } finally {
      setSaving(null);
    }
  };

  const filteredUsers = usuarios.filter(u =>
    (statusFilter === 'all' || (statusFilter === 'suspended' ? u.ativo === false : u.ativo === true)) &&
    (u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (u.nome && u.nome.toLowerCase().includes(searchTerm.toLowerCase())))
  );

  return (
    <div className="min-h-full bg-background text-foreground font-sora selection:bg-amber/20">

      <div hidden={Boolean(workspace && resetUser)}>
      {/* ── Top Bar ── */}
      <header className="border-b border-border bg-background">
        <div className="min-w-0 flex flex-wrap items-center justify-between gap-3 py-3">
          {!workspace && <DashboardHeader title="Utilizadores" />}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-auto">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input 
                type="text" 
                placeholder="Procurar utilizador..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full sm:w-64 pl-9 pr-4 py-2 rounded-xl text-xs font-geist bg-muted border border-border text-foreground focus:outline-none focus:border-ring focus:ring-4 focus:ring-ring/20 transition-all shadow-sm"
              />
            </div>
            <select aria-label="Estado do acesso" value={statusFilter} onChange={e=>setStatusFilter(e.target.value as typeof statusFilter)} className={inputCls+" w-auto"}>
              <option value="all">Todos</option>
              <option value="active">Activos</option>
              <option value="suspended">Suspensos</option>
            </select>
            <Link
              href="/super-admin/usuarios/novo"
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-klasse-gold hover:brightness-95 text-klasse-gold-900 text-xs font-bold transition-all shadow-sm"
            >
              <Plus className="w-4 h-4" />
              Novo utilizador
            </Link>
          </div>
        </div>
      </header>

      {/* ── Main Content ── */}
      <div className="min-w-0 py-4">
        
        {erro && (
          <div role="alert" className="mb-6 flex items-center gap-3 p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-foreground text-sm font-geist">
            <Shield className="w-5 h-5 flex-shrink-0" />
            <p>{erro}</p>
          </div>
        )}

        {/* ── Tabela Principal ── */}
        <div className="bg-card rounded-xl border border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-muted border-b border-border">
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Utilizador</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Acesso Global</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Tenant (Escola)</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight">Último acesso</th>
                  <th className="py-4 px-6 text-xs font-bold text-muted-foreground uppercase tracking-tight text-right">Comandos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-geist text-sm">
                
                {loading && Array.from({ length: 5 }).map((_, i) => <SkeletonRow key={i} />)}
                
                {!loading && filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-16 text-center text-muted-foreground">
                      Nenhum utilizador encontrado no ecossistema.
                    </td>
                  </tr>
                )}

                {!loading && filteredUsers.map((u) => {
                  const isEditing = editingId === u.id;
                  const isSaving  = saving === u.id;

                  return (
                    <tr key={u.id} className="hover:bg-muted/80 transition-colors group">
                      
                      {/* Identidade */}
                      <td className="py-4 px-6">
                        {isEditing ? (
                          <div className="space-y-2">
                            <input type="text" value={editForm.nome || ""} onChange={e => setEditForm({...editForm, nome: e.target.value})} className={inputCls} placeholder="Nome" />
                            <input type="email" value={editForm.email || ""} onChange={e => setEditForm({...editForm, email: e.target.value})} className={inputCls} placeholder="Email" />
                          </div>
                        ) : (
                          <div>
                            <p className="font-semibold text-foreground">{u.nome || "S/ Nome Registado"}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{u.email}</p>
                            {u.ativo === false && <span className="inline-flex mt-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">Suspenso</span>}
                          </div>
                        )}
                      </td>

                      {/* Acesso Global */}
                      <td className="py-4 px-6">
                        {isEditing ? (
                          editForm.escola_id ? (
                            <div className="space-y-1">
                              <RoleBadge role={mapPapelToRole(editForm.papel_escola) || "user"} />
                              <p className="text-xs text-muted-foreground uppercase tracking-wider">Derivado do papel da escola</p>
                            </div>
                          ) : (
                            <select
                              value={editForm.role || ""}
                              onChange={e => setEditForm({ ...editForm, role: e.target.value })}
                              className={inputCls}
                            >
                              <option value="user">User Normal</option>
                              <option value="admin">Admin</option>
                              <option value="financeiro">Financeiro</option>
                              <option value="secretaria_financeiro">Secretário + Financeiro</option>
                              <option value="admin_financeiro">Admin + Financeiro</option>
                              <option value="global_admin">Global Admin</option>
                              <option value="super_admin">Super Admin (Perigoso)</option>
                            </select>
                          )
                        ) : (
                          <RoleBadge role={u.role} />
                        )}
                      </td>

                      {/* Tenant / Escola */}
                      <td className="py-4 px-6">
                        {isEditing ? (
                          <div className="space-y-2">
                            <select
                              value={editForm.escola_id || ""}
                              onChange={e => setEditForm({ ...editForm, escola_id: e.target.value })}
                              className={inputCls}
                            >
                              <option value="">— Órfão (Sem Escola) —</option>
                              {escolas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
                            </select>
                            <select
                              value={editForm.papel_escola || ""}
                              onChange={e =>
                                setEditForm({
                                  ...editForm,
                                  papel_escola: e.target.value,
                                  role: editForm.escola_id ? mapPapelToRole(e.target.value) : editForm.role,
                                })
                              }
                              className={inputCls}
                            >
                              <option value="">— Papel (Escola) —</option>
                              {PAPEL_OPTIONS.map((papel) => (
                                <option key={papel} value={papel}>
                                  {PAPEL_LABEL[papel] ?? papel}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <p className="text-foreground font-medium">{u.escola_nome || <span className="text-muted-foreground italic">Sem Tenant</span>}</p>
                            <p className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">{PAPEL_LABEL[u.papel_escola ?? ""] ?? "N/A"}</p>
                          </div>
                        )}
                      </td>

                      {/* Último Acesso */}
                      <td className="py-4 px-6">
                        <div>
                          <p className="text-foreground font-medium">{formatLastAccess(u.last_access)}</p>
                          <p className="text-xs text-muted-foreground uppercase tracking-wider mt-0.5">
                            {u.last_access_location || u.last_access_ip || "Sem localização"}
                          </p>
                        </div>
                      </td>

                      {/* Comandos */}
                      <td className="py-4 px-6 text-right">
                        {isEditing ? (
                          <div className="flex justify-end gap-2">
                            <button onClick={() => setEditingId(null)} disabled={isSaving} className="px-4 py-2 rounded-xl bg-card border border-border text-foreground/80 text-xs font-semibold hover:bg-muted transition-colors shadow-sm">
                              Cancelar
                            </button>
                            <button onClick={() => handleSave(u.id)} disabled={isSaving} className="flex items-center gap-1 px-4 py-2 rounded-xl bg-amber text-amber-900 text-xs font-bold hover:brightness-95 transition-colors shadow-sm disabled:opacity-50">
                              <Check className="w-3 h-3" /> {isSaving ? "A gravar..." : "Guardar"}
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap justify-end gap-2">
                            {u.ativo !== false && <>
                            <button onClick={() => handleEdit(u)} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-amber hover:bg-muted transition-all shadow-sm inline-flex items-center gap-2" title="Editar Perfil">
                              <Pencil className="w-4 h-4" />
                              <span className="hidden md:inline text-xs font-semibold">Editar</span>
                            </button>
                            <button onClick={() => { setResetUser(u); setResetPassword(""); setResetError(null); setResetSaved(false); setResetMustChange(true); }} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-all shadow-sm inline-flex items-center gap-2" title="Forçar Nova Senha">
                              <Filter className="w-4 h-4" />
                              <span className="hidden md:inline text-xs font-semibold">Reset</span>
                            </button>
                            <button onClick={() => handleResendInvite(u)} disabled={isSaving} className="px-3 py-2 rounded-xl bg-card border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-all shadow-sm disabled:opacity-50 inline-flex items-center gap-2" title="Enviar link para definir senha">
                              <Mail className="w-4 h-4" />
                              <span className="text-xs font-semibold">{isSaving ? "A solicitar..." : "Enviar link"}</span>
                            </button>
                            </>}
                            {u.manageable === true && typeof u.ativo === "boolean" && (
                              <button onClick={() => handleLifecycle(u)} disabled={Boolean(saving)||loading} className={`px-3 py-2 rounded-xl border border-border bg-card text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 ${u.ativo ? "text-destructive hover:bg-destructive/10" : "text-klasse-green hover:bg-muted"}`}>
                                {u.ativo ? <ShieldOff className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                                {u.ativo ? "Suspender" : "Reactivar"}
                              </button>
                            )}
                            {u.ativo === false && u.manageable !== true && <span className="text-xs text-muted-foreground">Gestão reservada</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      </div>
      {/* ── Modal Reset Senha (Isolado e Crítico) ── */}
      {resetUser && (
        <div className={workspace ? "flex justify-center py-4" : "fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"}>
          <div className="w-full max-w-sm bg-card border border-border rounded-xl shadow-sm overflow-hidden animate-in fade-in zoom-in-95 duration-200">
            
            <div className="p-5 border-b border-border flex justify-between items-center bg-muted/50">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Filter className="w-4 h-4 text-amber" />
                  Definir senha de acesso
                </h3>
                <p className="text-xs text-muted-foreground mt-1">{resetUser.email}</p>
              </div>
              <button disabled={resetLoading} onClick={closeReset} className="text-muted-foreground hover:text-foreground/80 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div>
                <label className="block text-xs font-semibold text-foreground/80 mb-2 uppercase tracking-wide">Nova senha</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    autoComplete="new-password"
                    readOnly={resetSaved || resetLoading}
                    onChange={e => setResetPassword(e.target.value)}
                    value={resetPassword}
                    className="flex-1 px-3 py-2 rounded-xl bg-muted border border-border text-foreground font-mono text-sm focus:outline-none"
                    placeholder="Escreva ou gere uma senha"
                  />
                  <button 
                    disabled={resetLoading || resetSaved}
                    onClick={() => setResetPassword(generateStrongPassword())}
                    className="px-4 rounded-xl bg-card border border-border text-foreground text-xs font-bold hover:bg-muted transition-colors shadow-sm"
                  >
                    Gerar
                  </button>
                </div>
              </div>

              {resetError && <p className="text-xs text-foreground bg-destructive/10 p-3 rounded-xl border border-destructive/20 font-medium">{resetError}</p>}

              <label className="flex items-center gap-3 p-3 rounded-xl bg-muted border border-border cursor-pointer hover:bg-muted transition-colors">
                <input 
                  type="checkbox" 
                  checked={resetMustChange}
                  disabled={resetLoading || resetSaved}
                  onChange={e => setResetMustChange(e.target.checked)}
                  className="w-4 h-4 rounded border-border bg-card text-foreground focus:ring-ring/20 accent-amber" 
                />
                <span className="text-xs text-foreground/80 font-medium">Exigir alteração no primeiro acesso após o reset</span>
              </label>

              {resetSaved && <p role="status" className="text-sm text-foreground">Senha definida. As sessões anteriores foram invalidadas. Guarde a senha e entregue-a por um canal seguro.</p>}
              <button 
                onClick={resetSaved ? closeReset : handleResetPassword} 
                disabled={!resetPassword || resetLoading}
                className="w-full py-3 rounded-xl bg-amber text-amber-900 text-sm font-bold hover:brightness-95 disabled:opacity-50 transition-all shadow-sm"
              >
                {resetLoading ? "A guardar..." : resetSaved ? "Concluir" : "Guardar senha"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
