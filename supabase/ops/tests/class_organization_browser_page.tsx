"use client";
// CI-only component mount. Never installed in the product tree or deployed.
// Real application components issue real same-origin API requests.
import { useEffect, useState } from "react";
import AcademicClassOrganization from "@/components/institutional-access/AcademicClassOrganization";
import TransferForm from "@/components/secretaria/TransferForm";
import { ClassOrganizationHistory } from "@/components/aluno/ClassOrganizationHistory";

export default function ClassOrganizationBrowserFixture(){
 const [search,setSearch]=useState("");
 useEffect(()=>setSearch(window.location.search),[]);
 const query=new URLSearchParams(search);
 const school=query.get("school")??"", student=query.get("student")??"", year=query.get("year")??"";
 const source=query.get("source")??"", matricula=query.get("matricula")??"";
 const legacy=query.get("mode")==="legacy", batch=query.get("mode")==="batch";
 const [done,setDone]=useState(false);
 if(!school||!year)return null;
 return <main className="mx-auto max-w-3xl p-4">
  <h1>Organização académica QA</h1>
  {legacy ? <>
   {!done?<TransferForm matriculaId={matricula} currentTurmaId={source} anoLetivo={2026} anoLetivoId={year}
     legacyAcademicScope={{schoolId:school,studentId:student}} onSuccess={()=>setDone(true)}/>:<p role="status">Matrícula actualizada.</p>}
   <ClassOrganizationHistory schoolId={school} studentId={student} yearId={year} refreshKey={done?1:0}/>
  </> : <AcademicClassOrganization schoolId={school} studentId={batch?undefined:student} academicYearId={year}
   source={batch?{id:source,name:"Origem QA",yearId:year}:undefined} onChanged={()=>setDone(true)}/>}
 </main>
}
