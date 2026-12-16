import { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Pencil, Plus, RefreshCw, Tags, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useRealtime } from '../contexts/RealtimeContext';
import { useToast } from '../components/toast';
import { Button, EmptyState, ErrorState, Field, Input, LoadingState, Modal, Notice, PageHeader } from '../components/ui';
import { cn } from '../lib/format';

const PALETTE = ['#34d380', '#38bdf8', '#f59e0b', '#a78bfa', '#22c55e', '#60a5fa', '#ec4899', '#f97316', '#14b8a6', '#ef4444', '#eab308', '#94a3b8'];

export default function CategoriesPage() {
  const toast = useToast(); const { subscribe } = useRealtime();
  const [items, setItems] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState('');
  const [name, setName] = useState(''); const [color, setColor] = useState(PALETTE[0]); const [creating, setCreating] = useState(false); const [createError, setCreateError] = useState('');
  const [editing, setEditing] = useState<any | null>(null); const [editName, setEditName] = useState(''); const [editColor, setEditColor] = useState(PALETTE[0]); const [saving, setSaving] = useState(false); const [editError, setEditError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { const d = await api<{ items: any[] }>('/api/categories'); setItems(d.items); setError(''); }
    catch (e) { if (!silent) setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribe('categories_update', () => void load(true)), [subscribe, load]);

  const create = async () => {
    setCreateError('');
    if (name.trim().length < 2) { setCreateError('Informe um nome com pelo menos 2 caracteres.'); return; }
    setCreating(true);
    try { await api('/api/categories', { method: 'POST', json: { name: name.trim(), color } }); setName(''); setColor(PALETTE[0]); toast.success('Categoria criada. Já está disponível nos filtros e no seletor das conversas.'); await load(true); }
    catch (e) { setCreateError(errorMessage(e)); } finally { setCreating(false); }
  };
  const openEdit = (c: any) => { setEditing(c); setEditName(c.name); setEditColor(c.color || PALETTE[0]); setEditError(''); };
  const saveEdit = async () => {
    if (!editing) return; setEditError('');
    if (editName.trim().length < 2) { setEditError('Nome inválido.'); return; }
    setSaving(true);
    try { await api(`/api/categories/${editing.id}`, { method: 'PATCH', json: { name: editName.trim(), color: editColor } }); toast.success('Categoria atualizada. As conversas mantêm o histórico.'); setEditing(null); await load(true); }
    catch (e) { setEditError(errorMessage(e)); } finally { setSaving(false); }
  };
  const remove = async (c: any) => {
    if (!window.confirm(`Excluir a categoria "${c.name}"? As ${c.conversation_count} conversa(s) dela continuam existindo, mas ficam sem categoria.`)) return;
    setBusy(c.id);
    try { await api(`/api/categories/${c.id}`, { method: 'DELETE' }); toast.success('Categoria excluída. O histórico das conversas foi preservado.'); await load(true); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };

  return (
    <div className="animate-fade-up">
      <PageHeader icon={Tags} title="Categorias" subtitle="Crie categorias personalizadas para organizar as conversas sem perder o histórico. As abas do sistema (Todas, Não lidas, Em atendimento, Aguardando, Com IA, Comigo, Finalizadas, Importantes) são automáticas." actions={<Button variant="secondary" size="sm" onClick={() => void load(true)}><RefreshCw size={14} /> Atualizar</Button>} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="surface h-fit p-4 sm:p-5">
          <h2 className="font-display text-sm font-semibold text-ink-100">Nova categoria</h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-400">Exemplos: Novos clientes, Interessados, Orçamentos, Negociação, Fechamento, Pós-venda.</p>
          <div className="mt-4 space-y-4">
            {createError && <Notice tone="danger">{createError}</Notice>}
            <Field label="Nome da categoria"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Orçamentos" maxLength={50} onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} /></Field>
            <div><span className="label">Cor de identificação</span><div className="flex flex-wrap gap-2">{PALETTE.map((p) => <button key={p} type="button" onClick={() => setColor(p)} aria-label={`Selecionar cor ${p}`} className={cn('h-7 w-7 rounded-full border-2 transition', color === p ? 'scale-110 border-white' : 'border-transparent hover:scale-105')} style={{ backgroundColor: p }} />)}</div></div>
            <Button className="w-full" onClick={() => void create()} loading={creating}><Plus size={15} /> Criar categoria</Button>
          </div>
        </div>

        <div>
          {loading && items.length === 0 ? <div className="surface"><LoadingState label="Carregando categorias..." /></div> : error && items.length === 0 ? <div className="surface"><ErrorState message={error} onRetry={() => void load()} /></div> : items.length === 0 ? (
            <div className="surface"><EmptyState icon={Tags} title="Nenhuma categoria personalizada" description="Crie a primeira categoria ao lado para organizar suas conversas por etapa ou assunto." /></div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((c) => (
                <div key={c.id} className="surface relative overflow-hidden p-4">
                  <span className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: c.color || '#34d380' }} />
                  <div className="flex items-start justify-between gap-2 pl-1.5">
                    <div className="min-w-0"><div className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.color || '#34d380' }} /><h3 className="truncate font-display text-sm font-semibold text-ink-100">{c.name}</h3></div><div className="mt-2 flex items-center gap-1.5 text-xs text-ink-400"><MessageCircle size={13} /> {c.conversation_count} conversa(s)</div></div>
                    <div className="flex shrink-0 gap-1"><Button size="icon" variant="ghost" title="Editar categoria" aria-label="Editar categoria" onClick={() => openEdit(c)}><Pencil size={15} /></Button><Button size="icon" variant="ghost" title="Excluir categoria" aria-label="Excluir categoria" className="text-red-300 hover:bg-red-500/10" loading={busy === c.id} onClick={() => void remove(c)}><Trash2 size={15} /></Button></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={Boolean(editing)} onClose={() => { if (!saving) setEditing(null); }} title="Editar categoria" size="sm" footer={<><Button variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancelar</Button><Button onClick={() => void saveEdit()} loading={saving}>Salvar</Button></>}>
        <div className="space-y-4">
          {editError && <Notice tone="danger">{editError}</Notice>}
          <Field label="Nome"><Input value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={50} /></Field>
          <div><span className="label">Cor</span><div className="flex flex-wrap gap-2">{PALETTE.map((p) => <button key={p} type="button" onClick={() => setEditColor(p)} aria-label={`Selecionar cor ${p}`} className={cn('h-7 w-7 rounded-full border-2 transition', editColor === p ? 'scale-110 border-white' : 'border-transparent hover:scale-105')} style={{ backgroundColor: p }} />)}</div></div>
        </div>
      </Modal>
    </div>
  );
}
