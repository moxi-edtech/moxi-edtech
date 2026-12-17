"use client";
import { useState,useEffect } from "react";
import {useRouter} from "next/navigation";
import {Pencil} from "lucide-react";
import TeacherProfileEditDialog from "./TeacherProfileEditDialog";
import TeacherProfileAccessActions from "./TeacherProfileAccessActions";
import {loadTeacherRegistrationCatalogue} from "@/lib/professores/teacher-registration-catalogue";
import {
  ProfCard,
  ProfDetailDrawer,
  type Professor,
} from "@/components/professores/TeacherDirectoryPresentation";
import type { readAcademicTeachers } from "@/lib/professores/academic-read";
type Item = Awaited<ReturnType<typeof readAcademicTeachers>>["items"][number];
/** Same canonical card, drawer and workload form as the institutional directory.
 * SQL supplies only the academic projection; this adapter never fetches RH data. */
export default function AcademicTeacherCards({
  schoolId,
  items,
  canManageWorkload = false,
  canManageProfile = false,
}: {
  schoolId: string;
  items: Item[];
  canManageWorkload?: boolean;
  canManageProfile?: boolean;
}) {
  const router=useRouter();
  const [editId,setEditId]=useState<string|null>(null);
  const [editRevision,setEditRevision]=useState(0);
  const [edit,setEdit]=useState<{id:string;teacher:Professor;credentials:boolean;catalogue:{id:string;nome:string}[]}|null>(null);
  const [accessBusy,setAccessBusy]=useState(false);
  const [editError,setEditError]=useState("");
  const [message,setMessage]=useState("");
  useEffect(()=>{
    if(!editId || !canManageProfile)return;
    const controller=new AbortController();
    setEdit(null);setEditError("");
    Promise.all([fetch("/api/escolas/"+schoolId+"/professores/"+editId+"/update",{cache:"no-store",signal:controller.signal}).then(async r=>{
      const json=await r.json();
      if(!r.ok || !json.ok || json.teacher?.user_id!==editId)throw new Error(json.error||"Não foi possível consultar o cadastro.");
      return json;
    }),loadTeacherRegistrationCatalogue(schoolId,controller.signal)]).then(([json,catalogue])=>{
      if(!controller.signal.aborted)setEdit({id:editId,teacher:json.teacher,credentials:json.credentials_allowed===true,catalogue});
    }).catch(e=>{if(!controller.signal.aborted)setEditError(e instanceof Error?e.message:"Não foi possível consultar o cadastro.");});
    return()=>controller.abort();
  },[editId,editRevision,schoolId,canManageProfile]);
  const closeEdit=()=>{setEditId(null);setEdit(null);setEditError("");};
  const [updated, setUpdated] = useState<Record<string, Partial<Professor>>>(
    {},
  );
  const [selected, setSelected] = useState<string | null>(null);
  const rows: Professor[] = items.map((item) => ({
    user_id: item.user_id,
    nome: item.nome_completo ?? item.nome ?? "Professor",
    email: "",
    last_login: null,
    teacher_id: item.teacher_id,
    habilitacoes: item.habilitacoes,
    area_formacao: item.area_formacao,
    turnos_disponiveis:
      item.turnos_disponiveis as Professor["turnos_disponiveis"],
    carga_horaria_maxima: item.carga_horaria_maxima,
    carga_lectiva_limite_minutos: item.carga_lectiva_limite_minutos,
    ...updated[item.user_id],
  }));
  const target = rows.find((row) => row.user_id === selected);
  return (
    <>
      {message&&<p role="status" className="rounded-xl border border-border p-3 text-sm">{message}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((prof) => (
          <div key={prof.user_id} className="space-y-2"><ProfCard
            prof={prof}
            academicOnly
            onView={() => setSelected(prof.user_id)}
            onEdit={() => {}}
            onResend={() => {}}
            onReset={() => {}}
          />
          {canManageProfile&&<button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-medium" onClick={()=>{setEditId(prof.user_id);setMessage("");}}><Pencil size={16}/>Editar perfil</button>}
          </div>
        ))}
      </div>
      {canManageProfile && editId && (edit?.id===editId?
        <TeacherProfileEditDialog key={schoolId+":"+editId} escolaId={schoolId} editTarget={edit.teacher} disciplinasCatalogo={edit.catalogue} emailWritable={edit.credentials} accessBusy={accessBusy}
          accessActions={<TeacherProfileAccessActions schoolId={schoolId} profileId={editId} email={edit.teacher.email} allowed={edit.credentials} onBusyChange={setAccessBusy}/>}
          onClose={closeEdit} onSaved={(result,success)=>{setMessage(result);closeEdit();if(success)setUpdated({});router.refresh();}}/>:
        <div role="status" className="rounded-xl border border-border p-4 text-sm">{editError||"A carregar cadastro…"} {editError&&<button className="underline" onClick={()=>setEditRevision(v=>v+1)}>Tentar novamente</button>} <button className="underline" onClick={closeEdit}>Cancelar</button></div>)}
      {target && (
        <ProfDetailDrawer
          key={schoolId + ":" + target.user_id}
          escolaId={schoolId}
          prof={target}
          academicOnly
          canManageWorkload={canManageWorkload}
          pendenciasState={undefined}
          onClose={() => setSelected(null)}
          onEdit={() => {}}
          onWorkloadSaved={(config) =>
            setUpdated((previous) => ({
              ...previous,
              [target.user_id]: {
                carga_horaria_maxima:
                  config.unidade === "tempos"
                    ? config.limite
                    : target.carga_horaria_maxima,
                carga_lectiva_limite_minutos:
                  config.unidade === "minutos" ? config.limite : null,
                carga_lectiva_minutos: config.minutos_atribuidos,
                carga_horaria_real: config.tempos_atribuidos,
              },
            }))
          }
        />
      )}
    </>
  );
}
