// apps/web/src/components/super-admin/escolas/SchoolRow.tsx
"use client"

import type { School, OnboardingProgress, EditForm } from "./types";
import { Check, CreditCard, Eye, Pencil, Power, Trash2, X } from "lucide-react";

type SchoolRowProps = {
  school: School;
  progress?: OnboardingProgress;
  editingId: string | number | null;
  editForm: EditForm;
  saving: string | number | null;
  onEdit: (school: School) => void;
  onSave: (schoolId: string | number) => void;
  onCancel: () => void;
  onInputChange: (field: keyof School, value: string) => void;
  onViewDetails: (schoolId: string | number) => void;
  onEnterPortal: (schoolId: string | number) => void;
  onSendBilling: (schoolId: string | number) => void;
  onSuspend: (school: School) => void;
  onDelete: (school: School) => void;
};

export function SchoolRow({
  school,
  progress,
  editingId,
  editForm,
  saving,
  onEdit,
  onSave,
  onCancel,
  onInputChange,
  onViewDetails,
  onEnterPortal,
  onSendBilling,
  onSuspend,
  onDelete,
}: SchoolRowProps) {
  const isEditing = String(editingId) === String(school.id);

  const calcSaude = () => {
    const lastAccess = school.lastAccess ? new Date(school.lastAccess).getTime() : null;
    const horasDesdeLogin = lastAccess ? (Date.now() - lastAccess) / 36e5 : 999;
    const onboardingStep = Number(progress?.last_step ?? 0);
    const onboardingScore = progress?.onboarding_finalizado ? 25 : Math.round(onboardingStep * 8);

    return (
      (school.students > 0 ? 25 : 0) +
      onboardingScore +
      (horasDesdeLogin < 48 ? 25 : horasDesdeLogin < 168 ? 12 : 0) +
      (String(school.status).toLowerCase() === "ativa" ? 25 : 0)
    );
  };

  const saude = calcSaude();

  const SaudeBar = ({ valor }: { valor: number }) => {
    const cor = valor >= 80 ? "bg-klasse-green" : valor >= 60 ? "bg-klasse-gold" : "bg-rose-500";
    return (
      <div className="flex items-center gap-3">
        <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden border border-border">
          <div className={`h-full rounded-full ${cor} transition-all duration-1000`} style={{ width: `${valor}%` }} />
        </div>
        <span className="text-xs font-semibold text-foreground">{valor}%</span>
      </div>
    );
  };

  const statusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'ativa') return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-tight bg-klasse-green/10 text-klasse-green dark:text-emerald-300 border border-klasse-green/20">Ativa</span>;
    if (s === 'suspensa') return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-tight bg-destructive/10 text-destructive border border-destructive/20">Suspensa</span>;
    return <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-tight bg-muted text-muted-foreground border border-border">Pendente</span>;
  };

  const renderReadonly = () => (
    <tr className="group transition-colors hover:bg-muted/50">
      <td className="py-5 px-6">
        <div>
          <div className="text-sm font-semibold text-foreground uppercase tracking-tight">{school.name}</div>
          <div className="text-xs font-bold text-muted-foreground uppercase tracking-tight">ID: {school.id.toString().substring(0, 8)}...</div>
        </div>
      </td>
      <td className="py-5 px-6">
        <div className="text-sm font-bold text-foreground">{school.responsavel || '—'}</div>
        <div className="text-xs font-medium text-muted-foreground">{school.email || '—'}</div>
      </td>
      <td className="py-5 px-6">
        <div className="text-xs font-bold text-foreground/80 uppercase tracking-tight">
          {school.city || school.state ? `${school.city || ''} / ${school.state || ''}` : '—'}
        </div>
      </td>
      <td className="py-5 px-6">{statusBadge(String(school.status))}</td>
      <td className="py-5 px-6"><SaudeBar valor={saude} /></td>
      <td className="py-5 px-6">
        <span className="text-xs font-semibold text-muted-foreground bg-muted border border-border px-2 py-0.5 rounded-full uppercase tracking-tight">
          {school.plan}
        </span>
      </td>
      <td className="py-5 px-6">
        <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
          <button 
            title="Ver Portal" 
            onClick={() => onEnterPortal(school.id)} 
            className="h-9 px-3 inline-flex items-center gap-2 rounded-xl text-muted-foreground hover:text-amber hover:bg-amber/10 transition-all"
          >
            <Eye size={16} />
            <span className="hidden md:inline text-xs font-semibold">Ver</span>
          </button>
          
          <button 
            title="Financeiro" 
            onClick={() => onSendBilling(school.id)} 
            className="h-9 px-3 inline-flex items-center gap-2 rounded-xl text-muted-foreground hover:text-amber hover:bg-amber/10 transition-all"
          >
            <CreditCard size={16} />
            <span className="hidden md:inline text-xs font-semibold">Financeiro</span>
          </button>
          
          <button 
            title="Editar Unidade" 
            onClick={() => onEdit(school)} 
            className="h-9 px-3 inline-flex items-center gap-2 rounded-xl text-muted-foreground hover:text-amber hover:bg-amber/10 transition-all"
          >
            <Pencil size={16} />
            <span className="hidden md:inline text-xs font-semibold">Editar</span>
          </button>
          
          <div className="w-px h-4 bg-muted mx-1" />

          <button 
            title={String(school.status).toLowerCase() === 'suspensa' ? 'Reactivar' : 'Suspender'} 
            onClick={() => onSuspend(school)} 
            className="h-9 px-3 inline-flex items-center gap-2 rounded-xl text-muted-foreground hover:text-amber hover:bg-amber/10 transition-all"
          >
            <Power size={16} />
            <span className="hidden md:inline text-xs font-semibold">{String(school.status).toLowerCase() === 'suspensa' ? 'Reativar' : 'Suspender'}</span>
          </button>
          
          <button 
            title="Remover Unidade" 
            onClick={() => onDelete(school)} 
            className="h-9 px-3 inline-flex items-center gap-2 rounded-xl text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all"
          >
            <Trash2 size={16} />
            <span className="hidden md:inline text-xs font-semibold">Remover</span>
          </button>
        </div>
      </td>
    </tr>
  );

  const valueOrForm = (field: keyof School, fallback: any) => {
    const v = (editForm as any)[field];
    return v === undefined || v === null ? fallback : v;
  };

  const inputCls = "h-9 border border-border bg-card rounded-xl px-3 text-xs font-bold text-foreground outline-none focus:border-amber focus:ring-4 focus:ring-amber/20 transition-all w-full";

  const renderEditing = () => (
    <tr className="bg-klasse-green/5">
      <td className="py-4 px-6" colSpan={2}>
        <div className="space-y-2">
          <input className={inputCls} placeholder="Nome da Unidade" value={String(valueOrForm('name', school.name))} onChange={(e) => onInputChange('name', e.target.value)} />
          <div className="flex gap-2">
            <input className={inputCls} placeholder="Responsável" value={String(valueOrForm('responsavel', school.responsavel || ''))} onChange={(e) => onInputChange('responsavel', e.target.value)} />
            <input className={inputCls} placeholder="Email" value={String(valueOrForm('email', school.email || ''))} onChange={(e) => onInputChange('email', e.target.value)} />
          </div>
        </div>
      </td>
      <td className="py-4 px-6">
        <div className="space-y-2">
          <input className={inputCls} placeholder="Cidade" value={String(valueOrForm('city', school.city || ''))} onChange={(e) => onInputChange('city', e.target.value)} />
          <input className={inputCls} placeholder="Estado" value={String(valueOrForm('state', school.state || ''))} onChange={(e) => onInputChange('state', e.target.value)} />
        </div>
      </td>
      <td className="py-4 px-6">
        <select className={inputCls} value={String(valueOrForm('status', school.status || 'ativa'))} onChange={(e) => onInputChange('status', e.target.value)}>
          <option value="ativa">Ativa</option>
          <option value="suspensa">Suspensa</option>
          <option value="pendente">Pendente</option>
        </select>
      </td>
      <td className="py-4 px-6" />
      <td className="py-4 px-6">
        <select className={inputCls} value={String(valueOrForm('plan', school.plan || 'Essencial'))} onChange={(e) => onInputChange('plan', e.target.value)}>
          <option value="Essencial">Essencial</option>
          <option value="Profissional">Profissional</option>
          <option value="Premium">Premium</option>
        </select>
      </td>
      <td className="py-4 px-6">
        <div className="flex gap-2">
          <button 
            disabled={String(saving) === String(school.id)} 
            onClick={() => onSave(school.id)}
            className="h-9 px-3 rounded-xl bg-amber text-white inline-flex items-center gap-2 hover:brightness-95 shadow-sm"
          >
            {String(saving) === String(school.id) ? <span className="animate-spin text-xs">...</span> : <Check size={16} />}
            <span className="hidden md:inline text-xs font-semibold">Guardar</span>
          </button>
          <button onClick={onCancel} className="h-9 px-3 rounded-xl border border-border bg-card text-muted-foreground inline-flex items-center gap-2 hover:bg-muted transition-colors">
            <X size={16} />
            <span className="hidden md:inline text-xs font-semibold">Cancelar</span>
          </button>
        </div>
      </td>
    </tr>
  );

  return isEditing ? renderEditing() : renderReadonly();
}
