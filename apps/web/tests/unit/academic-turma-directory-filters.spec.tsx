import React from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import TurmaDirectoryFilters, { DEFAULT_FILTERS } from "../../src/components/secretaria/TurmaDirectoryFilters";

const noop = () => {};
const props = {
  filters: DEFAULT_FILTERS, onChange: noop, adminMode: true,
  cursos: [{ id: "humanas", nome: "Ciências Humanas" }],
  classes: [{ id: "c11", nome: "11.ª Classe", curso_id: "humanas" }],
  catalogLoading: false, catalogError: false, onRetryCatalog: noop, search: "", onSearch: noop,
};

test("both portals render the same core list controls and readable labels", () => {
  const general = renderToStaticMarkup(<TurmaDirectoryFilters {...props} viewMode="table" onViewModeChange={noop}/>);
  const pedagogical = renderToStaticMarkup(<TurmaDirectoryFilters {...props} academicOnly onSearchSubmit={noop}/>);
  for (const expected of [/aria-label="Pesquisar turma"/, /aria-label="Curso \/ Nível"/, /aria-label="Classe"/, /aria-label="Turno"/, /11.ª Classe — Ciências Humanas/]) {
    assert.match(general, expected);
    assert.match(pedagogical, expected);
  }
  assert.match(general, /Tabela/);
  assert.doesNotMatch(pedagogical, /Pagamentos|admissoes/);
  assert.match(pedagogical, /type="submit">Pesquisar/);
});
