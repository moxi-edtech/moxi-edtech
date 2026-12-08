"use client";

import { useEffect, useState, use, useRef } from "react";
import { isSchoolOperational } from "@/lib/setupStateContract";
import { getOperationalBlockerLink } from "@/lib/setupStateClient";
import Image from "next/image";
import SchoolIntakeForm from "@/components/onboarding/SchoolIntakeForm";
import {useMessageInbox} from "@/components/onboarding/useMessageInbox";
import {unreadLabel} from "@/lib/crm/message-inbox";
import Link from "next/link";
import { AlertCircle, ArrowRight, Check, CheckCircle2, ChevronDown, Clock, FileText, Headset, History, Mail, MessageSquare, RefreshCw, Send, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { commercialPlans, formatCommercialKz, readCommercialTerms, type CommercialTerms } from "@/lib/crm/onboarding-commercial-terms";
import { documentCategories, documentState, latestByCategory, schoolProgress, stepLabel, uploadableSteps, uploadCategory, type DocumentCategory, type SchoolStep, type SchoolUpload } from "@/lib/crm/school-tracking";

type RequestData = { id:string; escola_nome:string; escola_id?:string|null; status:string; tracking_token:string };
const panel="rounded-xl border border-border bg-card p-4 sm:p-6";
const secondary="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-50";
const primary="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-klasse-gold-900 hover:brightness-95 disabled:opacity-50";
const field="min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20";
function dateLabel(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("pt-AO",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Luanda"}).format(d):"";}
function Status({state}:{state:ReturnType<typeof documentState>}) {
 const label={missing:"Por enviar",approved:"Validado",received:"Recebido",correction:"Corrigir"}[state];
 const tone=state==="approved"?"text-emerald-700 dark:text-emerald-300 bg-emerald-500/10":state==="correction"?"text-rose-700 dark:text-rose-300 bg-rose-500/10":state==="received"?"text-amber-700 dark:text-amber-300 bg-amber-500/10":"text-muted-foreground bg-muted";
 return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>{state==="approved"?<CheckCircle2 size={14}/>:state==="correction"?<AlertCircle size={14}/>:null}{label}</span>;
}
function Section({title,icon:Icon,children,sectionId,initialOpen=false,unread=0}:{title:string;icon:typeof FileText;children:React.ReactNode;sectionId?:string;initialOpen?:boolean;unread?:number}) {
 return <details id={sectionId} open={initialOpen||undefined} className="group rounded-xl border border-border bg-card scroll-mt-24"><summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-4 text-sm font-semibold text-foreground marker:hidden [&::-webkit-details-marker]:hidden"><Icon size={20} className="shrink-0 text-klasse-green dark:text-klasse-green-300"/><span className="min-w-0 flex-1">{title}</span>{unread>0&&<span aria-label={unreadLabel(unread)} className="rounded-full bg-klasse-gold px-2 py-1 text-xs font-semibold text-klasse-gold-900">{unread}</span>}<ChevronDown size={18} className="text-muted-foreground transition-transform group-open:rotate-180"/></summary><div className="border-t border-border p-4 sm:p-5">{children}</div></details>;
}
function mapSetupActionKeyToWizardStep(actionKey?: string | null) {
  switch (actionKey) {
    case "CONFIGURE_ANO_LETIVO":
    case "CONFIGURE_PERIODOS":
      return 1;
    case "CONFIGURE_AVALIACAO":
      return 2;
    case "APPLY_PRESET":
    case "PUBLISH_CURRICULO":
      return 3;
    case "RUN_VALIDATION":
    case "GENERATE_TURMAS":
      return 5;
    default:
      return 1;
  }
}

const validateSingleRow = (rowData: any, isAlunos: boolean, headers: string[]): Record<string, string> => {
  const rowErrors: Record<string, string> = {};
  
  if (!rowData["NOME_COMPLETO"]) {
    rowErrors["NOME_COMPLETO"] = "Nome é obrigatório.";
  }

  const gen = String(rowData["GENERO"] || "").toUpperCase().trim();
  if (!gen) {
    rowErrors["GENERO"] = "Gênero é obrigatório.";
  } else if (gen !== "M" && gen !== "F") {
    rowErrors["GENERO"] = "M ou F.";
  }

  const dataNasc = String(rowData["DATA_NASCIMENTO"] || "").trim();
  if (!dataNasc) {
    rowErrors["DATA_NASCIMENTO"] = "Data de nascimento é obrigatória.";
  } else {
    const dateRegex = /^(\d{2}\/\d{2}\/\d{4})|(\d{4}-\d{2}-\d{2})|(\d{5})$/;
    if (!dateRegex.test(dataNasc)) {
      rowErrors["DATA_NASCIMENTO"] = "Formato inválido.";
    }
  }

  if (isAlunos) {
    if (!rowData["TURMA_CODIGO"]) {
      rowErrors["TURMA_CODIGO"] = "Código da turma é obrigatório.";
    }

    const emailEncarregado = rowData["EMAIL_ENCARREGADO"];
    if (emailEncarregado) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(emailEncarregado)) {
        rowErrors["EMAIL_ENCARREGADO"] = "E-mail inválido.";
      }
    }
  } else {
    const email = rowData["EMAIL"];
    if (!email) {
      rowErrors["EMAIL"] = "E-mail é obrigatório.";
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) {
        rowErrors["EMAIL"] = "E-mail inválido.";
      }
    }
  }
  
  return rowErrors;
};

const convertToCsvFile = (headers: string[], rows: any[], fileName: string): File => {
  const csvLines: string[] = [];
  
  // Header line
  csvLines.push(headers.join(","));
  
  // Data lines
  rows.forEach(row => {
    const line = headers.map(h => {
      const cell = row[h] === null || row[h] === undefined ? "" : String(row[h]).trim();
      if (cell.includes(",") || cell.includes("\"") || cell.includes("\n")) {
        return `"${cell.replace(/"/g, '""')}"`;
      }
      return cell;
    }).join(",");
    csvLines.push(line);
  });
  
  const csvContent = csvLines.join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const baseName = fileName.replace(/\.[^/.]+$/, "");
  return new File([blob], `${baseName}_corrigido.csv`, { type: "text/csv" });
};

export default function OnboardingAcompanharPage({params}:{params:Promise<{token:string}>}) {
 const {token}=use(params);
 const [correctionCount,setCorrectionCount]=useState(0),[intakeRefresh,setIntakeRefresh]=useState(0);
 const [loading,setLoading]=useState(true),[refreshing,setRefreshing]=useState(false),[loadError,setLoadError]=useState("");
 const [request,setRequest]=useState<RequestData|null>(null),[steps,setSteps]=useState<SchoolStep[]>([]),[uploads,setUploads]=useState<SchoolUpload[]>([]);
 const [commercialTerms,setCommercialTerms]=useState<CommercialTerms|null>(null);
 const [operationalReadiness,setOperationalReadiness]=useState<any>(null),[setupHandoff,setSetupHandoff]=useState<any>(null);
 const [newDoubtText,setNewDoubtText]=useState(""),[senderName,setSenderName]=useState(""),[submittingDoubt,setSubmittingDoubt]=useState(false);
 const [selectedStep,setSelectedStep]=useState(""),[categoria,setCategoria]=useState<DocumentCategory>("alunos"),[checkModel,setCheckModel]=useState(false);
 const [selectedFile,setSelectedFile]=useState<File|null>(null),[uploading,setUploading]=useState(false),[uploadOpen,setUploadOpen]=useState(false);
 const [validationErrors,setValidationErrors]=useState<string[]>([]),[stagedRows,setStagedRows]=useState<any[]>([]),[invalidRows,setInvalidRows]=useState<any[]>([]);
 const [isEditingErrors,setIsEditingErrors]=useState(false),[isAlunosStaged,setIsAlunosStaged]=useState(true),[stagedHeaders,setStagedHeaders]=useState<string[]>([]),[ignoredRowsCount,setIgnoredRowsCount]=useState(0);
 const inbox=useMessageInbox(`/api/onboarding/acompanhar/${encodeURIComponent(token)}/messages`,!!request&&request.status!=="cancelado",60_000);
 const helpMessages=inbox.data?.messages??[],unreadMessages=inbox.data?.unread??0;
 const openMessages=()=>{const el=document.getElementById("ajuda") as HTMLDetailsElement|null;if(el){el.open=true;el.scrollIntoView({block:"start",behavior:"smooth"});}void inbox.refresh();};
 const uploadRef=useRef<HTMLElement>(null);
 const loadGeneration=useRef(0);
 const allowedSteps=uploadableSteps(request?.status??"",steps);
 const loadData=async(silent=false)=>{
  const generation=++loadGeneration.current;setRefreshing(true);setLoadError("");
  let inaccessible=false;
  try {
   const response=await fetch(`/api/onboarding/acompanhar/${encodeURIComponent(token)}`,{cache:"no-store"});
   inaccessible=[401,403,404].includes(response.status);
   const data=await response.json();
   if(!response.ok||!data.ok||!data.request)throw new Error(response.status===404?"O link de acompanhamento não está disponível.":"Não foi possível actualizar. Tente novamente.");
   if(generation!==loadGeneration.current)return;
   setRequest(data.request);setSteps(Array.isArray(data.steps)?data.steps:[]);setUploads(Array.isArray(data.uploads)?data.uploads:[]);
   setCommercialTerms(readCommercialTerms(data.condicoes));
   setOperationalReadiness(data.operational_readiness??null);setSetupHandoff(data.setup_handoff??null);
   const choices=uploadableSteps(data.request.status,Array.isArray(data.steps)?data.steps:[]);
   setSelectedStep(current=>choices.some(x=>x.step_code===current)?current:choices.find(x=>x.step_code==="planilhas")?.step_code??choices[0]?.step_code??"");
  }catch(e){if(generation===loadGeneration.current){setLoadError(e instanceof Error?e.message:"Não foi possível carregar o pedido.");if(!silent||inaccessible){setRequest(null);setUploads([]);setCommercialTerms(null);}}}
  finally{if(generation===loadGeneration.current){setLoading(false);setRefreshing(false);}}
 };
 useEffect(()=>{setCorrectionCount(0);setLoading(true);setUploadOpen(false);setSelectedFile(null);setIsEditingErrors(false);void loadData();return()=>{loadGeneration.current++;};},[token]);
 const refreshRef=useRef<()=>void>(()=>{});
 refreshRef.current=()=>{if(document.visibilityState==="visible"&&!loading&&!refreshing&&!uploading&&!uploadOpen&&!submittingDoubt&&!newDoubtText.trim()&&request&&request.status!=="cancelado")void loadData(true);};
 useEffect(()=>{const refresh=()=>refreshRef.current();window.addEventListener("focus",refresh);window.addEventListener("pageshow",refresh);document.addEventListener("visibilitychange",refresh);const timer=window.setInterval(refresh,60_000);return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refresh);window.clearInterval(timer);};},[token]);
 const startUpload=(category:DocumentCategory,stepCode="planilhas")=>{
  if(uploading||!allowedSteps.some(s=>s.step_code===stepCode))return;
  setSelectedStep(stepCode);setCategoria(category);setCheckModel(false);setSelectedFile(null);setValidationErrors([]);setInvalidRows([]);setStagedRows([]);setIsEditingErrors(false);setUploadOpen(true);
  requestAnimationFrame(()=>uploadRef.current?.scrollIntoView({block:"start",behavior:"smooth"}));
 };
 const handleFileChange=(e:React.ChangeEvent<HTMLInputElement>)=>{
  const file=e.target.files?.[0];setValidationErrors([]);setIsEditingErrors(false);
  if(!file){setSelectedFile(null);return;}
  if(file.size===0||file.size>4*1024*1024){setValidationErrors(["Escolha um ficheiro válido até 4 MB."]);setSelectedFile(null);e.target.value="";return;}
  setSelectedFile(file);
 };
 const handleDoubtSubmit=async(e:React.FormEvent)=>{
  e.preventDefault();if(submittingDoubt||senderName.trim().length<2||newDoubtText.trim().length<2||request?.status==="cancelado")return;
  setSubmittingDoubt(true);
  try{
   const response=await fetch(`/api/onboarding/acompanhar/${encodeURIComponent(token)}/help`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sender_name:senderName.trim(),message:newDoubtText.trim(),step_code:null})});
   const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||"Não foi possível enviar a mensagem.");
   setNewDoubtText("");void inbox.refresh(true);toast.success("Mensagem enviada à equipa KLASSE.");
  }catch(e){toast.error(e instanceof Error?e.message:"Não foi possível enviar.");}finally{setSubmittingDoubt(false);}
 };
  const validateSpreadsheet = async (file: File): Promise<{
    errors: string[];
    isAlunos: boolean;
    headers: string[];
    allRows: any[];
    invalidRows: any[];
    ignoredRowsCount: number;
  }> => {
    const parseLine = (line: string, delim: string): string[] => {
      const result: string[] = [];
      let current = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === delim && !inQuotes) {
          result.push(current.trim());
          current = "";
        } else {
          current += char;
        }
      }
      result.push(current.trim());
      return result;
    };

    const validateRows = (rows: string[][]): {
      errors: string[];
      isAlunos: boolean;
      headers: string[];
      allRows: any[];
      invalidRows: any[];
      ignoredRowsCount: number;
    } => {
      if (rows.length === 0) return { errors: ["O arquivo está vazio."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount: 0 };

      // Verificar se a primeira linha contem a assinatura do template KLASSE
      let headerRowIndex = 0;
      const firstCell = String(rows[0]?.[0] || "");
      if (firstCell.includes("KLASSE") && (firstCell.includes("Modelo de Importação") || firstCell.includes("Importação") || firstCell.includes("Mapa de Atribuições"))) {
        headerRowIndex = 3; // Linha 4 (0-indexed: 3)
      }
      let ignoredRowsCount = headerRowIndex;

      if (rows.length <= headerRowIndex) {
        return { errors: ["O arquivo não contém cabeçalho ou dados."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount };
      }

      const normalizeHeader = (h: string) => {
        return String(h || "")
          .trim()
          .toUpperCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/\*/g, "")
          .replace(/\s+/g, "_");
      };

      const HEADER_ALIASES: Record<string, string> = {
        "NOME": "NOME_COMPLETO",
        "DATA_DE_NASCIMENTO": "DATA_NASCIMENTO",
        "BI": "BI_NUMERO",
        "HABILITACOES": "HABILITACOES",
        "TELEFONE": "TELEFONE",
        "EMAIL": "EMAIL",
        "GENERO": "GENERO",
        "SEXO": "GENERO"
      };

      const rawHeaders = rows[headerRowIndex].map((header) => normalizeHeader(String(header || "")));
      const headers = rawHeaders.map(h => HEADER_ALIASES[h] || h);
      const errors: string[] = [];

      const isAlunos = headers.includes("NUMERO_PROCESSO") || headers.includes("NOME_ENCARREGADO") || headers.includes("TURMA_CODIGO");
      const isProfessores = headers.includes("HABILITACOES") || headers.includes("VINCULO_CONTRATUAL") || headers.includes("TIPO_VINCULO");

      if (!isAlunos && !isProfessores) {
        return { errors: ["O cabeçalho do arquivo não corresponde aos modelos oficiais de Alunos ou Professores. Use o modelo sugerido abaixo ou ajuste os nomes das colunas."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount };
      }

      const required = isAlunos
        ? ["NOME_COMPLETO", "NUMERO_PROCESSO", "GENERO", "DATA_NASCIMENTO", "TURMA_CODIGO"]
        : ["NOME_COMPLETO", "GENERO", "DATA_NASCIMENTO", "TELEFONE", "EMAIL", "HABILITACOES"];

      const missing = required.filter((col) => !headers.includes(col));
      if (missing.length > 0) {
        return { errors: [`Cabeçalho de ${isAlunos ? "Alunos" : "Professores"} inválido. Colunas em falta: ${missing.join(", ")}`], isAlunos, headers, allRows: [], invalidRows: [], ignoredRowsCount };
      }

      const allRows: any[] = [];
      const invalidRows: any[] = [];

      for (let idx = headerRowIndex + 1; idx < rows.length; idx++) {
        const cols = rows[idx].map((item) => String(item ?? "").trim());
        if (cols.length === 0 || cols.every((col) => !col)) {
          ignoredRowsCount += 1;
          continue;
        }

        const rowNum = idx + 1;

        const rowData: Record<string, string> = {};
        headers.forEach((header, headerIndex) => {
          rowData[header] = cols[headerIndex] || "";
        });

        const rowErrors = validateSingleRow(rowData, isAlunos, headers);
        const stagedRow: any = {
          ...rowData,
          _rowNum: rowNum
        };

        if (Object.keys(rowErrors).length > 0) {
          stagedRow._errors = rowErrors;
          invalidRows.push(stagedRow);
          Object.values(rowErrors).forEach(err => {
            errors.push(`Linha ${rowNum}: ${err}`);
          });
        }
        allRows.push(stagedRow);
      }

      return {
        errors,
        isAlunos,
        headers,
        allRows,
        invalidRows,
        ignoredRowsCount,
      };
    };

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith(".xlsx") || lowerName.endsWith(".xls")) {
      try {
        const [{ read, utils }, buffer] = await Promise.all([
          import("xlsx"),
          file.arrayBuffer(),
        ]);
        const workbook = read(buffer, { type: "array" });
        const targetSheetName = workbook.SheetNames.find(n => n === "Importacao_Alunos" || n === "Lista_Professores") || workbook.SheetNames[0];
        const sheet = workbook.Sheets[targetSheetName];
        if (!sheet) {
          return { errors: ["Não foi possível ler as planilhas do arquivo Excel."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount: 0 };
        }
        const rows = utils.sheet_to_json<(string | number | null)[]>(sheet, {
          header: 1,
          raw: false,
          defval: "",
        }).map((row) => row.map((cell) => String(cell ?? "")));
        return validateRows(rows);
      } catch (error) {
        console.error(error);
        return { errors: ["Erro ao ler o arquivo Excel. Tente novamente ou use o modelo CSV oficial."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount: 0 };
      }
    }

    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (lines.length === 0) {
          resolve({ errors: ["O arquivo está vazio."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount: 0 });
          return;
        }

        let delimiter = ",";
        if (lines[0].includes(";")) delimiter = ";";
        const rows = lines.map((line) => parseLine(line, delimiter));
        resolve(validateRows(rows));
      };
      reader.onerror = () => resolve({ errors: ["Erro ao ler o arquivo CSV."], isAlunos: true, headers: [], allRows: [], invalidRows: [], ignoredRowsCount: 0 });
      reader.readAsText(file);
    });
  };

  const handleCellChange = (index: number, field: string, value: string) => {
    setInvalidRows(prev => prev.map((row, idx) => {
      if (idx === index) {
        const nextRow = { ...row, [field]: value };
        if (nextRow._errors?.[field]) {
          const nextErrors = { ...nextRow._errors };
          delete nextErrors[field];
          nextRow._errors = nextErrors;
        }
        return nextRow;
      }
      return row;
    }));
  };

  const handleRevalidateAndUpload = async () => {
    if (uploading || !selectedStep || invalidRows.length === 0 || stagedRows.length === 0) return;
    setUploading(true);
    
    const newInvalidRows: any[] = [];
    const newErrors: string[] = [];
    
    invalidRows.forEach(row => {
      const rowErrors = validateSingleRow(row, isAlunosStaged, stagedHeaders);
      if (Object.keys(rowErrors).length > 0) {
        newInvalidRows.push({
          ...row,
          _errors: rowErrors
        });
        Object.values(rowErrors).forEach(err => {
          newErrors.push(`Linha ${row._rowNum}: ${err}`);
        });
      }
    });
    
    if (newInvalidRows.length > 0) {
      setInvalidRows(newInvalidRows);
      setValidationErrors(newErrors.slice(0, 10));
      setUploading(false);
      toast.error("Ainda restam erros de validação nas linhas corrigidas.");
      return;
    }
    
    const rowMap = new Map<number, any>(invalidRows.map(r => [r._rowNum, r]));
    const finalRows = stagedRows.map(row => {
      const corrected = rowMap.get(row._rowNum);
      if (corrected) {
        const { _errors, _rowNum, ...cleanRow } = corrected;
        return { ...row, ...cleanRow };
      }
      return row;
    });
    
    const cleanedFile = convertToCsvFile(stagedHeaders, finalRows, selectedFile?.name || "planilha_onboarding.csv");
    
    const formData = new FormData();
    formData.append("file", cleanedFile);
    formData.append("step_code", selectedStep);
    formData.append("created_by", "escola");
    formData.append("categoria", selectedStep === "planilhas" ? categoria : "outros");
    
    try {
      const response = await fetch(`/api/onboarding/${token}/upload`, {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Erro ao realizar upload");
      }

      toast.success("Documento enviado. A equipa KLASSE fará a revisão.");
      setUploadOpen(false);
      setSelectedFile(null);
      setStagedRows([]);
      setInvalidRows([]);
      setIsEditingErrors(false);
      setValidationErrors([]);
      
      const fileInput = document.getElementById("fileInput") as HTMLInputElement;
      if (fileInput) fileInput.value = "";
      
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Erro no upload");
    } finally {
      setUploading(false);
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || !selectedStep || !selectedFile || !allowedSteps.some(step=>step.step_code===selectedStep)) {
      toast.warning("Selecione um arquivo e a etapa correspondente.");
      return;
    }

    setUploading(true);
    setValidationErrors([]);

    if (selectedStep === "planilhas" && checkModel) {
      const nameLower = selectedFile.name.toLowerCase();
      if (nameLower.endsWith(".csv") || nameLower.endsWith(".xlsx") || nameLower.endsWith(".xls")) {
        const result = await validateSpreadsheet(selectedFile);
        if (result.errors.length > 0) {
          setStagedRows(result.allRows);
          setInvalidRows(result.invalidRows);
          setStagedHeaders(result.headers);
          setIsAlunosStaged(result.isAlunos);
          setIgnoredRowsCount(result.ignoredRowsCount);
          setIsEditingErrors(result.invalidRows.length > 0);
          
          setValidationErrors(result.errors.slice(0, 10)); // Exibir apenas os 10 primeiros erros na UI
          setUploading(false);
          toast.error("O arquivo contém erros de formatação. Corrija-os no painel interativo abaixo.");
          return;
        }
      }
    }

    const formData = new FormData();
    formData.append("file", selectedFile);
    formData.append("step_code", selectedStep);
    formData.append("created_by", "escola");
    formData.append("categoria", selectedStep === "planilhas" ? categoria : "outros");

    try {
      const response = await fetch(`/api/onboarding/${token}/upload`, {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Erro ao realizar upload");
      }

      toast.success("Documento enviado. Aguarde a conferência da equipa KLASSE.");
      setUploadOpen(false);
      setSelectedFile(null);
      
      // Reset file input
      const fileInput = document.getElementById("fileInput") as HTMLInputElement;
      if (fileInput) fileInput.value = "";
      
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Erro no upload");
    } finally {
      setUploading(false);
    }
  };

 if(loading)return <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground"><div role="status" className="flex items-center gap-3 text-sm"><RefreshCw size={20} className="animate-spin text-klasse-green dark:text-klasse-green-300"/> A carregar o pedido…</div></main>;
 if(!request)return <main className="flex min-h-screen items-center justify-center bg-background p-4"><div className={`${panel} w-full max-w-md space-y-4 text-center`}><AlertCircle className="mx-auto text-rose-600" size={28}/><h1 className="text-xl font-semibold">Não foi possível abrir o pedido</h1><p className="text-sm text-muted-foreground">{loadError}</p><button className={primary} onClick={()=>void loadData()} disabled={refreshing}><RefreshCw size={16}/> Tentar novamente</button><div><Link href="/onboarding" className="text-sm font-medium text-klasse-green dark:text-klasse-green-300">Novo pedido</Link></div></div></main>;
 const cancelled=request.status==="cancelado", active=request.status==="activo";
 const operational=isSchoolOperational(operationalReadiness);
 const progress=schoolProgress(request.status,steps,operational);
 const canUpload=allowedSteps.some(s=>s.step_code==="planilhas");
 const legalStep=allowedSteps.find(s=>s.step_code==="docs_legais");
 const schoolUploads=uploads.filter(u=>u.created_by!=="parceiro");
 const latestLegal=schoolUploads.filter(u=>u.step_code==="docs_legais").sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id))[0];
 const needsCorrection=schoolUploads.filter(u=>uploadCategory(u)!=="pagamentos" && documentState(u)==="correction" && (u.step_code==="docs_legais"?latestLegal?.id===u.id:uploadCategory(u)?latestByCategory(schoolUploads,uploadCategory(u)!)?.id===u.id:true));
 const nextStep=steps.find(s=>s.status!=="concluido");
 const setupFinished=setupHandoff?.onboarding_finalizado===true && setupHandoff?.needs_academic_setup===false;
 const setupHubHref=request.escola_id?(setupFinished?`/escola/${request.escola_id}/admin/configuracoes/sistema`:`/escola/${request.escola_id}/admin/configuracoes?source=public-onboarding&setup=wizard&step=${mapSetupActionKeyToWizardStep(setupHandoff?.next_action?.key)}`):"";
 const stagedValidCount=Math.max(0,stagedRows.length-invalidRows.length);
 const stagedBlockingCount=invalidRows.filter(row=>Object.keys(row._errors??{}).length>0).length;
 return <div className="min-h-screen bg-background font-sans text-foreground">
  <header className="sticky top-0 z-20 border-b border-border bg-background">
   <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
    <div className="flex items-center gap-2"><Image src="/logo-klasse-ui.png" alt="" width={32} height={32} className="h-8 w-8 object-contain"/><span className="text-lg font-bold tracking-tight text-klasse-green dark:text-klasse-green-300">KLASSE</span></div>
    <div className="flex items-center gap-2"><button aria-label="Actualizar acompanhamento" disabled={refreshing||uploading} onClick={()=>{setIntakeRefresh(v=>v+1);void loadData();void inbox.refresh();}} className={secondary}><RefreshCw size={16} className={refreshing?"animate-spin":""}/><span className="hidden sm:inline">Actualizar</span></button>{!cancelled&&<button type="button" className={secondary} onClick={openMessages}><Headset size={16}/> Ajuda{unreadMessages>0&&<span aria-label={unreadLabel(unreadMessages)} className="rounded-full bg-klasse-gold px-2 py-1 text-xs font-semibold text-klasse-gold-900">{unreadMessages}</span>}</button>}</div>
   </div>
  </header>
  <main className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
   <div className="space-y-1"><p className="text-sm text-muted-foreground">Implementação da escola</p><h1 className="break-words text-2xl font-bold text-klasse-green dark:text-klasse-green-300 sm:text-3xl">{request.escola_nome}</h1></div>
   {!cancelled&&unreadMessages>0&&<section role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-klasse-gold/40 bg-card p-4"><MessageSquare size={22} className="shrink-0 text-klasse-green"/><div className="min-w-0 flex-1"><p className="font-semibold">{unreadLabel(unreadMessages)}</p><p className="text-sm text-muted-foreground">A equipa KLASSE enviou uma mensagem.</p></div><button type="button" className={primary} onClick={openMessages}>Ler mensagens <ArrowRight size={16}/></button></section>}
   {!cancelled&&!active&&correctionCount>0&&<section role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4"><AlertCircle size={22} className="shrink-0 text-rose-700 dark:text-rose-300"/><div className="min-w-0 flex-1"><p className="font-semibold">{correctionCount===1?"Tem 1 informação por corrigir":`Tem ${correctionCount} informações por corrigir`}</p><p className="text-sm text-muted-foreground">Consulte o pedido da equipa KLASSE e reenvie os dados.</p></div><button type="button" className={primary} onClick={()=>document.getElementById("informacoes-implementacao")?.scrollIntoView({block:"start",behavior:"smooth"})}>Ver correcções <ArrowRight size={16}/></button></section>}
   {!cancelled&&!active&&needsCorrection.length>0&&<section role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 p-4"><AlertCircle size={22} className="shrink-0 text-rose-700 dark:text-rose-300"/><div className="min-w-0 flex-1"><p className="font-semibold">{needsCorrection.length===1?"Tem 1 documento por corrigir":`Tem ${needsCorrection.length} documentos por corrigir`}</p><p className="text-sm text-muted-foreground">Consulte o motivo e envie o documento corrigido.</p></div><button type="button" className={primary} onClick={()=>document.getElementById("documentos-implementacao")?.scrollIntoView({block:"start",behavior:"smooth"})}>Ver documentos <ArrowRight size={16}/></button></section>}
   <section className={`${panel} space-y-4`} aria-label="Progresso da implementação">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-base font-semibold sm:text-lg">{progress.title}</h2><p className="mt-1 text-sm text-muted-foreground">{cancelled?"Este pedido já não está em curso.":active?operational?"A sua escola pode começar a utilizar o KLASSE.":"Entre no portal da escola para continuar a preparação.":needsCorrection.length?"Existem documentos que precisam de correcção.":nextStep?.owner_type==="escola"?"Veja abaixo o que pode enviar.":"A equipa KLASSE está a acompanhar o pedido."}</p></div>{!cancelled&&progress.total>0&&<span className="shrink-0 text-xl font-bold text-klasse-green dark:text-klasse-green-300">{progress.percent}%</span>}</div>
    {!cancelled&&progress.total>0&&<><div role="progressbar" aria-label="Etapas concluídas" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-klasse-green" style={{width:`${progress.percent}%`}}/></div><p className="text-xs text-muted-foreground">{progress.completed} de {progress.total} etapas concluídas</p></>}
    {active&&setupHubHref&&<Link className={primary} href={operational?`/escola/${request.escola_id}/admin`:setupHubHref}>Entrar no portal da escola <ArrowRight size={16}/></Link>}
   </section>
   {!cancelled&&<div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-4">
     {["pendente","em_configuracao"].includes(request.status)&&<SchoolIntakeForm key={token} token={token} schoolName={request.escola_nome} onSaved={()=>void loadData(true)} onCorrectionCount={setCorrectionCount} refreshVersion={intakeRefresh}/>}
     <section id="documentos-implementacao" className={`${panel} scroll-mt-24 space-y-4`} aria-labelledby="documentos-heading">
      <div><h2 id="documentos-heading" className="text-lg font-semibold">O que precisamos de si</h2><p className="mt-1 text-sm text-muted-foreground">{canUpload?"Utilize os ficheiros que a sua escola já possui.":"Não há novos envios disponíveis neste momento."}</p></div>
      <div className="divide-y divide-border">
       {(canUpload||schoolUploads.some(u=>u.step_code==="planilhas"))&&documentCategories.map(cat=>{
        const upload=latestByCategory(schoolUploads,cat.id),state=documentState(upload);
        return <div key={cat.id} className="space-y-2 py-3"><div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
         <FileText size={19} className="shrink-0 text-muted-foreground"/><span className="min-w-0 flex-1 text-sm font-medium">{cat.label}{upload?.original_name&&<span className="block break-all text-xs font-normal text-muted-foreground">{upload.original_name}</span>}</span><Status state={state}/>
         {canUpload&&<button className={secondary} disabled={uploading} onClick={()=>startUpload(cat.id)}>{state==="correction"?"Corrigir":state==="missing"?"Enviar":"Adicionar"}</button>}
        </div>{state==="correction"&&upload?.rejection_reason&&<p className="whitespace-pre-wrap break-words rounded-xl border border-rose-500/30 bg-rose-500/5 p-2 text-sm text-foreground">{upload.rejection_reason}</p>}</div>;
       })}
       {(legalStep||latestLegal)&&<div className="space-y-2 py-3"><div className="flex flex-wrap items-center gap-3"><FileText size={19} className="shrink-0 text-muted-foreground"/><span className="min-w-0 flex-1 text-sm font-medium">Documentação legal{latestLegal?.original_name&&<span className="block break-all text-xs font-normal text-muted-foreground">{latestLegal.original_name}</span>}</span><Status state={documentState(latestLegal)}/>{legalStep&&<button className={secondary} disabled={uploading} onClick={()=>startUpload("outros","docs_legais")}>{documentState(latestLegal)==="correction"?"Corrigir":latestLegal?"Adicionar":"Enviar"}</button>}</div>{documentState(latestLegal)==="correction"&&latestLegal?.rejection_reason&&<p className="whitespace-pre-wrap break-words rounded-xl border border-rose-500/30 bg-rose-500/5 p-2 text-sm text-foreground">{latestLegal.rejection_reason}</p>}</div>}
      </div>
      {allowedSteps.length>0&&<button className={`${primary} w-full`} disabled={uploading} onClick={()=>startUpload(canUpload?"alunos":"outros",canUpload?"planilhas":"docs_legais")}><UploadCloud size={18}/> Enviar documentos</button>}
     </section>
     {uploadOpen&&!active&&allowedSteps.length>0&&<section ref={uploadRef} className={`${panel} min-w-0 scroll-mt-24 space-y-4`}>
      {isEditingErrors?(
              <div className="bg-card border border-rose-200 rounded-xl p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-rose-900 text-sm">Corrigir Linhas Inválidas</h3>
                    <p className="text-xs text-rose-500 leading-relaxed">
                      Detectamos dados inválidos. Edite as células abaixo para corrigir.
                    </p>
                  </div>
                  <button 
                    type="button"
                    onClick={() => {
                      setIsEditingErrors(false);
                      setUploadOpen(false);
                      setInvalidRows([]);
                      setStagedRows([]);
                      setValidationErrors([]);
                      setSelectedFile(null);
                      const fileInput = document.getElementById("fileInput") as HTMLInputElement;
                      if (fileInput) fileInput.value = "";
                    }}
                    className="text-xs font-semibold text-muted-foreground hover:text-foreground bg-none border-none cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>

                <div role="region" aria-label="Linhas a corrigir" tabIndex={0} className="overflow-x-auto max-h-[300px] border border-rose-100 rounded-xl">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-rose-50/50 sticky top-0 text-rose-900 text-xs font-bold uppercase tracking-wider border-b border-rose-100">
                      <tr>
                        <th className="p-2 w-12 text-center">Linha</th>
                        <th className="p-2 min-w-[150px]">Nome Completo</th>
                        <th className="p-2 w-16">Gênero</th>
                        <th className="p-2 w-28">Nascimento</th>
                        {isAlunosStaged ? (
                          <th className="p-2 w-24">Turma</th>
                        ) : (
                          <>
                            <th className="p-2 w-24">Telefone</th>
                            <th className="p-2 w-28">Email</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100 bg-card">
                      {invalidRows.map((row, rIdx) => (
                        <tr key={row._rowNum} className="hover:bg-rose-50/10">
                          <td className="p-2 text-center text-rose-700 font-mono font-bold bg-rose-50/20">{row._rowNum}</td>
                          
                          {/* Nome Completo */}
                          <td className="p-1">
                            <input 
                              type="text" 
                              value={row["NOME_COMPLETO"] || ""} 
                              onChange={(e) => handleCellChange(rIdx, "NOME_COMPLETO", e.target.value)}
                              className={`w-full px-1.5 py-1 border rounded text-xs outline-none ${row._errors?.["NOME_COMPLETO"] ? 'border-rose-400 bg-rose-50/70 focus:border-rose-600' : 'border-border focus:border-emerald-500'}`}
                              title={row._errors?.["NOME_COMPLETO"]}
                            />
                          </td>

                          {/* Gênero */}
                          <td className="p-1">
                            <select 
                              value={row["GENERO"] || ""} 
                              onChange={(e) => handleCellChange(rIdx, "GENERO", e.target.value)}
                              className={`w-full px-1 py-1 border rounded text-xs outline-none bg-card ${row._errors?.["GENERO"] ? 'border-rose-400 bg-rose-50/70 focus:border-rose-600' : 'border-border focus:border-emerald-500'}`}
                              title={row._errors?.["GENERO"]}
                            >
                              <option value="">Selecione</option>
                              <option value="M">M</option>
                              <option value="F">F</option>
                            </select>
                          </td>

                          {/* Data Nascimento */}
                          <td className="p-1">
                            <input 
                              type="text" 
                              value={row["DATA_NASCIMENTO"] || ""} 
                              onChange={(e) => handleCellChange(rIdx, "DATA_NASCIMENTO", e.target.value)}
                              className={`w-full px-1.5 py-1 border rounded text-xs outline-none ${row._errors?.["DATA_NASCIMENTO"] ? 'border-rose-400 bg-rose-50/70 focus:border-rose-600' : 'border-border focus:border-emerald-500'}`}
                              placeholder="DD/MM/AAAA"
                              title={row._errors?.["DATA_NASCIMENTO"]}
                            />
                          </td>

                          {isAlunosStaged ? (
                            /* Turma Código */
                            <td className="p-1">
                              <input 
                                type="text" 
                                value={row["TURMA_CODIGO"] || ""} 
                                onChange={(e) => handleCellChange(rIdx, "TURMA_CODIGO", e.target.value)}
                                className={`w-full px-1.5 py-1 border rounded text-xs outline-none ${row._errors?.["TURMA_CODIGO"] ? 'border-rose-400 bg-rose-50/70 focus:border-rose-600' : 'border-border focus:border-emerald-500'}`}
                                title={row._errors?.["TURMA_CODIGO"]}
                              />
                            </td>
                          ) : (
                            /* Professor: Telefone, Email */
                            <>
                              <td className="p-1">
                                <input 
                                  type="text" 
                                  value={row["TELEFONE"] || ""} 
                                  onChange={(e) => handleCellChange(rIdx, "TELEFONE", e.target.value)}
                                  className="w-full px-1.5 py-1 border border-border rounded text-xs outline-none focus:border-emerald-500"
                                />
                              </td>
                              <td className="p-1">
                                <input 
                                  type="text" 
                                  value={row["EMAIL"] || ""} 
                                  onChange={(e) => handleCellChange(rIdx, "EMAIL", e.target.value)}
                                  className={`w-full px-1.5 py-1 border rounded text-xs outline-none ${row._errors?.["EMAIL"] ? 'border-rose-400 bg-rose-50/70 focus:border-rose-600' : 'border-border focus:border-emerald-500'}`}
                                  title={row._errors?.["EMAIL"]}
                                />
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
	                </div>

	                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
	                  <div className="rounded-xl border border-border bg-muted p-3 text-center">
	                    <span className="block text-lg font-black text-foreground">{stagedRows.length}</span>
	                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Analisadas</span>
	                  </div>
	                  <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-center">
	                    <span className="block text-lg font-black text-emerald-700">{stagedValidCount}</span>
	                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-600">Válidas</span>
	                  </div>
	                  <div className="rounded-xl border border-amber-100 bg-amber-50 p-3 text-center">
	                    <span className="block text-lg font-black text-amber-700">{invalidRows.length}</span>
	                    <span className="text-xs font-bold uppercase tracking-wider text-amber-600">Corrigíveis</span>
	                  </div>
	                  <div className="rounded-xl border border-rose-100 bg-rose-50 p-3 text-center">
	                    <span className="block text-lg font-black text-rose-700">{stagedBlockingCount}</span>
	                    <span className="text-xs font-bold uppercase tracking-wider text-rose-600">Bloqueantes</span>
	                  </div>
	                </div>

	                <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-xs leading-relaxed text-blue-800">
	                  <span className="font-semibold">Linhas ignoradas automaticamente:</span> {ignoredRowsCount}. O portal desconsidera linhas vazias e, nos templates oficiais, também ignora as linhas superiores de instrução antes do cabeçalho real.
	                </div>

	                {validationErrors.length > 0 && (
                  <div className="rounded-xl border border-rose-200 bg-rose-500/5 p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-rose-700 font-bold text-xs">
                      <AlertCircle size={12} />
                      <span>Mensagens de erro:</span>
                    </div>
                    <ul className="list-disc pl-3 text-xs text-rose-600 font-medium space-y-0.5 max-h-[80px] overflow-y-auto font-mono">
                      {validationErrors.map((err, idx) => (
                        <li key={idx}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleRevalidateAndUpload}
                  disabled={uploading}
                  className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs uppercase tracking-wider py-2.5 rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed border-none shadow-sm transition-all"
                >
                  {uploading ? (
                    <>
                      <RefreshCw size={12} className="animate-spin" />
                      ENVIANDO...
                    </>
                  ) : (
                    <>
                      <Check size={12} />
                      REVALIDAR E ENVIAR
                    </>
                  )}
                </button>
              </div>

      ):<form onSubmit={handleUpload} className="space-y-4"><div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">Enviar documento</h2><button type="button" disabled={uploading} className={secondary} onClick={()=>{setUploadOpen(false);setSelectedFile(null);}}>Cancelar</button></div>
      {allowedSteps.length>1&&<label className="block space-y-1 text-sm font-medium">Etapa<select disabled={uploading} className={field} value={selectedStep} onChange={e=>{setSelectedStep(e.target.value);setCheckModel(false);}}>{allowedSteps.map(s=><option key={s.id} value={s.step_code}>{stepLabel(s.step_code)}</option>)}</select></label>}
      {selectedStep==="planilhas"&&<label className="block space-y-1 text-sm font-medium">Tipo de documento<select className={field} disabled={uploading} value={categoria} onChange={e=>{setCategoria(e.target.value as DocumentCategory);setCheckModel(false);}}>{documentCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>}
      <label className="relative flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 p-4 text-center focus-within:ring-4 focus-within:ring-klasse-gold/20"><input type="file" id="fileInput" accept=".csv,.xlsx,.xls,.doc,.docx,.pdf,.jpg,.jpeg,.png,.webp" disabled={uploading} onChange={handleFileChange} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Escolher ficheiro"/><UploadCloud size={26} className="text-klasse-green dark:text-klasse-green-300"/><span className="max-w-full break-all text-sm font-semibold">{selectedFile?.name||"Escolher ficheiro"}</span><span className="text-xs text-muted-foreground">Excel, CSV, Word, PDF ou imagem · até 4 MB</span></label>
      {selectedStep==="planilhas"&&categoria==="alunos"&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" disabled={uploading} checked={checkModel} onChange={e=>setCheckModel(e.target.checked)} className="mt-1"/> Conferir campos do modelo KLASSE (opcional)</label>}
      {validationErrors.length>0&&<div role="alert" className="space-y-1 text-sm text-rose-700 dark:text-rose-300">{validationErrors.map((err,i)=><p key={i}>{err}</p>)}</div>}
      <button className={`${primary} w-full`} disabled={uploading||!selectedFile||!selectedStep} type="submit">{uploading?<RefreshCw size={16} className="animate-spin"/>:<UploadCloud size={16}/>} {uploading?"A enviar…":"Enviar ficheiro"}</button></form>}
     </section>}
     <Section title="Documentos enviados" icon={History} initialOpen={schoolUploads.length>0}>
      {schoolUploads.length===0?<p className="text-sm text-muted-foreground">Ainda não foram enviados documentos.</p>:<div className="divide-y divide-border">{schoolUploads.map(upload=>{const cat=documentCategories.find(c=>c.id===uploadCategory(upload));return <div key={upload.id} className="space-y-2 py-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="break-words text-sm font-medium">{upload.original_name||cat?.label||(uploadCategory(upload)==="pagamentos"?"Histórico de pagamentos":stepLabel(upload.step_code))}</p><p className="text-xs text-muted-foreground">{dateLabel(upload.created_at)}</p></div><Status state={documentState(upload)}/></div>{upload.rejection_reason&&documentState(upload)==="correction"&&<p className="text-sm text-rose-700 dark:text-rose-300">{upload.rejection_reason}</p>}</div>;})}</div>}
     </Section>
    </div>
    <aside className="min-w-0 space-y-4">
     {commercialTerms&&request.tracking_token===token.trim().toUpperCase()&&<Section title="Condições comerciais" icon={FileText} initialOpen><dl className="grid grid-cols-2 gap-4 text-sm"><div><dt className="text-muted-foreground">Plano</dt><dd className="font-semibold">{commercialPlans[commercialTerms.plano]}</dd></div><div><dt className="text-muted-foreground">Mensalidade</dt><dd className="font-semibold">{commercialTerms.mensalidade_kz?formatCommercialKz(commercialTerms.mensalidade_kz):"Sem cobrança"}</dd></div><div><dt className="text-muted-foreground">Taxa de activação</dt><dd className="font-semibold">{commercialTerms.taxa_ativacao_kz?formatCommercialKz(commercialTerms.taxa_ativacao_kz):"Sem taxa"}</dd></div>{commercialTerms.calendario_contrato&&<><div><dt className="text-muted-foreground">Início do contrato</dt><dd className="font-semibold">{commercialTerms.calendario_contrato.inicio.split("-").reverse().join("/")}</dd></div><div><dt className="text-muted-foreground">Duração</dt><dd className="font-semibold">{commercialTerms.calendario_contrato.meses} meses</dd></div><div><dt className="text-muted-foreground">Primeiro vencimento</dt><dd className="font-semibold">{commercialTerms.calendario_contrato.primeiro_vencimento.split("-").reverse().join("/")}</dd></div></>}{commercialTerms.dias_teste>0&&<div><dt className="text-muted-foreground">Período de teste</dt><dd className="font-semibold">{commercialTerms.dias_teste} dias</dd></div>}</dl></Section>}
     <Section title="Etapas da implementação" icon={Clock}><div className="space-y-4">{steps.map(s=><div key={s.id} className="flex items-center gap-3">{s.status==="concluido"?<CheckCircle2 size={19} className="text-klasse-green dark:text-klasse-green-300"/>:<Clock size={19} className="text-muted-foreground"/>}<div className="min-w-0 flex-1"><p className="text-sm font-medium">{stepLabel(s.step_code)}</p><p className="text-xs text-muted-foreground">{s.status==="concluido"?"Concluído":s.status==="em_progresso"?"Em curso":"Por iniciar"} · {s.owner_type==="escola"?"Escola":"KLASSE"}</p></div></div>)}</div></Section>
     {active&&<Section title="Preparação da escola" icon={CheckCircle2}><p className="text-sm text-muted-foreground">{operational?"A escola está pronta.":operationalReadiness?.ok===true?"Operação por concluir.":"Estado operacional indisponível."}</p>{!operational&&Array.isArray(operationalReadiness?.blockers)&&<div className="mt-3 space-y-2">{operationalReadiness.blockers.map((blocker:any,index:number)=>{const action=getOperationalBlockerLink(request.escola_id,blocker);return <div key={`${blocker.code??"pendencia"}-${index}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2"><p className="text-sm">{blocker.title}</p>{action&&<Link href={action.href} className={secondary}>{action.label}<ArrowRight size={16}/></Link>}</div>})}</div>}{setupHubHref&&<Link className={`${secondary} mt-3`} href={setupHubHref}>Ver configurações <ArrowRight size={16}/></Link>}</Section>}
     {canUpload&&<Section title="Modelos opcionais" icon={FileText}><p className="mb-3 text-sm text-muted-foreground">Não é necessário adaptar os seus ficheiros ao nosso modelo.</p><a download className={secondary} href="/templates/KLASSE_Modelo_Importacao_Alunos_v1.xlsx"><FileText size={16}/> Modelo de alunos</a></Section>}
     <Section title="Falar com a equipa KLASSE" icon={MessageSquare} sectionId="ajuda" unread={unreadMessages}>
      <div className="mb-4 flex flex-wrap gap-2"><a className={secondary} href="https://wa.me/244944811150" target="_blank" rel="noreferrer"><MessageSquare size={16}/> WhatsApp</a><a className={secondary} href="mailto:onboarding@klasse.ao"><Mail size={16}/> E-mail</a></div>
      {inbox.error&&<p role="alert" className="mb-2 text-sm text-red-600">{inbox.error} <button type="button" className={secondary} onClick={()=>void inbox.refresh(true)}>Actualizar</button></p>}
      {unreadMessages>0&&<button type="button" className={secondary+" mb-3"} disabled={inbox.marking||!helpMessages.some(m=>m.unread)} onClick={()=>void inbox.markRead()}><Check size={16}/> Marcar como lidas</button>}
      <div aria-live="polite" className="mb-4 max-h-72 space-y-3 overflow-y-auto">{helpMessages.length===0?<p className="text-sm text-muted-foreground">Ainda não há mensagens.</p>:helpMessages.map(msg=><div key={msg.id} className={`rounded-xl border border-border p-3 ${msg.unread?"border-klasse-gold/50 bg-klasse-gold/5":msg.sender_type==="escola"?"bg-muted/40":"bg-card"}`}><p className="text-xs font-semibold text-muted-foreground">{msg.sender_type==="escola"?msg.sender_name:"Equipa KLASSE"} · {dateLabel(msg.created_at??"")}{msg.unread&&<span className="ml-2 font-semibold text-foreground">Nova</span>}</p><p className="mt-1 break-words whitespace-pre-wrap text-sm">{msg.message}</p></div>)}</div>
      <form onSubmit={handleDoubtSubmit} className="space-y-3"><label className="block space-y-1 text-sm font-medium">Nome e cargo<input className={field} value={senderName} maxLength={120} required onChange={e=>setSenderName(e.target.value)}/></label><label className="block space-y-1 text-sm font-medium">Mensagem<textarea className={field} rows={3} maxLength={4000} required value={newDoubtText} onChange={e=>setNewDoubtText(e.target.value)}/></label><button className={`${primary} w-full`} disabled={submittingDoubt||senderName.trim().length<2||newDoubtText.trim().length<2} type="submit"><Send size={16}/> {submittingDoubt?"A enviar…":"Enviar mensagem"}</button></form>
     </Section>
    </aside>
   </div>}
   <footer className="py-3 text-center text-xs text-muted-foreground">KLASSE · Implementação escolar</footer>
  </main>
 </div>;
}
