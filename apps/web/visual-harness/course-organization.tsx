import React from "react";
import {createRoot} from "react-dom/client";
import AcademicClassOrganization from "../src/components/institutional-access/AcademicClassOrganization";
import "../src/app/globals.css";
import "./fixture.css";

const school="00000000-0000-4000-8000-000000000001";
const student="00000000-0000-4000-8000-000000000002";
const year="00000000-0000-4000-8000-000000000003";
createRoot(document.getElementById("root")!).render(
 <main className="mx-auto max-w-3xl p-4">
  <h1>Ficha académica de teste</h1>
  <AcademicClassOrganization schoolId={school} studentId={student} academicYearId={year} onChanged={()=>{}}/>
 </main>
);
