"use client";

import { freePriceTransitions, isFreePriceTransition, parseServicePrice as parsePrice } from "@/lib/financeiro/service-price";
import { saveServicePrice } from "@/lib/financeiro/service-price-client";
import { ModalShell } from "@/components/ui/ModalShell";
import { useEffect, useState, useMemo, type MutableRefObject } from "react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import {
  getServicoCategoria,
  SERVICOS_ESCOLA_PADRAO,
} from "@/lib/secretaria/servicos-catalogo-padrao";
import { Search, Filter, Plus, Save, RefreshCw, CheckCircle2, Layers, Banknote, FileText, Check } from "lucide-react";

type ServicoItem = {
  id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  valor_base: number;
  ativo: boolean;
  pode_bloquear_por_debito?: boolean;
  exige_pagamento_antes_de_liberar?: boolean;
  aceita_pagamento_pendente?: boolean;
  exige_aprovacao?: boolean;
};

const DEFAULT_SERVICO: ServicoItem = {
  id: "",
  codigo: "",
  nome: "",
  descricao: "",
  valor_base: 0,
  ativo: true,
  pode_bloquear_por_debito: false,
  exige_pagamento_antes_de_liberar: false,
  aceita_pagamento_pendente: false,
  exige_aprovacao: false,
};

type CatalogType = "documento" | "servico";
type FilterPricing = "todos" | "com_preco" | "gratuito";

function formatarKwanza(valor: number): string {
  return new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 2 })
    .format(valor)
    .replace("AOA", "Kz");
}

export default function CatalogoTaxasClient({escolaId:escolaParam,closeGuardRef}:{escolaId:string;closeGuardRef?:MutableRefObject<(() => "busy" | "draft" | null) | null>}) {
  const { error, success } = useToast();
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogSaving, setCatalogSaving] = useState(false);
  const [catalogItems, setCatalogItems] = useState<ServicoItem[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogForm, setCatalogForm] = useState<ServicoItem>(DEFAULT_SERVICO);
  const [catalogType, setCatalogType] = useState<CatalogType>("servico");
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [priceSavingId, setPriceSavingId] = useState<string | null>(null);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [installingDefaults, setInstallingDefaults] = useState(false);

  // Search & Filter state for catalog
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"todas" | CatalogType>("todas");
  const [pricingFilter, setPricingFilter] = useState<FilterPricing>("todos");

  const buildPriceDrafts = (items: ServicoItem[]) =>
    items.reduce<Record<string, string>>((acc, item) => {
      acc[item.id] = String(Number(item.valor_base ?? 0));
      return acc;
    }, {});

  useEffect(() => {
    if (!escolaParam) return;
    void loadCatalog();
  }, [escolaParam]);

  const loadCatalog = async () => {
    if (!escolaParam) return;
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/servicos`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao carregar serviços");
      const items: ServicoItem[] = Array.isArray(json.items) ? json.items : [];
      setCatalogItems(items);
      setPriceDrafts(buildPriceDrafts(items));
    } catch (err) {
      setCatalogItems([]);
      setPriceDrafts({});
      setCatalogError(err instanceof Error ? err.message : "Erro ao carregar serviços");
    } finally {
      setCatalogLoading(false);
    }
  };

  const normalizeCodigo = (value: string) => value.replace(/\s+/g, "_").toUpperCase();
  const ensureDocumentoPrefix = (value: string) => {
    if (!value) return "DOC_";
    return value.startsWith("DOC_") ? value : `DOC_${value}`;
  };
  const inferCatalogType = (codigo: string): CatalogType =>
    getServicoCategoria(codigo) === "documento" ? "documento" : "servico";

  const sortedItems = useMemo(() => {
    return [...catalogItems].sort((a, b) => {
      const categoryOrder = inferCatalogType(a.codigo).localeCompare(inferCatalogType(b.codigo));
      if (categoryOrder !== 0) return categoryOrder;
      return a.nome.localeCompare(b.nome, "pt");
    });
  }, [catalogItems]);

  const filteredItems = useMemo(() => {
    return sortedItems.filter((item) => {
      const itemType = inferCatalogType(item.codigo);
      if (categoryFilter !== "todas" && itemType !== categoryFilter) return false;

      const valor = parsePrice(priceDrafts[item.id] ?? item.valor_base ?? 0);
      if (pricingFilter === "com_preco" && (valor === null || valor <= 0)) return false;
      if (pricingFilter === "gratuito" && valor !== 0) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = item.nome.toLowerCase().includes(q);
        const matchesCode = item.codigo.toLowerCase().includes(q);
        const matchesDesc = (item.descricao || "").toLowerCase().includes(q);
        if (!matchesName && !matchesCode && !matchesDesc) return false;
      }

      return true;
    });
  }, [sortedItems, categoryFilter, pricingFilter, searchQuery, priceDrafts]);

  const documentos = useMemo(
    () => filteredItems.filter((item) => inferCatalogType(item.codigo) === "documento"),
    [filteredItems]
  );
  const emolumentos = useMemo(
    () => filteredItems.filter((item) => inferCatalogType(item.codigo) === "servico"),
    [filteredItems]
  );

  const dirtyItemIds = useMemo(() => {
    return catalogItems.filter((item) => {
      const draft = priceDrafts[item.id];
      if (draft === undefined) return false;
      return parsePrice(draft) !== Number(item.valor_base ?? 0);
    }).map((item) => item.id);
  }, [catalogItems, priceDrafts]);

  useEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => batchSaving || catalogSaving || priceSavingId ? "busy" : dirtyItemIds.length > 0 ? "draft" : null;
    return () => { closeGuardRef.current = null; };
  }, [closeGuardRef, batchSaving, catalogSaving, priceSavingId, dirtyItemIds]);

  const configuredCount = catalogItems.filter((item) => item.ativo && Number(item.valor_base ?? 0) > 0).length;
  const freeCount = catalogItems.filter((item) => item.ativo && Number(item.valor_base ?? 0) <= 0).length;
  const inactiveCount = catalogItems.filter((item) => !item.ativo).length;
  const missingDefaultCount = SERVICOS_ESCOLA_PADRAO.filter(
    (defaultItem) => !catalogItems.some((item) => item.codigo === defaultItem.codigo)
  ).length;

  const buildServicoPayload = (item: ServicoItem, patch: Partial<ServicoItem> = {}) => ({
    id: item.id || null,
    codigo: patch.codigo ?? item.codigo,
    nome: patch.nome ?? item.nome,
    descricao: patch.descricao ?? item.descricao,
    valor_base: Number(patch.valor_base ?? item.valor_base ?? 0),
    ativo: patch.ativo ?? item.ativo,
    pode_bloquear_por_debito: Boolean(
      patch.pode_bloquear_por_debito ?? item.pode_bloquear_por_debito
    ),
    exige_pagamento_antes_de_liberar: Boolean(
      patch.exige_pagamento_antes_de_liberar ?? item.exige_pagamento_antes_de_liberar
    ),
    aceita_pagamento_pendente: Boolean(
      patch.aceita_pagamento_pendente ?? item.aceita_pagamento_pendente
    ),
    exige_aprovacao: Boolean(patch.exige_aprovacao ?? item.exige_aprovacao),
  });

  const upsertCatalogItem = (item: ServicoItem) => {
    setCatalogItems((prev) => {
      const index = prev.findIndex((entry) => entry.id === item.id);
      if (index >= 0) {
        const next = [...prev];
        next[index] = item;
        return next;
      }
      return [item, ...prev];
    });
    setPriceDrafts((prev) => ({ ...prev, [item.id]: String(Number(item.valor_base ?? 0)) }));
  };

  const handleInstallDefaults = async () => {
    if (!escolaParam) return;
    setInstallingDefaults(true);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/servicos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "install_defaults" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao preparar catálogo");
      const items: ServicoItem[] = Array.isArray(json.items) ? json.items : [];
      setCatalogItems(items);
      setPriceDrafts(buildPriceDrafts(items));
      success(
        json.inserted > 0
          ? `${json.inserted} serviço(s) pré-configurado(s) com sucesso.`
          : "Catálogo padrão já se encontrava completo."
      );
    } catch (err) {
      error(err instanceof Error ? err.message : "Erro ao preparar catálogo");
    } finally {
      setInstallingDefaults(false);
    }
  };

  const confirmFree = (items: ServicoItem[]) => window.confirm(
    items.length === 1
      ? items[0].codigo === "SERV_REMATRICULA"
        ? "Definir a taxa geral de rematrícula como gratuita (0 Kz) para as classes sem taxa própria?"
        : `Definir «${items[0].nome}» como gratuito (0 Kz)?`
      : `Definir ${items.length} preços como gratuitos (0 Kz)?\n${items.map((item) => "• " + item.nome).join("\n")}`,
  );

  const handleSavePrice = async (item: ServicoItem, valorOverride?: number, freeConfirmed = false) => {
    if (!escolaParam) return;
    const raw = priceDrafts[item.id] ?? "0";
    const valor = parsePrice(valorOverride ?? raw);
    if (valor === null) {
      error("Preço inválido.");
      return;
    }
    if (!freeConfirmed && isFreePriceTransition(item.valor_base, valor) && !confirmFree([item])) return;
    setPriceSavingId(item.id);
    try {
      const saved = await saveServicePrice(escolaParam, item, valor);
      upsertCatalogItem(saved);
      success(valor === 0 ? "Serviço marcado como gratuito." : "Preço atualizado com sucesso.");
    } catch (err) {
      error(err instanceof Error ? err.message : "Erro ao guardar preço");
    } finally {
      setPriceSavingId(null);
    }
  };

  const handleSaveAllDirtyPrices = async () => {
    if (!escolaParam || dirtyItemIds.length === 0) return;
    const freeTransitions = freePriceTransitions(catalogItems.filter((item) => dirtyItemIds.includes(item.id)), priceDrafts);
    if (freeTransitions.length > 0 && !confirmFree(freeTransitions)) return;
    setBatchSaving(true);
    try {
      let savedCount = 0;
      const failed: string[] = [];
      for (const id of dirtyItemIds) {
        const item = catalogItems.find((entry) => entry.id === id);
        if (!item) continue;
        const raw = priceDrafts[id] ?? "0";
        const valor = parsePrice(raw);
        if (valor === null) { failed.push(item.nome); continue; }
        try {
          const saved = await saveServicePrice(escolaParam,item,valor);
          upsertCatalogItem(saved);
          savedCount++;
        } catch { failed.push(item.nome); }
      }
      if (failed.length) error(`${savedCount} preço(s) guardado(s). Não guardados: ${failed.join(", ")}.`);
      else success(`${savedCount} preço(s) actualizado(s).`);
    } catch (err) {
      error(err instanceof Error ? err.message : "Erro ao guardar preços em lote.");
    } finally {
      setBatchSaving(false);
    }
  };

  const handleToggleServico = async (item: ServicoItem) => {
    if (!escolaParam) return;
    setTogglingItemId(item.id);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/servicos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildServicoPayload(item, { ativo: !item.ativo })),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.item) {
        throw new Error(json?.error || "Falha ao atualizar estado do serviço");
      }
      upsertCatalogItem(json.item);
      success(json.item.ativo ? "Serviço ativado e incluído no catálogo ativo." : "Serviço desativado; não será considerado em alertas de catálogo.");
    } catch (err) {
      error(err instanceof Error ? err.message : "Erro ao atualizar estado do serviço");
    } finally {
      setTogglingItemId(null);
    }
  };

  const handleSaveServico = async () => {
    if (!escolaParam) return;
    if(parsePrice(catalogForm.valor_base)===null){error("Preço inválido.");return;}
    if (!catalogForm.codigo.trim() || !catalogForm.nome.trim()) {
      error("Código e nome são obrigatórios.");
      return;
    }
    if (catalogType === "documento" && !catalogForm.codigo.startsWith("DOC_")) {
      error("Documentos devem usar o prefixo DOC_.");
      return;
    }
    const previous = catalogItems.find((item) => item.id === catalogForm.id);
    if (parsePrice(catalogForm.valor_base) === 0 && (!previous || isFreePriceTransition(previous.valor_base, 0)) && !confirmFree([catalogForm])) return;
    setCatalogSaving(true);
    try {
      const res = await fetch(`/api/escola/${escolaParam}/admin/servicos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildServicoPayload(catalogForm)),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok || !json?.item) {
        throw new Error(json?.error || "Falha ao guardar serviço");
      }

      upsertCatalogItem(json.item);
      setCatalogForm(DEFAULT_SERVICO);
      setCatalogOpen(false);
      success("Serviço guardado com sucesso.");
    } catch (err) {
      error(err instanceof Error ? err.message : "Erro ao guardar serviço");
    } finally {
      setCatalogSaving(false);
    }
  };

  const renderServicoRows = (items: ServicoItem[], emptyLabel: string) => (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      {items.length === 0 ? (
        <div className="bg-muted px-4 py-8 text-center text-xs font-medium text-muted-foreground">
          {emptyLabel}
        </div>
      ) : (
        items.map((item) => {
          const value = priceDrafts[item.id] ?? String(Number(item.valor_base ?? 0));
          const dirty = parsePrice(value) !== Number(item.valor_base ?? 0);
          const currentNum = parsePrice(value);
          const status = !item.ativo ? "Desativado" : currentNum === null ? "Inválido" : currentNum > 0 ? "Configurado" : "Gratuito";

          return (
            <div
              key={item.id}
              className={`grid gap-3 px-4 py-3.5 transition-colors xl:grid-cols-[minmax(0,1fr)_120px_150px] md:items-center ${
                dirty ? "bg-amber-50/40" : "bg-card hover:bg-muted/60"
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-foreground">{item.nome}</p>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold border ${
                    status === "Configurado"
                      ? "border-border bg-muted text-foreground"
                      : status === "Inválido"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-border bg-card text-muted-foreground"
                  }`}>
                    {status}
                  </span>
                  <span className="rounded bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground border border-border">
                    {currentNum === null ? "Preço inválido" : currentNum > 0 ? formatarKwanza(currentNum) : "Gratuito"}
                  </span>
                  {dirty && (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      Modificado
                    </span>
                  )}
                </div>
                {item.codigo==="SERV_REMATRICULA"?<p className="mt-0.5 text-xs text-muted-foreground">Taxa geral da escola: aplica-se às classes sem taxa própria de rematrícula.</p>:<p className="mt-0.5 text-xs text-muted-foreground">{item.codigo}</p>}
                {item.descricao && (
                  <p className="mt-1 text-xs text-muted-foreground line-clamp-1">{item.descricao}</p>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCatalogForm(item);
                    setCatalogType(inferCatalogType(item.codigo));
                    setCatalogOpen(true);
                  }}
                  className="mt-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                >
                  Editar detalhes
                </button>
                {inferCatalogType(item.codigo) === "servico" && (
                  <button
                    type="button"
                    onClick={() => { if (!item.ativo || window.confirm("Desactivar este serviço? Deixa de estar disponível para novas cobranças.")) void handleToggleServico(item); }}
                    disabled={!!togglingItemId || batchSaving || dirty}
                    className="ml-3 mt-1 text-xs font-medium text-muted-foreground hover:text-foreground hover:underline disabled:opacity-50"
                  >
                    {togglingItemId === item.id ? "A atualizar..." : item.ativo ? "Desativar serviço" : "Ativar serviço"}
                  </button>
                )}
              </div>

              <label className="block">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Preço Base (Kz)
                </span>
                <div
                  className={`mt-1 flex items-center rounded-xl border bg-card px-3 py-1.5 transition-all ${
                    dirty
                      ? "border-amber-400 ring-2 ring-amber-400/20"
                      : "border-border focus-within:border-border"
                  }`}
                >
                  <input
                    type="number"
                    min={0}
                    value={value}
                    onChange={(event) =>
                      setPriceDrafts((prev) => ({ ...prev, [item.id]: event.target.value }))
                    }
                    className="w-full bg-transparent text-sm font-semibold text-foreground outline-none"
                  />
                  <span className="ml-1 text-xs font-medium text-muted-foreground">Kz</span>
                </div>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSavePrice(item)}
                  disabled={!dirty || currentNum === null || !!priceSavingId || batchSaving}
                  className="h-9 rounded-xl bg-amber px-3 text-xs font-semibold text-amber-900 hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  {priceSavingId === item.id ? "A guardar..." : "Guardar"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm(item.codigo==="SERV_REMATRICULA"?"Definir a taxa geral de rematrícula como gratuita (0 Kz) para as classes sem taxa própria?":"Definir este preço como gratuito (0 Kz)?")) return;
                    setPriceDrafts((prev) => ({ ...prev, [item.id]: "0" }));
                    void handleSavePrice(item, 0, true);
                  }}
                  disabled={currentNum === 0 || !!priceSavingId || batchSaving}
                  className="h-9 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground transition-colors"
                >
                  Grátis
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );

  if (!escolaParam) return null;

  return (
    <div className="min-w-0 space-y-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-foreground">Serviços e documentos</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleInstallDefaults}
                disabled={installingDefaults || batchSaving || dirtyItemIds.length>0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50 transition-colors shadow-sm"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${installingDefaults ? "animate-spin" : ""}`} />
                {installingDefaults ? "A preparar..." : "Carregar Catálogo Padrão"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCatalogForm(DEFAULT_SERVICO);
                  setCatalogType("servico");
                  setCatalogOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber px-3.5 py-2 text-xs font-semibold text-amber-900 hover:brightness-95 transition-colors shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo Serviço
              </button>
            </div>
      </div>
            {/* Filter and Search Bar */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Pesquisar por nome, código ou palavra-chave..."
                    className="w-full rounded-xl border border-border bg-card pl-9 pr-4 py-2 text-xs font-medium text-foreground outline-none focus:border-border focus:ring-1 focus:ring-ring transition-all"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 rounded-xl border border-border bg-muted/70 px-2.5 py-1.5 text-xs text-muted-foreground">
                    <Filter className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-semibold text-muted-foreground">Categoria:</span>
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value as any)}
                      className="bg-transparent font-medium text-foreground outline-none cursor-pointer"
                    >
                      <option value="todas">Todas</option>
                      <option value="documento">Documentos</option>
                      <option value="servico">Emolumentos</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5 rounded-xl border border-border bg-muted/70 px-2.5 py-1.5 text-xs text-muted-foreground">
                    <span className="font-semibold text-muted-foreground">Preço:</span>
                    <select
                      value={pricingFilter}
                      onChange={(e) => setPricingFilter(e.target.value as any)}
                      className="bg-transparent font-medium text-foreground outline-none cursor-pointer"
                    >
                      <option value="todos">Todos</option>
                      <option value="com_preco">Com Preço</option>
                      <option value="gratuito">Gratuitos (0 Kz)</option>
                      
                    </select>
                  </div>
                </div>
              </div>

              {/* Status metrics bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <div className="flex items-center gap-3">
                  <span>Total: <strong className="text-foreground">{catalogItems.length}</strong></span>
                  <span>Configurados: <strong className="text-foreground">{configuredCount}</strong></span>
                  <span>Gratuitos: <strong className="text-amber-800">{freeCount}</strong></span>
                  <span>Desativados: <strong className="text-muted-foreground">{inactiveCount}</strong></span>
                  {missingDefaultCount > 0 && (
                    <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded font-medium border border-amber-200/60">
                      {missingDefaultCount} item(s) padrão não configurados
                    </span>
                  )}
                </div>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="text-muted-foreground hover:text-foreground underline font-medium"
                  >
                    Limpar pesquisa
                  </button>
                )}
              </div>
            </div>

            {catalogError && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                {catalogError}
              </div>
            )}

            {/* Documentos and Emolumentos Sections */}
            <div className="grid gap-6">
              <section className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-muted-foreground" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Documentos
                    </h3>
                  </div>
                  <span className="text-xs font-semibold text-muted-foreground">{documentos.length} item(s)</span>
                </div>
                {catalogLoading
                  ? renderServicoRows([], "A carregar documentos...")
                  : renderServicoRows(documentos, "Nenhum documento encontrado.")}
              </section>

              <section className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-muted-foreground" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Emolumentos & Serviços
                    </h3>
                  </div>
                  <span className="text-xs font-semibold text-muted-foreground">{emolumentos.length} item(s)</span>
                </div>
                {catalogLoading
                  ? renderServicoRows([], "A carregar emolumentos...")
                  : renderServicoRows(emolumentos, "Nenhum emolumento encontrado.")}
              </section>
            </div>

            {/* Floating Unsaved Changes Bar */}
            {dirtyItemIds.length > 0 && (
              <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-klasse-dark px-5 py-3.5 text-white shadow-2xl animate-in fade-in slide-in-from-bottom-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-500/20 text-amber-400">
                    <Save className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-white">
                      {dirtyItemIds.length} preço(s) alterado(s)
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Guarde as alterações para aplicar no balcão da secretaria.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPriceDrafts(buildPriceDrafts(catalogItems))}
                    disabled={batchSaving}
                    className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-white/80 hover:bg-muted-foreground/20 transition-colors"
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAllDirtyPrices}
                    disabled={batchSaving}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-card px-4 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
                  >
                    {batchSaving ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {batchSaving ? "A guardar..." : "Guardar Alterações"}
                  </button>
                </div>
              </div>
            )}
      {/* Modal Shell for Catalog Item Details */}
      <ModalShell
        open={catalogOpen}
        title={catalogForm.id ? "Editar Serviço/Emolumento" : "Novo Serviço/Emolumento"}
        description="Defina os parâmetros do item para cobrança e emissão no balcão."
        onClose={() => setCatalogOpen(false)}
      >
        <div className="space-y-5 font-sans">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-muted-foreground">Tipo de Item:</span>
            {([
              { id: "servico", label: "Emolumento / Serviço" },
              { id: "documento", label: "Documento Oficial" },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setCatalogType(item.id);
                  if (item.id === "documento") {
                    const codigo = ensureDocumentoPrefix(normalizeCodigo(catalogForm.codigo));
                    setCatalogForm({ ...catalogForm, codigo });
                  }
                }}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                  catalogType === item.id
                    ? "bg-amber text-amber-900 shadow-sm"
                    : "bg-muted text-muted-foreground hover:bg-muted-foreground/15"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {catalogError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {catalogError}
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-muted-foreground">Código do Sistema</label>
              <input
                value={catalogForm.codigo}
                onChange={(event) => {
                  const raw = event.target.value;
                  const normalized = normalizeCodigo(raw);
                  const codigo = catalogType === "documento" ? ensureDocumentoPrefix(normalized) : normalized;
                  setCatalogForm({ ...catalogForm, codigo });
                }}
                placeholder={catalogType === "documento" ? "DOC_DECLARACAO" : "SERV_TAXA"}
                className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-mono outline-none focus:border-border"
              />
              {catalogType === "documento" && (
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Documentos oficiais usam o prefixo <strong>DOC_</strong> por convenção.
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">Nome de Exibição</label>
              <input
                value={catalogForm.nome}
                onChange={(event) => {
                  const nome = event.target.value;
                  let codigo = catalogForm.codigo;
                  if (!catalogForm.id && nome.trim()) {
                    const slug = normalizeCodigo(nome.trim());
                    codigo = catalogType === "documento" ? ensureDocumentoPrefix(slug) : slug;
                  }
                  setCatalogForm({ ...catalogForm, nome, codigo });
                }}
                placeholder="Declaração de Frequência"
                className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium outline-none focus:border-border"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">Preço Base (Kz)</label>
              <input
                type="number"
                value={Number.isNaN(catalogForm.valor_base)?"":catalogForm.valor_base}
                onChange={(event) => setCatalogForm({ ...catalogForm, valor_base: event.target.value === "" ? NaN : Number(event.target.value) })}
                className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold outline-none focus:border-border"
              />
              <label className="mt-2 flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={Number(catalogForm.valor_base ?? 0) === 0}
                  onChange={(event) => {
                    if (event.target.checked) {
                      setCatalogForm({ ...catalogForm, valor_base: 0 });
                    }
                  }}
                  className="h-4 w-4 rounded border-border text-foreground focus:ring-klasse-gold/20"
                />
                Serviço Isento / Gratuito (0 Kz)
              </label>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted-foreground">Status</label>
              <select
                value={catalogForm.ativo ? "ativo" : "inativo"}
                onChange={(event) => setCatalogForm({ ...catalogForm, ativo: event.target.value === "ativo" })}
                className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-border cursor-pointer"
              >
                <option value="ativo">Ativo (visível no balcão)</option>
                <option value="inativo">Inativo (oculto)</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="text-xs font-semibold text-muted-foreground">Descrição / Observações</label>
              <textarea
                value={catalogForm.descricao ?? ""}
                onChange={(event) => setCatalogForm({ ...catalogForm, descricao: event.target.value })}
                className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-border"
                rows={2}
                placeholder="Descrição resumida do serviço ou finalidade do documento..."
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-border">
            <span className="text-xs text-muted-foreground">
              {catalogLoading ? "A carregar..." : `${catalogItems.length} item(s) cadastrados no total`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCatalogOpen(false)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveServico}
                disabled={catalogSaving}
                className="rounded-xl bg-amber px-4 py-2 text-xs font-semibold text-amber-900 hover:brightness-95 disabled:opacity-60 transition-colors shadow-sm"
              >
                {catalogSaving ? "A guardar..." : "Guardar Serviço"}
              </button>
            </div>
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
