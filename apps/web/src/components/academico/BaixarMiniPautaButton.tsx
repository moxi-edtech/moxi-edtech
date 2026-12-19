"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useOfficialDocs } from "@/hooks/useOfficialDocs";
import {
  buildMiniPautaPayload,
  miniPautaFilename,
  type DocumentoMiniPauta,
  type LinhaMiniPauta,
} from "@/lib/academico/mini-pauta-download";

/**
 * «Baixar mini-pauta» no ponto onde o utilizador já está, com
 * turma/disciplina/trimestre seleccionados e linhas já carregadas
 * pelo leitor autorizado. Mesmo gerador canónico do professor.
 * Desactivado com alterações por guardar: nunca descarrega notas
 * antigas como se fossem as actuais.
 */
export function BaixarMiniPautaButton({
  documento,
  turma,
  disciplina,
  trimestre,
  linhas,
  componentes,
  pesoPorTipo,
  mediaModo,
  notaCorte,
  disabled,
  disabledReason,
  carregarMtTrimestres,
}: {
  documento: DocumentoMiniPauta | null;
  turma: string;
  disciplina: string;
  trimestre: 1 | 2 | 3;
  linhas: LinhaMiniPauta[];
  componentes?: string[];
  pesoPorTipo?: Record<string, number> | null;
  mediaModo?: string | null;
  notaCorte?: number | null;
  disabled?: boolean;
  disabledReason?: string;
  /**
   * MT dos outros trimestres quando o leitor do ecrã só traz o
   * seleccionado (roster do Director Pedagógico). Sem isto, a MFD
   * só imprime onde o leitor já transporta `mt_trimestres`.
   */
  carregarMtTrimestres?: () => Promise<Map<string, Array<number | null>>>;
}) {
  const { gerarMiniPauta } = useOfficialDocs();
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const bloqueado = disabled || gerando || linhas.length === 0 || !turma || !disciplina;

  async function baixar() {
    if (bloqueado) return;
    setGerando(true);
    setErro(null);
    try {
      const mtTrimestres = carregarMtTrimestres ? await carregarMtTrimestres() : null;
      const payload = buildMiniPautaPayload({
        documento, turma, disciplina, trimestre,
        linhas: mtTrimestres
          ? linhas.map((linha) => ({ ...linha, mt_trimestres: mtTrimestres.get(linha.id) ?? linha.mt_trimestres ?? null }))
          : linhas,
        componentes, pesoPorTipo, mediaModo, notaCorte,
      });
      await gerarMiniPauta(payload, miniPautaFilename(turma, disciplina, trimestre));
    } catch {
      setErro("Não foi possível gerar a mini-pauta. Tente novamente.");
    } finally {
      setGerando(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => void baixar()}
        disabled={bloqueado}
        title={disabled && disabledReason ? disabledReason : undefined}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 text-sm font-semibold text-foreground disabled:opacity-50"
      >
        <Download size={16} aria-hidden />
        {gerando ? "A gerar PDF…" : "Baixar mini-pauta"}
      </button>
      {disabled && disabledReason ? (
        <span className="text-xs text-muted-foreground">{disabledReason}</span>
      ) : null}
      {erro ? <span role="alert" className="text-xs text-destructive">{erro}</span> : null}
    </span>
  );
}
