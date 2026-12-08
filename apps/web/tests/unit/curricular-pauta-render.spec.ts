import { test } from "node:test";
import assert from "node:assert/strict";
import React, { createElement, type ReactElement } from "react";
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import { PautaGeralV1 } from "../../src/templates/pdf/ministerio/PautaGeralV1";
import { PautaAnualV1 } from "../../src/templates/pdf/ministerio/PautaAnualV1";
import type { PautaGeralPayload } from "../../src/lib/pedagogico/pauta-geral-types";
import type { PautaAnualPayload } from "../../src/lib/pedagogico/pauta-anual-types";

test("existing official templates render synthetic non-attending cells", async()=>{
 // Standalone tsx uses classic JSX; Next compiles the same templates itself.
 Object.assign(globalThis,{React});
 const metadata={provincia:"Benguela",escola:"Escola Sintética",anoLectivo:"2026/2027",turma:"10 A",curso:"Curso A",classe:"10",turno:"Manhã",trimestre:"I",emissao:"05/12/2026",diretorTurma:"",subDirector:"",diretorGeral:"",local:"Benguela"};
 const disciplinas=[{id:"a",nome:"Inglês"},{id:"b",nome:"Francês"}];
 const common={aluno_id:"synthetic",numero:1,nome:"Aluno Sintético",idade:15,sexo:"M"};
 const gp:PautaGeralPayload={metadata,disciplinas,alunos:[{...common,disciplinas:{a:{mac:14,npt:16,mt:15},b:{mac:"NF",npt:"NF",mt:"NF"}},obs:""}]};
 const ap:PautaAnualPayload={metadata,disciplinas,alunos:[{...common,disciplinas:{a:{mt1:14,mt2:15,mt3:16,mfd:15},b:{mt1:"NF",mt2:"NF",mt3:"NF",mfd:"NF"}},resultado_final:"APROVADO"}]};
 const docs=[createElement(PautaGeralV1,gp),createElement(PautaAnualV1,ap)];
 for(const doc of docs){
   const bytes=await renderToBuffer(doc as unknown as ReactElement<DocumentProps>);
   assert.ok(bytes.length>800);
   assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
 }
});
