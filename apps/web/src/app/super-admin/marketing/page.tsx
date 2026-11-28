"use client";

import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import WorkspaceStep from "@/components/super-admin/WorkspaceStep";
import { useSuperAdminWorkspace, useWorkspaceGuard } from "@/components/super-admin/workspace-navigation";
import { useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { 
  Plus, 
  Trash2, 
  Edit3, 
  Image as ImageIcon, 
  Video, 
  FileText, 
  Upload, 
  Check, 
  X,
  Loader2,

  ExternalLink
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { toast } from "sonner";
import type { Database } from "~types/supabase";

type MarketingAssetRow = Database["public"]["Tables"]["marketing_assets"]["Row"];
type MarketingAssetInsert = Database["public"]["Tables"]["marketing_assets"]["Insert"];
type MarketingAsset = Omit<MarketingAssetRow, "tipo" | "is_active"> & {
  tipo: "image" | "video" | "script" | "document";
  is_active: boolean;
};
type MarketingAssetType = MarketingAsset["tipo"];

function isMarketingAssetType(value: string): value is MarketingAssetType {
  return ["image", "video", "script", "document"].includes(value);
}

function isMarketingAsset(row: MarketingAssetRow): row is MarketingAsset {
  return isMarketingAssetType(row.tipo) && typeof row.is_active === "boolean";
}

export default function MarketingAssetsPage() {
  const workspace = useSuperAdminWorkspace();
  const [assets, setAssets] = useState<MarketingAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState<MarketingAssetInsert>({
    tipo: 'image',
    titulo: '',
    descricao: '',
    conteudo: '',
    url: '',
    is_active: true
  });

  useWorkspaceGuard("marketing-form", saving || isUploading, showModal && Boolean(formData.titulo || formData.descricao || formData.conteudo || formData.url));
  const supabase = createClient();

  useEffect(() => {
    loadAssets();
  }, []);

  const loadAssets = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('marketing_assets')
      .select('*')
      .order('created_at', { ascending: false });
    
    if (error) toast.error("Erro ao carregar materiais");
    else setAssets((data || []).filter(isMarketingAsset));
    setLoading(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      // Criar bucket se não existir (ou assumir que existe: 'marketing-assets')
      const fileExt = file.name.split('.').pop();
      const fileName = `${Math.random()}.${fileExt}`;
      const filePath = `assets/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('marketing-assets')
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const { data } = supabase.storage
        .from('marketing-assets')
        .getPublicUrl(filePath);

      setFormData(current => ({ ...current, url: data.publicUrl }));
      toast.success("Ficheiro carregado!");
    } catch (error) {
      toast.error("Erro no upload");
    } finally {
      setIsUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || isUploading) return;
    setSaving(true);
    try {
      const { error } = await supabase.from('marketing_assets').insert([formData]);
      if (error) throw error;
      toast.success("Material adicionado!");
      setShowModal(false);
      loadAssets();
      setFormData({ tipo: 'image', titulo: '', descricao: '', conteudo: '', url: '', is_active: true });
      workspace?.markChanged();
    } catch { toast.error("Erro ao guardar material"); } finally { setSaving(false); }
  };

  const toggleStatus = async (id: string, current: boolean) => {
    const { error } = await supabase
      .from('marketing_assets')
      .update({ is_active: !current })
      .eq('id', id);
    if (!error) loadAssets();
  };

  const deleteAsset = async (id: string) => {
    if (!confirm("Tem a certeza?")) return;
    const { error } = await supabase
      .from('marketing_assets')
      .delete()
      .eq('id', id);
    if (!error) loadAssets();
  };

  return (
    <div className="min-w-0">
      <div className="min-w-0 space-y-6">
        <div hidden={Boolean(workspace && showModal)} className="space-y-4">
          {workspace ? <div className="flex justify-end"><Button onClick={() => setShowModal(true)} className="rounded-xl bg-klasse-gold text-klasse-gold-900 hover:brightness-95 gap-2"><Plus size={16} />Novo material</Button></div> : <DashboardHeader title="Marketing" actions={<Button onClick={() => setShowModal(true)} className="rounded-xl bg-klasse-gold text-klasse-gold-900 hover:brightness-95 gap-2"><Plus size={16} />Novo material</Button>} />}
        {loading ? (
          <div className="flex items-center justify-center p-20 bg-card rounded-xl border border-border">
            <Loader2 className="w-8 h-8 animate-spin text-emerald" />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {assets.map(asset => (
              <Card key={asset.id} className={`rounded-xl border-border overflow-hidden bg-card shadow-sm flex flex-col ${!asset.is_active && 'opacity-60'}`}>
                <div className="p-6 flex-1 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-muted flex items-center justify-center text-muted-foreground border border-border">
                        {asset.tipo === 'image' && <ImageIcon size={18} />}
                        {asset.tipo === 'video' && <Video size={18} />}
                        {asset.tipo === 'script' && <FileText size={18} />}
                      </div>
                      <Badge variant="outline" className="text-[9px] font-bold uppercase tracking-tight">{asset.tipo}</Badge>
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => toggleStatus(asset.id, asset.is_active)} className={`p-2 rounded-xl transition-colors ${asset.is_active ? 'text-emerald-600 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30' : 'text-muted-foreground hover:bg-muted'}`}>
                        {asset.is_active ? <Check size={16} /> : <X size={16} />}
                      </button>
                      <button onClick={() => deleteAsset(asset.id)} className="p-2 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-xl transition-colors">
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-bold text-foreground">{asset.titulo}</h4>
                    <p className="text-xs text-muted-foreground mt-1">{asset.descricao}</p>
                  </div>
                  {asset.tipo === 'script' && asset.conteudo && (
                    <div className="p-3 rounded-xl bg-muted border border-border text-xs text-muted-foreground font-medium italic truncate">
                      "{asset.conteudo}"
                    </div>
                  )}
                  {asset.url && (
                    <a href={asset.url} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-600 dark:text-blue-300 flex items-center gap-1 hover:underline">
                      <ExternalLink size={10} />
                      Ver Ficheiro/Link
                    </a>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}

        </div>
        {showModal && (
          <WorkspaceStep title="Novo material" busy={saving || isUploading} onClose={() => { if (saving || isUploading) return; if ((formData.titulo || formData.descricao || formData.conteudo || formData.url) && !window.confirm("Descartar o rascunho?")) return; setShowModal(false); setFormData({ tipo: "image", titulo: "", descricao: "", conteudo: "", url: "", is_active: true }); }}>
            <form onSubmit={handleSave} className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Tipo</label>
                      <select 
                        className="w-full p-3 rounded-xl border border-border text-sm outline-none focus:border-emerald"
                        value={formData.tipo}
                        onChange={e => {
                          const nextType = e.target.value;
                          if (isMarketingAssetType(nextType)) {
                            setFormData({ ...formData, tipo: nextType });
                          }
                        }}
                      >
                        <option value="image">Imagem / Banner</option>
                        <option value="script">Script (Texto)</option>
                        <option value="video">Vídeo</option>
                        <option value="document">Documento PDF</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Título</label>
                        <input 
                        required
                        className="w-full p-3 rounded-xl border border-border text-sm outline-none focus:border-emerald"
                        value={formData.titulo ?? ''}
                        onChange={e => setFormData({ ...formData, titulo: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Descrição Curta</label>
                    <input 
                      className="w-full p-3 rounded-xl border border-border text-sm outline-none focus:border-emerald"
                      value={formData.descricao ?? ''}
                      onChange={e => setFormData({ ...formData, descricao: e.target.value })}
                    />
                  </div>

                  {formData.tipo === 'script' ? (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Conteúdo do Script</label>
                      <textarea 
                        rows={4}
                        className="w-full p-3 rounded-xl border border-border text-sm outline-none focus:border-emerald resize-none"
                        value={formData.conteudo ?? ''}
                        onChange={e => setFormData({ ...formData, conteudo: e.target.value })}
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Ficheiro ou Link</label>
                      <div className="flex gap-2">
                          <input 
                          className="flex-1 p-3 rounded-xl border border-border text-sm outline-none focus:border-emerald"
                          placeholder="URL externa ou use o botão de upload"
                          value={formData.url ?? ''}
                          onChange={e => setFormData({ ...formData, url: e.target.value })}
                        />
                        <div className="relative">
                          <input type="file" className="absolute inset-0 opacity-0 cursor-pointer" onChange={handleFileUpload} />
                          <Button disabled={isUploading} type="button" className="bg-muted hover:bg-muted text-muted-foreground rounded-xl px-4 h-full border-none">
                            {isUploading ? <Loader2 className="animate-spin" size={16} /> : <Upload size={16} />}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  <Button disabled={saving || isUploading} type="submit" className="w-full py-4 bg-emerald hover:bg-emerald/90 text-white rounded-xl font-semibold text-sm mt-4 shadow-sm ">
                    Publicar material
                  </Button>
                </form>
          </WorkspaceStep>
                )}
      </div>
    </div>
  );
}
