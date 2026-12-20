import React, { useEffect, useState } from 'react';
import { DynamicCategory, normalizeCategoryText } from '../services/classificationStore';

interface Props { open: boolean; title: string; categories: DynamicCategory[]; onClose: () => void; onSave: (next: DynamicCategory[]) => void; }
export const CategoryManagerModal: React.FC<Props> = ({ open, title, categories, onClose, onSave }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setEditingId(null); setName(''); setKeywords(''); setError(''); } }, [open]);
  if (!open) return null;
  const commit = () => {
    const clean = name.trim();
    if (!clean) { setError('Vui lòng nhập tên nhóm/loại.'); return; }
    if (categories.some(c => normalizeCategoryText(c.name) === normalizeCategoryText(clean) && c.id !== editingId)) { setError('Tên này đã tồn tại.'); return; }
    const terms = keywords.split(',').map(v => v.trim()).filter(Boolean);
    const next = editingId
      ? categories.map(c => c.id === editingId ? { ...c, name: clean, keywords: terms } : c)
      : [...categories, { id: `custom-${Date.now()}`, name: clean, keywords: terms }];
    onSave(next); setEditingId(null); setName(''); setKeywords(''); setError('');
  };
  const edit = (item: DynamicCategory) => { setEditingId(item.id); setName(item.name); setKeywords(item.keywords.join(', ')); setError(''); };
  const remove = (item: DynamicCategory) => {
    if (item.isDefault) { setError('Nhóm mặc định không thể xóa. Anh có thể đổi từ khóa.'); return; }
    if (!window.confirm(`Xóa “${item.name}”? Các bản ghi thuộc nhóm này sẽ được chuyển về “Khác”.`)) return;
    onSave(categories.filter(c => c.id !== item.id));
  };
  return <div className="fixed inset-0 z-[100] bg-black/55 p-4 flex items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
    <div className="app-card w-full max-w-lg max-h-[85vh] overflow-y-auto p-4 space-y-4">
      <div className="flex items-center justify-between gap-3"><h3 className="text-base font-extrabold">{title}</h3><button type="button" onClick={onClose} className="btn-glass-secondary rounded-full w-9 h-9">×</button></div>
      <div className="space-y-2">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Tên nhóm / loại (bắt buộc)" className="w-full min-h-[44px] px-3 app-input" />
        <input value={keywords} onChange={e => setKeywords(e.target.value)} placeholder="Từ khóa tự nhận diện, cách nhau bằng dấu phẩy" className="w-full min-h-[44px] px-3 app-input" />
        {error && <p className="text-xs text-red-600 font-semibold">{error}</p>}
        <div className="flex gap-2"><button type="button" onClick={commit} className="btn-glass-3d min-h-[42px] px-4 text-xs font-bold">{editingId ? 'Lưu thay đổi' : 'Thêm nhóm'}</button>{editingId && <button type="button" onClick={() => { setEditingId(null); setName(''); setKeywords(''); }} className="btn-glass-secondary px-3 text-xs">Hủy sửa</button>}</div>
      </div>
      <div className="space-y-2">{categories.map(item => <div key={item.id} className="flex items-center gap-2 rounded-xl border border-white/20 p-3"><div className="min-w-0 flex-1"><p className="text-sm font-bold">{item.name}</p><p className="text-[11px] app-text-muted">{item.keywords.join(', ') || 'Chưa có từ khóa'}</p></div><button type="button" onClick={() => edit(item)} className="btn-glass-secondary px-3 min-h-[34px] text-xs">Sửa</button><button type="button" onClick={() => remove(item)} disabled={!!item.isDefault} className="btn-glass-secondary px-3 min-h-[34px] text-xs disabled:opacity-30">Xóa</button></div>)}</div>
    </div>
  </div>;
};
