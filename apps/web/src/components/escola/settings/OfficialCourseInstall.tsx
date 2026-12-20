"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { usePresetsCatalog } from "@/hooks/usePresetSubjects";
import { CURRICULUM_PRESETS_META } from "@/lib/academico/curriculum-presets";
import { fetchOfficialCoursePreview, installPedagogicalCourse, preparePedagogicalCourseInstall, PedagogicalCourseInstallError, type OfficialCoursePreview } from "@/lib/academico/pedagogical-course-install";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import CourseCreateModal from "./CourseCreateModal";
import type { CourseDraft } from "./StructureMarketplace";

type Props={schoolId:string;yearId:string;courses:readonly {id:string;nome:string;curriculum_key?:string|null;codigo?:string|null;course_code?:string|null}[];onRefresh:()=>Promise<void>;disabled?:boolean;onBusyChange?:(busy:boolean)=>void};
const keys=Object.keys(CURRICULUM_PRESETS_META);
const identity=(value?:string|null)=>(value??"").trim().toUpperCase();

function OfficialCourseInstallDialog({schoolId,yearId,courses,onRefresh,onClose,onBusyChange}:Props&{onClose:()=>void}){
  const {success}=useToast();
  const {catalogMap,loading:catalogLoading,error:catalogError}=usePresetsCatalog(keys);
  const [presetKey,setPresetKey]=useState("");
  const [preview,setPreview]=useState<OfficialCoursePreview|null>(null);
  const [classes,setClasses]=useState<string[]>([]);
  const [previewLoading,setPreviewLoading]=useState(false);
  const [installing,setInstalling]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [refreshRequired,setRefreshRequired]=useState(false);
  const [retry,setRetry]=useState(0);
  const lock=useRef(false);
  const presets=useMemo(()=>Object.values(catalogMap).filter(p=>p.courseCode).map(p=>({
    id:p.id,label:p.name,installed:courses.some(c=>c.curriculum_key===p.id||[c.codigo,c.course_code].some(code=>identity(code)!==""&&identity(code)===identity(p.courseCode))),
  })).sort((a,b)=>a.label.localeCompare(b.label,"pt")),[catalogMap,courses]);
  useEffect(()=>{
    if(!presetKey)return;
    const controller=new AbortController();
    setPreviewLoading(true);
    setError(null);
    void fetchOfficialCoursePreview(schoolId,presetKey,yearId,controller.signal).then(data=>{
      if(controller.signal.aborted)return;
      setPreview(data);setClasses([...data.classes]);
    }).catch(e=>{
      if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível consultar o catálogo.");
    }).finally(()=>{if(!controller.signal.aborted)setPreviewLoading(false);});
    return ()=>controller.abort();
  },[schoolId,yearId,presetKey,retry]);
  const choose=(key:string)=>{
    if(lock.current||refreshRequired)return;
    if(key&&!presets.some(p=>p.id===key&&!p.installed))return;
    setPreview(null);setClasses([]);setError(null);setPreviewLoading(Boolean(key));setPresetKey(key);
  };
  const refreshAndClose=async()=>{
    if(lock.current)return;
    lock.current=true;setInstalling(true);onBusyChange?.(true);
    try{await onRefresh();onClose();}
    catch{setError("Não foi possível actualizar a lista de cursos.");setRefreshRequired(true);}
    finally{lock.current=false;setInstalling(false);onBusyChange?.(false);}
  };
  const close=()=>{
    if(lock.current)return;
    if(refreshRequired){void refreshAndClose();return;}
    onClose();
  };
  const install=async()=>{
    if(lock.current||refreshRequired||!preview||preview.presetKey!==presetKey||preview.yearId!==yearId||!presets.some(p=>p.id===presetKey&&!p.installed))return;
    const payload=preparePedagogicalCourseInstall(preview,classes);
    if(!payload)return;
    lock.current=true;setInstalling(true);onBusyChange?.(true);setError(null);
    try{
      await installPedagogicalCourse(schoolId,payload);
      invalidateSetupStateCache(schoolId);
      success("Curso instalado","Currículo em rascunho e calendário MED associado.");
      try{await onRefresh();onClose();}
      catch{setError("Curso instalado. Actualize a lista antes de continuar.");setRefreshRequired(true);}
    }catch(e){
      setError(e instanceof Error?e.message:"Não foi possível confirmar a instalação.");
      setRefreshRequired(e instanceof PedagogicalCourseInstallError?e.refreshRequired:true);
    }finally{lock.current=false;setInstalling(false);onBusyChange?.(false);}
  };
  const draft:CourseDraft={label:preview?.label??"",classes,subjects:[],isCustom:false,baseKey:presetKey};
  return <CourseCreateModal draft={draft} allClasses={preview?.classes??[]} installing={installing} onClose={close}
    onChangeLabel={()=>undefined} onToggleClass={cls=>{if(lock.current||refreshRequired||!preview?.classes.includes(cls))return;setClasses(prev=>prev.includes(cls)?prev.filter(c=>c!==cls):preview.classes.filter(c=>c===cls||prev.includes(c)));}}
    onAddDisciplina={()=>undefined} onRemoveDisciplina={()=>undefined} onSave={()=>void install()}
    official={{presets,presetKey,onSelectPreset:choose,preview,loading:catalogLoading||previewLoading,error:catalogError?"Não foi possível carregar o catálogo. Feche e abra novamente.":error,refreshRequired,
      onRetry:()=>{if(lock.current||!presetKey)return;setPreview(null);setClasses([]);setError(null);setPreviewLoading(true);setRetry(n=>n+1);},
      onRefresh:()=>void refreshAndClose()}}/>;
}

export default function OfficialCourseInstall(props:Props){
  const [open,setOpen]=useState(false);
  return <>
    <Button type="button" tone="gold" className="min-h-11" disabled={props.disabled||open} onClick={()=>setOpen(true)}><Plus size={16}/> Instalar curso</Button>
    {open&&<OfficialCourseInstallDialog key={props.schoolId+":"+props.yearId} {...props} onClose={()=>setOpen(false)}/>}
  </>;
}
