"use client";

import { useState } from "react";
import { useDropzone } from "react-dropzone";
import { FileSpreadsheet, Upload } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { ConfirmarRepetidosModal, type MovimentoEmDuvida } from "@/components/financeiro/ConfirmarRepetidosModal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { ModalShell } from "@/components/ui/ModalShell";
import { Select } from "@/components/ui/Select";
import { resumoImportacao } from "@/lib/financeiro/resumo-importacao";

const BANCOS = ["BAI", "BFA", "BIC", "MBWay", "Multicaixa", "Outro"];

export function ImportarExtractoModal({ onClose, onImportado }: { onClose: () => void; onImportado: () => void }) {
  const { toast } = useToast();
  const [banco, setBanco] = useState("");
  const [conta, setConta] = useState("");
  const [ficheiro, setFicheiro] = useState<File | null>(null);
  const [aImportar, setAImportar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [duvidas, setDuvidas] = useState<{ estado: string; movimentos: MovimentoEmDuvida[] } | null>(null);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: ([aceite]) => {
      setFicheiro(aceite ?? null);
      setErro(aceite ? null : "Use um ficheiro CSV, XLS ou XLSX.");
    },
    accept: {
      "text/csv": [".csv"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
    },
    multiple: false,
    disabled: aImportar,
  });

  const importar = async (decisao?: { estado: string; novos: number[] }) => {
    if (!ficheiro || !banco || aImportar) return;
    setAImportar(true);
    setErro(null);
    try {
      const corpo = new FormData();
      corpo.append("file", ficheiro);
      corpo.append("banco", banco);
      if (conta.trim()) corpo.append("conta", conta.trim());
      if (decisao) corpo.append("decisao", JSON.stringify(decisao));
      const response = await fetch("/api/financeiro/conciliacao/upload", { method: "POST", body: corpo, cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 && Array.isArray(result.duvidas)) {
        setDuvidas({ estado: result.estado, movimentos: result.duvidas });
        return;
      }
      if (!response.ok || result.ok !== true) {
        setErro(response.status === 403 ? "Sem permissão para importar." : typeof result.error === "string" ? result.error : "Não foi possível importar o extracto.");
        return;
      }
      const { titulo, detalhe } = resumoImportacao(result);
      toast({ variant: result.linhasNaoLidas?.length ? "warning" : "success", title: titulo, message: detalhe, duration: 8000 });
      onImportado();
    } catch {
      setErro("Sem resposta do servidor. Tente de novo.");
    } finally {
      setAImportar(false);
    }
  };

  if (duvidas) {
    return (
      <ConfirmarRepetidosModal
        key={duvidas.estado}
        movimentos={duvidas.movimentos}
        aGuardar={aImportar}
        erro={erro}
        onClose={() => { setDuvidas(null); setErro(null); }}
        onConfirm={(novos) => void importar({ estado: duvidas.estado, novos })}
      />
    );
  }

  return (
    <ModalShell
      open
      title="Importar extracto"
      onClose={onClose}
      closeDisabled={aImportar}
      surfaceClassName="sm:max-w-xl"
      footer={
        <div className="flex justify-end">
          <Button type="button" onClick={() => void importar()} disabled={!ficheiro || !banco || aImportar}>
            {aImportar ? "A importar…" : "Importar"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Banco" value={banco} disabled={aImportar} onChange={(e) => setBanco(e.target.value)}>
            <option value="">Escolher banco</option>
            {BANCOS.map((nome) => <option key={nome} value={nome}>{nome}</option>)}
          </Select>
          <Input label="Conta (opcional)" value={conta} disabled={aImportar} onChange={(e) => setConta(e.target.value)} placeholder="Número da conta" />
        </div>
        <div
          {...getRootProps()}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-8 text-center outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 ${isDragActive ? "border-klasse-gold bg-klasse-gold/10" : "border-border hover:bg-muted"}`}
        >
          <input {...getInputProps({ "aria-label": "Ficheiro do extracto" })} />
          {ficheiro ? <FileSpreadsheet aria-hidden="true" className="h-8 w-8 text-foreground" /> : <Upload aria-hidden="true" className="h-8 w-8 text-muted-foreground" />}
          <span className="max-w-full truncate text-sm font-semibold text-foreground">{ficheiro ? ficheiro.name : "Arraste ou escolha o ficheiro"}</span>
          <span className="text-xs text-muted-foreground">{ficheiro ? "Trocar ficheiro" : "CSV, XLS ou XLSX"}</span>
        </div>
        {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      </div>
    </ModalShell>
  );
}
