"use client"

import { useEffect, useRef, useState } from "react"
import type React from "react"
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem"
import { CommandCenterStudentPicker } from "@/components/secretaria/command-center/CommandCenterStudentPicker"
import { Button } from "@/components/ui/Button"
import { fieldControlClass, fieldFocusClass } from "@/components/ui/fieldStyles"
import { buildSaleRequest, emptySale, saleTotal } from "@/lib/financeiro/venda-item"
import { canReleaseRejectedCheckout } from "@/lib/financeiro/checkout-recovery"

type VendaProps = { escolaId: string }

type Item = {
  id: string
  nome: string
  categoria: string
  preco: number
  controla_estoque: boolean
  estoque_atual: number
  ativo: boolean
}

export default function VendaCaixaClient({ escolaId }: VendaProps) {
  const { success, error: toastError } = useToast();
  const confirm = useConfirm();
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState({
    nome: "",
    categoria: "outros",
    preco: "0",
    controla_estoque: false,
    estoque_atual: "0",
    ativo: true,
  })

  const [sale, setSale] = useState(emptySale)
  const [aluno, setAluno] = useState<{ id: string; label: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)
  // The same sale keeps the same key until it is answered, so a retry never sells twice.
  const attempt = useRef<{ body: string; key: string; attempts: number } | null>(null)
  const selectedItem = items.find((i) => i.id === sale.item_id) ?? null
  const total = saleTotal(selectedItem, sale)
  const field = fieldControlClass + " " + fieldFocusClass

  useEffect(() => {
    fetchItems()
  }, [])

  async function fetchItems() {
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await fetch("/api/financeiro/itens?ativos=false", { cache: "no-store" })
      const json = await res.json()
      if (!json.ok) throw new Error(json.error || "Erro ao carregar itens")
      setItems(json.items || [])
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  function resetForm() {
    setEditingId(null)
    setForm({ nome: "", categoria: "outros", preco: "0", controla_estoque: false, estoque_atual: "0", ativo: true })
  }

  async function handleItemSubmit(e: React.FormEvent) {
    e.preventDefault()
    setErrorMessage(null)
    setMessage(null)

    const payload = {
      ...form,
      preco: Number(form.preco),
      estoque_atual: Number(form.estoque_atual),
      controla_estoque: Boolean(form.controla_estoque),
    }

    const method = editingId ? "PUT" : "POST"
    const res = await fetch("/api/financeiro/itens", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editingId ? { ...payload, id: editingId } : payload),
    })
    const json = await res.json()
    if (!json.ok) {
      setErrorMessage(json.error || "Erro ao salvar item")
    } else {
      setMessage(editingId ? "Item atualizado" : "Item criado")
      resetForm()
      fetchItems()
    }
  }

  async function handleDelete(id: string) {
    const ok = await confirm({
      title: "Desactivar item",
      message: "Tem certeza que deseja desactivar este item do catálogo? Ele deixará de aparecer nas opções de venda.",
      confirmLabel: "Desactivar",
      variant: "danger",
    });
    if (!ok) return;

    const res = await fetch(`/api/financeiro/itens?id=${encodeURIComponent(id)}`, { method: "DELETE" })
    const json = await res.json()
    if (!json.ok) toastError("Erro ao desactivar", json.error || "Não conseguimos processar o pedido agora.")
    else {
      success("Item desactivado", "O item foi removido do catálogo activo.");
      fetchItems()
    }
  }

  async function handleVenda(e: React.FormEvent) {
    e.preventDefault()
    const request = aluno && buildSaleRequest(aluno.id, selectedItem, sale)
    if (submitting.current || !request) return
    const body = JSON.stringify(request)
    if (attempt.current && attempt.current.body !== body) {
      toastError("Venda por confirmar", "Retome os dados originais da venda para recuperar o resultado antes de iniciar outra.")
      return
    }
    if (!attempt.current) attempt.current = { body, key: crypto.randomUUID(), attempts: 0 }
    const current = attempt.current
    current.attempts += 1
    submitting.current = true
    setSaving(true)
    try {
      const res = await fetch("/api/financeiro/itens/venda", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": current.key },
        body,
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        if (attempt.current === current && canReleaseRejectedCheckout(current, res.status, json)) {
          attempt.current = null
          fetchItems()
        }
        throw new Error(json.error || "Erro ao registar venda")
      }
      const { pagamento_status: status, estoque_atual: stock } = json.result
      success(
        "Venda registada",
        (status === "settled" ? "Pagamento recebido." : status ? "Pagamento a aguardar confirmação." : "Ficou por pagar.") +
          (stock !== null ? ` Stock actual: ${stock}` : "")
      )
      attempt.current = null
      setSale(emptySale)
      setAluno(null)
      fetchItems()
    } catch (err) {
      toastError("Erro na venda", err instanceof Error && err.name === "Error" ? err.message : "Sem confirmação. Repita a mesma venda para recuperar o resultado.")
      // An ambiguous outcome keeps the original price/cart and key for recovery.
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Venda de artigos</h1>
          <p className="text-sm text-muted-foreground">Registre itens avulsos, controle estoque e lançamentos.</p>
        </div>
        <div className="text-xs text-muted-foreground">Escola: {escolaId}</div>
      </div>

      {(errorMessage || message) && (
        <div
          className={`p-3 rounded border text-sm ${
            errorMessage ? "bg-red-50 border-red-200 text-red-700" : "bg-green-50 border-green-200 text-green-700"
          }`}
        >
          {errorMessage || message}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-card border rounded-xl shadow-sm p-4">
          <h2 className="font-semibold mb-2">Itens do catálogo</h2>
          <p className="text-xs text-muted-foreground mb-4">Gerencie preços e estoque dos produtos vendidos avulsamente.</p>

          <form onSubmit={handleItemSubmit} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">
                Nome
                <input
                  required
                  value={form.nome}
                  onChange={(e) => setForm({ ...form, nome: e.target.value })}
                  className="mt-1 w-full border rounded px-2 py-1"
                />
              </label>
              <label className="text-sm">
                Categoria
                <select
                  value={form.categoria}
                  onChange={(e) => setForm({ ...form, categoria: e.target.value })}
                  className="mt-1 w-full border rounded px-2 py-1"
                >
                  <option value="uniforme">Uniforme</option>
                  <option value="documento">Documento</option>
                  <option value="material">Material</option>
                  <option value="transporte">Transporte</option>
                  <option value="servico">Serviço</option>
                  <option value="outros">Outros</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm">
                Preço (AOA)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={form.preco}
                  onChange={(e) => setForm({ ...form, preco: e.target.value })}
                  className="mt-1 w-full border rounded px-2 py-1"
                />
              </label>
              <label className="text-sm flex items-center gap-2 mt-6">
                <input
                  type="checkbox"
                  checked={form.controla_estoque}
                  onChange={(e) => setForm({ ...form, controla_estoque: e.target.checked })}
                />
                Controla estoque
              </label>
            </div>
            {form.controla_estoque && (
              <label className="text-sm block">
                Estoque atual
                <input
                  type="number"
                  min="0"
                  value={form.estoque_atual}
                  onChange={(e) => setForm({ ...form, estoque_atual: e.target.value })}
                  className="mt-1 w-full border rounded px-2 py-1"
                />
              </label>
            )}
            <div className="flex items-center gap-3">
              <Button type="submit">{editingId ? "Atualizar" : "Adicionar"}</Button>
              {editingId && (
                <button type="button" onClick={resetForm} className="text-sm text-muted-foreground">
                  Cancelar edição
                </button>
              )}
            </div>
          </form>

          <div className="mt-6">
            <h3 className="font-medium text-sm mb-2">Itens cadastrados</h3>
            {loading ? (
              <div className="text-sm text-muted-foreground">Carregando itens...</div>
            ) : items.length === 0 ? (
              <div className="text-sm text-muted-foreground">Nenhum item cadastrado ainda.</div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-auto pr-1">
                {items.map((item) => (
                  <div key={item.id} className="border rounded-lg px-3 py-2 flex justify-between items-center">
                    <div>
                      <div className="font-medium">{item.nome}</div>
                      <div className="text-xs text-muted-foreground">
                        {item.categoria} · Preço: AOA {Number(item.preco).toFixed(2)} · Estoque:{" "}
                        {item.controla_estoque ? item.estoque_atual : "N/A"}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-sm">
                      <button
                        onClick={() => {
                          setEditingId(item.id)
                          setForm({
                            nome: item.nome,
                            categoria: item.categoria,
                            preco: String(item.preco),
                            controla_estoque: item.controla_estoque,
                            estoque_atual: String(item.estoque_atual ?? 0),
                            ativo: item.ativo,
                          })
                        }}
                        className="text-muted-foreground"
                      >
                        Editar
                      </button>
                      <button onClick={() => handleDelete(item.id)} className="text-red-600">
                        Desativar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="bg-card border rounded-xl shadow-sm p-4">
          <h2 className="font-semibold mb-2">Registar venda</h2>
          <p className="text-xs text-muted-foreground mb-4">
            A venda reduz o stock e, quando paga, entra no caixa como qualquer outro recebimento.
          </p>

          {aluno ? (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="min-w-0 break-words">Aluno: <strong>{aluno.label}</strong></span>
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setAluno(null)}>Trocar</Button>
            </div>
          ) : (
            <CommandCenterStudentPicker escolaId={escolaId} currentAlunoId="" onSelect={setAluno} onCancel={() => setAluno(null)} />
          )}

          <form onSubmit={handleVenda} className="mt-3 space-y-3">
            <fieldset disabled={saving} className="space-y-3">
              <label className="text-sm block">
                Item
                <select required value={sale.item_id} onChange={(e) => setSale({ ...sale, item_id: e.target.value })} className={field}>
                  <option value="">Seleccione</option>
                  {items.filter((i) => i.ativo).map((i) => (
                    <option key={i.id} value={i.id}>{i.nome} — AOA {Number(i.preco).toFixed(2)}</option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm">
                  Quantidade
                  <input type="number" min="1" step="1" required value={sale.quantidade} onChange={(e) => setSale({ ...sale, quantidade: e.target.value })} className={field} />
                </label>
                <label className="text-sm">
                  Desconto (AOA)
                  <input type="number" min="0" step="0.01" value={sale.desconto} onChange={(e) => setSale({ ...sale, desconto: e.target.value })} className={field} />
                </label>
              </div>
              <label className="text-sm block">
                Pagamento
                <select value={sale.metodo} onChange={(e) => setSale({ ...sale, metodo: e.target.value as typeof sale.metodo })} className={field}>
                  <option value="cash">Numerário</option>
                  <option value="tpa">TPA</option>
                  <option value="transfer">Transferência ou depósito</option>
                  <option value="">Entregar agora, por pagar</option>
                </select>
              </label>
              {sale.metodo === "tpa" && (
                <label className="text-sm block">
                  Referência do TPA
                  <input required maxLength={200} value={sale.reference} onChange={(e) => setSale({ ...sale, reference: e.target.value })} className={field} />
                </label>
              )}
              {sale.metodo === "transfer" && (
                <label className="text-sm block">
                  Comprovativo (URL)
                  <input required maxLength={2000} value={sale.evidence_url} onChange={(e) => setSale({ ...sale, evidence_url: e.target.value })} className={field} />
                </label>
              )}
              <label className="text-sm block">
                Descrição (opcional)
                <input maxLength={500} value={sale.descricao} onChange={(e) => setSale({ ...sale, descricao: e.target.value })} className={field} />
              </label>
              <p className="text-sm font-semibold tabular-nums">Total: {total === null ? "—" : `AOA ${total.toFixed(2)}`}</p>
              <Button type="submit" disabled={saving || !aluno || total === null}>{saving ? "A registar…" : "Registar venda"}</Button>
            </fieldset>
          </form>
        </div>
      </div>
    </div>
  )
}
