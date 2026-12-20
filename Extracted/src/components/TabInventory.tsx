import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { InventoryItem, Order } from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import { compressImageFileToDataUrl, formatMoneyInput, formatVND, parseMoneyInput } from '../utils/format';
import { Icon3D } from './Icon3D';
import { CategoryManagerModal } from './CategoryManagerModal';
import { ClassificationConfig, inferInventoryCategory } from '../services/classificationStore';
import { registerBackModalHandler } from '../utils/backNavigation';

interface TabInventoryProps {
  inventory: InventoryItem[];
  orders: Order[];
  onAddItem: (item: Omit<InventoryItem, 'id' | 'createdAt'>) => void;
  onUpdateItem: (id: string, item: Omit<InventoryItem, 'id' | 'createdAt'>) => void;
  onDeleteItem: (id: string) => void;
  onQuickCreateOrder: (item: InventoryItem) => void;
  onSpeakAction: (text: string) => void;
  classification: ClassificationConfig;
  onClassificationChange: (next: ClassificationConfig) => void;
  onRerunCategorization: () => void;
}

interface LearnedMachineTemplate {
  id: string;
  source: 'Kho' | 'Đơn hàng';
  name: string;
  price: number;
  condition?: string;
  imageUrl?: string;
  warranty?: string;
  productionYear?: string;
  imageUrls?: string[];
  videoUrl?: string;
}

const DEFAULT_MACHINE_CONDITION = 'Máy mới 100%, mô tơ liền trục';

const inferMachineCategory = (value: string, categories: ClassificationConfig['inventoryTypes']): string => inferInventoryCategory({ name: value }, categories);

export const TabInventory: React.FC<TabInventoryProps> = ({
  inventory,
  orders,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onQuickCreateOrder,
  onSpeakAction,
  classification,
  onClassificationChange,
  onRerunCategorization,
}) => {
  const [name, setName] = useState('');
  const [priceDisplay, setPriceDisplay] = useState('0');
  const [stock, setStock] = useState('1');
  const [condition, setCondition] = useState(DEFAULT_MACHINE_CONDITION);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [videoUrl, setVideoUrl] = useState('');
  const [productionYear, setProductionYear] = useState('');
  const [warranty, setWarranty] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [search, setSearch] = useState('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [category, setCategory] = useState('Khác');
  const [categoryManual, setCategoryManual] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('Tất cả');
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);
  const [pendingDeleteItem, setPendingDeleteItem] = useState<InventoryItem | null>(null);
  const [inventoryFormOpen, setInventoryFormOpen] = useState(false);
  const [inventoryViewMode, setInventoryViewMode] = useState<'list' | 'grid'>(() => {
    try { return localStorage.getItem('viluong_inventory_view_mode') === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
  });
  const formRef = useRef<HTMLFormElement | null>(null);

  // Keep the focused field visible above Android's on-screen keyboard.
  const scrollInventoryFieldIntoView = (target: HTMLElement) => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }, 120);
    });
  };

  useEffect(() => {
    try { localStorage.setItem('viluong_inventory_view_mode', inventoryViewMode); } catch { /* local storage may be unavailable */ }
  }, [inventoryViewMode]);

  useEffect(() => {
    if (!pendingDeleteItem) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setPendingDeleteItem(null); };
    window.addEventListener('keydown', onKeyDown);
    let backHandle: { remove: () => Promise<void> } | undefined;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('backButton', () => setPendingDeleteItem(null)).then((handle) => { backHandle = handle; });
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      void backHandle?.remove().catch(() => {});
    };
  }, [pendingDeleteItem]);

  useEffect(() => {
    if (!inventoryFormOpen) return;
    return registerBackModalHandler('inventory-create-form', () => { setInventoryFormOpen(false); return true; });
  }, [inventoryFormOpen]);

  useEffect(() => {
    if (!inventoryFormOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setInventoryFormOpen(false); };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, [inventoryFormOpen]);

  useEffect(() => {
    if (!inventoryFormOpen) return;
    const frame = window.requestAnimationFrame(() => {
      formRef.current?.scrollTo({ top: 0 });
      formRef.current?.querySelector<HTMLInputElement>('input[name="machine-name"]')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inventoryFormOpen]);

  useEffect(() => {
    if (selectedCategory !== 'Tất cả' && !classification.inventoryTypes.some(c => c.name === selectedCategory)) setSelectedCategory('Tất cả');
  }, [classification.inventoryTypes, selectedCategory]);

  const handleNameChange = (nextName: string) => {
    setName(nextName);
    if (!categoryManual) setCategory(inferMachineCategory(nextName, classification.inventoryTypes));
  };

  const availableCategories = useMemo(() => {
    return classification.inventoryTypes.map(c => c.name);
  }, [classification.inventoryTypes]);

  const handleSaveInventoryTypes = (inventoryTypes: ClassificationConfig['inventoryTypes']) => {
    const current = classification.inventoryTypes.find(item => item.name === category);
    if (current) {
      const replacement = inventoryTypes.find(item => item.id === current.id);
      setCategory(replacement?.name || 'Khác');
      if (!replacement) setCategoryManual(false);
    }
    onClassificationChange({ ...classification, inventoryTypes });
  };

  const learnedTemplates = useMemo<LearnedMachineTemplate[]>(() => {
    const map = new Map<string, LearnedMachineTemplate>();

    for (const item of inventory) {
      const cleanName = item.name.trim();
      if (!cleanName) continue;
      const key = stripAccentsLower(cleanName);
      if (!map.has(key)) {
        map.set(key, {
          id: `inv:${item.id}`,
          source: 'Kho',
          name: cleanName,
          price: item.price,
          condition: item.condition,
          imageUrl: item.imageUrl || item.imageUrls?.[0],
          imageUrls: item.imageUrls,
          videoUrl: item.videoUrl,
          warranty: item.warranty,
          productionYear: item.productionYear,
        });
      }
    }

    for (const ord of orders) {
      const cleanName = ord.productName.trim();
      if (!cleanName) continue;
      const key = stripAccentsLower(cleanName);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          id: `ord:${ord.id}`,
          source: 'Đơn hàng',
          name: cleanName,
          price: ord.totalPrice,
          condition: ord.warranty?.trim()
            ? `Bảo hành ${ord.warranty.trim()}`
            : DEFAULT_MACHINE_CONDITION,
          imageUrl: ord.productImage,
          warranty: ord.warranty,
        });
      } else {
        if (!existing.imageUrl && ord.productImage) {
          existing.imageUrl = ord.productImage;
        }
        if (existing.price <= 0 && ord.totalPrice > 0) {
          existing.price = ord.totalPrice;
        }
      }
    }

    return Array.from(map.values());
  }, [inventory, orders]);

  const handleSelectLearnedTemplate = (templateId: string) => {
    const found = learnedTemplates.find((m) => m.id === templateId);
    if (!found) return;
    setName(found.name);
    setCategory(inferMachineCategory(found.name, classification.inventoryTypes));
    setCategoryManual(false);
    if (found.price > 0) {
      setPriceDisplay(formatMoneyInput(found.price));
    }
    if (found.condition) {
      setCondition(found.condition);
    }
    setImageUrls(found.imageUrls?.length ? found.imageUrls : found.imageUrl ? [found.imageUrl] : []);
    setVideoUrl(found.videoUrl || '');
    setWarranty(found.warranty || '');
    setProductionYear(found.productionYear || '');
  };

  const readFileAsDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không đọc được tệp.'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Tệp rỗng.'));
    reader.readAsDataURL(file);
  });

  const persistVideoFile = async (file: File): Promise<string> => {
    if (!file.type.startsWith('video/')) throw new Error('Vui lòng chọn tệp video hợp lệ.');
    if (file.size > 25 * 1024 * 1024) throw new Error('Video vượt quá 25 MB. Vui lòng chọn video ngắn hơn.');
    const dataUrl = await readFileAsDataUrl(file);
    if (Capacitor.isNativePlatform()) {
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'machine-video.mp4';
      const path = `inventory-media/${Date.now()}-${safeName}`;
      await Filesystem.writeFile({ path, data: base64, directory: Directory.Data, recursive: true });
      const saved = await Filesystem.getUri({ path, directory: Directory.Data });
      return Capacitor.convertFileSrc(saved.uri);
    }
    if (file.size > 3 * 1024 * 1024) {
      throw new Error('Trên trình duyệt, video tối đa 3 MB; trong APK Android hỗ trợ đến 25 MB.');
    }
    return dataUrl;
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter((file) => file.type.startsWith('image/'));
    if (!files.length) return;
    setMediaError('');
    try {
      const compressed = await Promise.all(files.map((file) => compressImageFileToDataUrl(file)));
      setImageUrls((prev) => [...prev, ...compressed].slice(0, 8));
    } catch (error) {
      setMediaError(error instanceof Error ? error.message : 'Không thể tải ảnh.');
    } finally {
      e.target.value = '';
    }
  };

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaError('');
    try {
      const savedUrl = await persistVideoFile(file);
      setVideoUrl(savedUrl);
    } catch (error) {
      setMediaError(error instanceof Error ? error.message : 'Không thể lưu video.');
    } finally {
      e.target.value = '';
    }
  };

  const handleEditItem = (item: InventoryItem) => {
    // Fill every editable field from the exact record before moving focus to the form.
    setEditingItemId(item.id);
    setInventoryFormOpen(true);
    setName(item.name || '');
    setPriceDisplay(formatMoneyInput(item.price || 0));
    setStock(String(Math.max(1, item.stock || 1)));
    setCondition(item.condition || '');
    setImageUrls(item.imageUrls?.length ? item.imageUrls : item.imageUrl ? [item.imageUrl] : []);
    setVideoUrl(item.videoUrl || '');
    setProductionYear(item.productionYear || '');
    setWarranty(item.warranty || '');
    const inferred = inferMachineCategory(item.name || '', classification.inventoryTypes);
    const savedCategory = item.category?.trim() || inferred;
    if (item.category?.trim() && !classification.inventoryTypes.some(c => c.name === item.category?.trim())) {
      onClassificationChange({ ...classification, inventoryTypes: [...classification.inventoryTypes, { id: `legacy-${Date.now()}`, name: item.category.trim(), keywords: [] }] });
    }
    setCategory(savedCategory);
    setCategoryManual(Boolean(item.categoryManual) || (Boolean(item.category) && savedCategory !== inferred));
    setMediaError('');
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      formRef.current?.querySelector<HTMLInputElement>('input[name="machine-name"]')?.focus({ preventScroll: true });
    });
  };

  const resetInventoryForm = () => {
    setInventoryFormOpen(false);
    setEditingItemId(null);
    setName('');
    setPriceDisplay('0');
    setStock('1');
    setCondition(DEFAULT_MACHINE_CONDITION);
    setImageUrls([]);
    setVideoUrl('');
    setProductionYear('');
    setWarranty('');
    setCategory('Khác');
    setCategoryManual(false);
    setMediaError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericPrice = parseMoneyInput(priceDisplay);
    if (!name.trim() || numericPrice <= 0) return;
    const payload = {
      name: name.trim(),
      price: numericPrice,
      stock: Math.max(1, parseInt(stock, 10) || 1),
      imageUrl: imageUrls[0] || undefined,
      imageUrls: imageUrls.length ? imageUrls : undefined,
      videoUrl: videoUrl || undefined,
      productionYear: productionYear.trim() || undefined,
      warranty: warranty.trim() || undefined,
      condition: condition.trim() || undefined,
      category: category.trim() || 'Khác',
      categoryManual,
    };
    if (editingItemId) {
      onUpdateItem(editingItemId, payload);
      onSpeakAction(`Đã cập nhật máy ${payload.name}`);
    } else {
      onAddItem(payload);
    }
    resetInventoryForm();
  };

  const searchClean = stripAccentsLower(search).replace(/\s+/g, ' ').trim();
  const filtered = inventory.filter((item) => {
    const matchesSearch = !searchClean || [item.name, item.condition, item.productionYear, item.warranty, item.category]
      .some((value) => stripAccentsLower(String(value || '')).replace(/\s+/g, ' ').includes(searchClean));
    const itemCategory = item.category?.trim() || inferMachineCategory(item.name, classification.inventoryTypes);
    return matchesSearch && (selectedCategory === 'Tất cả' || itemCategory === selectedCategory);
  });

  return (
    <div className="space-y-4 pb-28">
      {/* Add Machine form: independent Liquid Glass portal, closed by default */}
      {inventoryFormOpen && createPortal(
        <div className="fixed inset-0 z-[2147483002] flex items-center justify-center bg-slate-950/50 backdrop-blur-md p-3 sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setInventoryFormOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-label={editingItemId ? 'Sửa máy trong kho' : 'Thêm máy vào kho'} className="relative flex w-full max-w-2xl max-h-[88dvh] min-h-0 flex-col overflow-hidden rounded-[28px] p-3 sm:p-5 shadow-2xl" style={{ background: 'var(--app-card-bg, rgba(235,244,255,.94))', border: '1px solid rgba(255,255,255,.72)', backdropFilter: 'blur(28px)' }}>
      <form ref={formRef} onSubmit={handleSubmit} onFocusCapture={(event) => { if (event.target instanceof HTMLElement && event.target.matches('input, textarea, select')) scrollInventoryFieldIntoView(event.target); }} className="app-card min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 pb-[180px] space-y-4 scroll-mt-4" style={{ WebkitOverflowScrolling: 'touch' }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
          <Icon3D name="inventory" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">{editingItemId ? 'Sửa thông tin máy trong kho' : 'Thêm máy vào kho'}</h2>
            <p className="text-xs app-text-muted whitespace-normal break-words">Lưu máy ngành giày da, ba lô, túi xách để tạo đơn nhanh.</p>
          </div>
          </div>
          <button type="button" onClick={() => setInventoryFormOpen(false)} className="btn-glass-secondary shrink-0 min-h-[40px] px-3 text-xs font-bold">Đóng</button>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">
            Gợi ý từ máy đã tạo ({learnedTemplates.length})
          </label>
          <select
            aria-label="Chọn nhanh từ máy đã tạo trong Kho và Đơn hàng"
            value=""
            onChange={(e) => handleSelectLearnedTemplate(e.target.value)}
            className="w-full min-h-[42px] px-3 text-xs app-input cursor-pointer"
          >
            <option value="">
              {learnedTemplates.length > 0
                ? `-- Chọn từ Kho & Đơn đã tạo (${learnedTemplates.length}) --`
                : '-- Chưa có gợi ý (tự học từ Kho & Đơn đã tạo) --'}
            </option>
            {learnedTemplates.map((m) => (
              <option key={m.id} value={m.id}>
                [{m.source}] {m.name}
                {m.price > 0 ? ` (${formatVND(m.price)})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Tên máy / Model</label>
          <input
            type="text"
            required
            autoComplete="off"
            name="machine-name"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder="Nhập tên máy anh bán..."
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold">Giá bán (VNĐ)</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                required
                value={priceDisplay}
                onChange={(e) => setPriceDisplay(formatMoneyInput(e.target.value))}
                placeholder="5.000.000"
                className="w-full min-h-[44px] pl-3.5 pr-8 text-sm font-mono font-bold tabular-nums app-input"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold app-text-muted">
                ₫
              </span>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold">Số lượng</label>
            <input
              type="number"
              min={1}
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              className="w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Tình trạng / Ghi chú</label>
          <textarea
            rows={2}
            value={condition}
            onChange={(e) => { const next = e.target.value; setCondition(next); if (!categoryManual) setCategory(inferInventoryCategory({ name, condition: next, warranty }, classification.inventoryTypes)); }}
            placeholder="VD: Mới 100%, mô tơ liền trục, bảo hành 12 tháng"
            className="w-full min-h-[72px] resize-y whitespace-normal break-words px-3.5 py-2.5 text-sm leading-relaxed app-input"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Phân loại máy</label>
          <div className="flex gap-2">
          <select
            value={availableCategories.includes(category) ? category : 'Khác'}
            onChange={(e) => {
              const next = e.target.value;
              setCategoryManual(true);
              setCategory(next);
            }}
            className="flex-1 min-w-0 min-h-[44px] px-3.5 text-sm app-input"
          >
            {availableCategories.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <button type="button" onClick={() => setCategoryManagerOpen(true)} className="btn-glass-secondary px-3 text-xs font-bold">+ Thêm</button>
          </div>
          {!categoryManual && <p className="text-[11px] app-text-muted">Tự nhận diện theo tên máy. Anh có thể chọn phân loại khác để ghi đè.</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold">Năm sản xuất</label>
            <input
              type="number"
              inputMode="numeric"
              min={1950}
              max={new Date().getFullYear() + 1}
              value={productionYear}
              onChange={(e) => setProductionYear(e.target.value)}
              placeholder="Ví dụ: 2024"
              className="w-full min-h-[44px] px-3.5 text-sm app-input"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold">Thời gian bảo hành</label>
            <input
              type="text"
              value={warranty}
              onChange={(e) => { const next = e.target.value; setWarranty(next); if (!categoryManual) setCategory(inferInventoryCategory({ name, condition, warranty: next }, classification.inventoryTypes)); }}
              placeholder="Để trống nếu không có"
              className="w-full min-h-[44px] px-3.5 text-sm app-input"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold block">Hình ảnh máy</label>
          <label className="btn-glass-secondary min-h-[48px] px-4 py-2.5 flex items-center justify-center gap-2.5 text-sm font-bold cursor-pointer">
            <Icon3D name="camera" size={28} />
            <span>{imageUrls.length ? `Thêm ảnh máy (${imageUrls.length}/8)` : 'Thêm hình ảnh máy'}</span>
            <input type="file" accept="image/*" multiple onChange={handleImageUpload} className="hidden" />
          </label>
          {imageUrls.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {imageUrls.map((url, index) => (
                <div key={`${index}-${url.slice(0, 20)}`} className="relative">
                  <img src={url} alt={`Ảnh máy ${index + 1}`} className="w-full h-24 object-cover rounded-xl border border-white/60" />
                  <button type="button" onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== index))} aria-label={`Xóa ảnh ${index + 1}`} className="absolute top-1 right-1 rounded-full bg-slate-900/80 text-white w-6 h-6 text-xs">×</button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold block">Video máy (không bắt buộc)</label>
          <label className="btn-glass-secondary min-h-[48px] px-4 py-2.5 flex items-center justify-center gap-2.5 text-sm font-bold cursor-pointer">
            <Icon3D name="web" size={28} />
            <span>{videoUrl ? 'Đã thêm video máy' : 'Thêm video máy'}</span>
            <input type="file" accept="video/*" onChange={handleVideoUpload} className="hidden" />
          </label>
          {videoUrl && <video src={videoUrl} controls playsInline preload="metadata" className="w-full max-h-48 rounded-xl bg-black" />}
          {mediaError && <p role="alert" className="text-xs font-semibold text-red-600">{mediaError}</p>}
        </div>

        <button
          type="submit"
          className="btn-glass-3d w-full min-h-[48px] px-4 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Icon3D name="save" size={28} />
          <span>{editingItemId ? 'Lưu thay đổi' : 'Lưu máy vào kho'}</span>
        </button>
        {editingItemId && (
          <button type="button" onClick={resetInventoryForm} className="btn-glass-secondary w-full min-h-[44px] px-4 text-sm font-bold">
            Hủy sửa
          </button>
        )}
      </form>
          </div>
        </div>,
        document.body
      )}

      {/* Saved inventory is the default view */}
      <div className="space-y-4">
        <div className="app-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold">Danh sách máy trong kho ({inventory.length})</h2>
            <p className="text-xs app-text-muted">
              Tổng số lượng: {inventory.reduce((s, i) => s + i.stock, 0)} máy
            </p>
          </div>
          <div className="flex items-center gap-2 justify-end flex-wrap">
            <button type="button" onClick={() => { resetInventoryForm(); setInventoryFormOpen(true); }} className="btn-glass-3d min-h-[38px] px-4 text-xs font-extrabold">+ Thêm máy</button>
            <div className="inline-flex rounded-full border border-white/40 bg-white/35 p-1 shadow-inner" role="group" aria-label="Chế độ hiển thị kho hàng">
              <button type="button" onClick={() => setInventoryViewMode('list')} aria-pressed={inventoryViewMode === 'list'} className={`min-h-[34px] rounded-full px-3 text-[11px] font-bold ${inventoryViewMode === 'list' ? 'bg-violet-600 text-white shadow' : 'app-text-muted'}`}>1 cột</button>
              <button type="button" onClick={() => setInventoryViewMode('grid')} aria-pressed={inventoryViewMode === 'grid'} className={`min-h-[34px] rounded-full px-3 text-[11px] font-bold ${inventoryViewMode === 'grid' ? 'bg-violet-600 text-white shadow' : 'app-text-muted'}`}>2 cột</button>
            </div>
          </div>
          <div className="relative w-full sm:w-64 flex items-center gap-2">
            <Icon3D name="search" size={36} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên máy..."
              className="w-full min-h-[42px] px-3.5 text-sm app-input"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 touch-pan-x" role="group" aria-label="Lọc phân loại máy">
          {['Tất cả', ...availableCategories].map((value) => {
            const count = value === 'Tất cả' ? inventory.length : inventory.filter((item) => (item.category?.trim() || inferMachineCategory(item.name, classification.inventoryTypes)) === value).length;
            return <button key={value} type="button" onClick={() => setSelectedCategory(value)} aria-pressed={selectedCategory === value} className={`shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-bold border ${selectedCategory === value ? 'bg-violet-600 text-white border-violet-600' : 'btn-glass-secondary'}`}>{value} ({count})</button>;
          })}
          <button type="button" onClick={() => setCategoryManagerOpen(true)} className="shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-extrabold btn-glass-3d">+ Thêm loại</button>
          <button type="button" onClick={onRerunCategorization} className="shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-bold btn-glass-secondary">Chạy lại tự động phân loại</button>
        </div>
        <CategoryManagerModal open={categoryManagerOpen} title="Quản lý loại máy" categories={classification.inventoryTypes} onClose={() => setCategoryManagerOpen(false)} onSave={handleSaveInventoryTypes} />

        {filtered.length === 0 ? (
          <div className="app-card p-10 text-center space-y-3">
            <Icon3D name="inventory" size={48} />
            <p className="text-sm app-text-muted">Không tìm thấy máy nào phù hợp trong kho.</p>
          </div>
        ) : (
          <div className={`grid gap-4 ${inventoryViewMode === 'grid' ? 'grid-cols-2 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {filtered.map((item) => (
              <div key={item.id} className="app-card app-card-interactive overflow-hidden flex flex-col">
                <div className={`${inventoryViewMode === 'grid' ? 'aspect-[5/4]' : 'aspect-[4/3]'} w-full bg-white/30 relative overflow-hidden`}>
                  {(item.imageUrls?.[0] || item.imageUrl) ? (
                    <img
                      src={item.imageUrls?.[0] || item.imageUrl}
                      alt={item.name}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center app-text-muted gap-2">
                      <Icon3D name="inventory" size={48} />
                      <span className="text-xs font-semibold">Chưa có ảnh</span>
                    </div>
                  )}
                </div>
                {(item.imageUrls?.length || 0) > 1 && (
                  <div className="px-3 pt-2 flex gap-2 overflow-x-auto">
                    {item.imageUrls!.slice(1, 5).map((url, index) => (
                      <img key={`${item.id}-thumb-${index}`} src={url} alt={`Ảnh phụ ${index + 2} của ${item.name}`} className="w-14 h-12 rounded-lg object-cover border border-white/70 shrink-0" />
                    ))}
                  </div>
                )}

                <div className={`${inventoryViewMode === 'grid' ? 'p-2.5 gap-2' : 'p-4 gap-3'} flex-1 flex flex-col justify-between min-w-0`}>
                  <div>
                    <div className="text-xs app-text-muted font-semibold">
                      Còn {item.stock} máy{item.condition ? ` · ${item.condition}` : ''}
                    </div>
                    <div className="mt-1"><span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold bg-violet-100/70 text-violet-800">{item.category?.trim() || inferMachineCategory(item.name, classification.inventoryTypes)}</span></div>
                    <h3 className={`font-extrabold mt-1 leading-snug break-words ${inventoryViewMode === 'grid' ? 'text-sm' : 'text-base'}`}>{item.name}</h3>
                    <p className={`font-extrabold font-mono tabular-nums mt-1.5 text-purple-700 dark:text-purple-300 break-words ${inventoryViewMode === 'grid' ? 'text-sm' : 'text-lg'}`}>
                      {formatVND(item.price)}
                    </p>
                    {(item.productionYear || item.warranty) && (
                      <p className="mt-1 text-[11px] app-text-muted">
                        {[item.productionYear ? `Năm SX ${item.productionYear}` : '', item.warranty ? `Bảo hành ${item.warranty}` : ''].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {item.videoUrl && <video src={item.videoUrl} controls playsInline preload="metadata" className="mt-2 w-full max-h-36 rounded-xl bg-black" />}
                  </div>

                  <div className={`flex items-center gap-2 pt-2 border-t border-white/40 ${inventoryViewMode === 'grid' ? 'flex-wrap' : ''}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onSpeakAction(`Chọn ${item.name} để tạo đơn`);
                        onQuickCreateOrder(item);
                      }}
                      className={`btn-glass-3d flex-1 min-h-[42px] px-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${inventoryViewMode === 'grid' ? 'basis-full whitespace-normal' : 'whitespace-nowrap'}`}
                    >
                      <Icon3D name="orders" size={28} />
                      <span>Tạo đơn ngay</span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => { event.preventDefault(); event.stopPropagation(); handleEditItem(item); }}
                      aria-label={`Sửa ${item.name}`}
                      title={`Sửa ${item.name}`}
                      className="btn-glass-secondary relative z-20 pointer-events-auto touch-manipulation min-h-[42px] min-w-[42px] flex items-center justify-center cursor-pointer"
                    >
                      <Icon3D name="edit" size={28} />
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setPendingDeleteItem(item);
                      }}
                      onPointerDown={(event) => event.stopPropagation()}
                      aria-label={`Xóa ${item.name}`}
                      title={`Xóa ${item.name}`}
                      className="btn-glass-secondary relative z-20 pointer-events-auto touch-manipulation min-h-[42px] min-w-[42px] flex items-center justify-center cursor-pointer border border-red-300/60 bg-red-100/60 text-red-600"
                    >
                      <Icon3D name="trash" size={28} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {pendingDeleteItem && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/45 backdrop-blur-md p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingDeleteItem(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="inventory-delete-title" className="w-full max-w-md rounded-[28px] border border-white/60 bg-white/85 dark:bg-slate-900/90 p-5 shadow-[0_24px_80px_rgba(30,20,80,0.35)] backdrop-blur-2xl">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 shrink-0 rounded-2xl bg-red-500/15 flex items-center justify-center"><Icon3D name="trash" size={34} /></div>
              <div className="min-w-0"><h3 id="inventory-delete-title" className="text-base font-extrabold">Xác nhận xóa máy?</h3><p className="text-xs app-text-muted">Máy chỉ bị xóa sau khi anh xác nhận.</p></div>
            </div>
            <div className="mt-4 rounded-2xl border border-white/50 bg-white/45 dark:bg-white/5 p-3">
              <p className="font-extrabold break-words">{pendingDeleteItem.name}</p>
              <p className="mt-1 text-sm app-text-muted">Mã: {pendingDeleteItem.id} · Giá: {formatVND(pendingDeleteItem.price)}</p>
              <p className="text-xs app-text-muted">Tồn kho: {pendingDeleteItem.stock} máy</p>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setPendingDeleteItem(null)} className="btn-glass-secondary min-h-[44px] rounded-full px-4 text-sm font-bold">Hủy</button>
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const target = pendingDeleteItem;
                  if (!target) return;
                  onDeleteItem(target.id);
                  setPendingDeleteItem(null);
                }}
                className="relative z-10 pointer-events-auto touch-manipulation min-h-[44px] rounded-full bg-gradient-to-r from-red-600 to-rose-500 px-4 text-sm font-extrabold text-white shadow-lg shadow-red-500/25"
              >Xác nhận xóa</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
