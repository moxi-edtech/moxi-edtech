import React from "react";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { RodapeDocumento } from "../RodapeDocumento";
import { CabecalhoDocumento } from "../CabecalhoDocumento";

type QuadroHorarioPdfProps = {
  escola: string;
  provinciaCodigo?: string | null;
  municipioCodigo?: string | null;
  curso: string;
  classe: string;
  turma: string;
  turno: string;
  sala?: string | null;
  anoLetivo?: number | null;
  dias: string[];
  tempos: string[];
  grid: string[][];
  generatedAt: string;
};

// ─── TOKENS KLASSE MAPEADOS PARA PDF ──────────────────────────────────────────
const COLORS = {
  primary: "#1F6B3B", // Verde Brand
  gold: "#E3B23C",    // Dourado Accent
  slate950: "#020617",
  slate700: "#334155",
  slate500: "#64748b",
  slate200: "#e2e8f0",
  slate50: "#f8fafc",
  white: "#ffffff",
};

const styles = StyleSheet.create({
  page: {
    padding: 32,
    paddingBottom: 46,
    fontSize: 9,
    fontFamily: "Helvetica",
    backgroundColor: COLORS.white,
  },
  // ─── TABELA DE HORÁRIOS ───
  table: {
    borderWidth: 1,
    borderColor: COLORS.primary, // Borda externa com a cor da marca
    borderRadius: 4,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.slate200,
  },
  rowEven: {
    backgroundColor: COLORS.slate50, // Zebrado para legibilidade
  },
  // Cabeçalho da Tabela
  headerRow: {
    flexDirection: "row",
    backgroundColor: COLORS.primary,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.gold, // Linha dourada a separar o cabeçalho
  },
  headerCell: {
    color: COLORS.white,
    paddingVertical: 8,
    paddingHorizontal: 4,
    fontSize: 9,
    fontWeight: "bold",
    textAlign: "center",
    textTransform: "uppercase",
    flexGrow: 1,
    flexBasis: 0,
    borderRightWidth: 1,
    borderRightColor: "rgba(255, 255, 255, 0.2)", // Separador subtil
  },
  // Células de Dados
  cell: {
    paddingVertical: 8,
    paddingHorizontal: 4,
    fontSize: 8,
    color: COLORS.slate700,
    textAlign: "center",
    flexGrow: 1,
    flexBasis: 0,
    borderRightWidth: 1,
    borderRightColor: COLORS.slate200,
    justifyContent: "center",
  },
  cellTime: {
    minWidth: 70,
    flexGrow: 0,
    flexBasis: 70,
    fontWeight: "bold",
    color: COLORS.slate950,
    backgroundColor: COLORS.slate50,
  },
  cellNoBorder: {
    borderRightWidth: 0,
  },
});

export function QuadroHorarioPdf({
  escola,
  provinciaCodigo,
  municipioCodigo,
  curso,
  classe,
  turma,
  turno,
  sala,
  anoLetivo,
  dias,
  tempos,
  grid,
  generatedAt,
}: QuadroHorarioPdfProps) {
  return (
    <Document>
      <Page size="A4" orientation="landscape" style={styles.page}>
        
        <CabecalhoDocumento
          tutela="ministerio"
          provinciaCodigo={provinciaCodigo}
          municipioCodigo={municipioCodigo}
          escola={escola}
          documento="Quadro de Horários"
          natureza="oficial"
          contexto={[
            { rotulo: "Ano lectivo", valor: anoLetivo },
            { rotulo: "Curso", valor: curso },
            { rotulo: "Classe", valor: classe },
            { rotulo: "Turma", valor: turma },
            { rotulo: "Turno", valor: turno },
            { rotulo: "Sala", valor: sala },
          ]}
        />

        {/* Tabela Principal */}
        <View style={styles.table}>
          {/* Cabeçalho da Tabela */}
          <View style={styles.headerRow}>
            <Text style={[styles.headerCell, styles.cellTime]}>Tempo</Text>
            {dias.map((dia, idx) => (
              <Text 
                key={dia} 
                style={[styles.headerCell, idx === dias.length - 1 ? styles.cellNoBorder : {}]}
              >
                {dia}
              </Text>
            ))}
          </View>

          {/* Corpo da Tabela (com Zebrado) */}
          {tempos.map((tempo, index) => {
            const isEven = index % 2 === 0;
            const isLastRow = index === tempos.length - 1;

            return (
              <View 
                key={tempo} 
                style={[
                  styles.row, 
                  isEven ? styles.rowEven : {}, 
                  isLastRow ? { borderBottomWidth: 0 } : {}
                ]}
              >
                <Text style={[styles.cell, styles.cellTime]}>{tempo}</Text>
                {grid[index]?.map((valor, colIndex) => {
                  const isLastCol = colIndex === dias.length - 1;
                  return (
                    <Text 
                      key={`${tempo}-${colIndex}`} 
                      style={[styles.cell, isLastCol ? styles.cellNoBorder : {}]}
                    >
                      {valor || "-"}
                    </Text>
                  );
                })}
              </View>
            );
          })}
        </View>

        <RodapeDocumento
          escola={escola}
          documento="Quadro de Horários"
          natureza="oficial"
          emissao={generatedAt}
        />

      </Page>
    </Document>
  );
}