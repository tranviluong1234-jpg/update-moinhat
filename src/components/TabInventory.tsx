import React, { useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { InventoryItem, Order } from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import { compressImageFileToDataUrl, formatMoneyInput, formatVND, parseMoneyInput } from '../utils/format';
import { Icon3D } from './Icon3D';

interface TabInventoryProps {
  inventory: InventoryItem[];
  orders: Order[];
  onAddItem: (item: Omit<InventoryItem, 'id' | 'createdAt'>) => void;
  onUpdateItem: (id: string, item: Omit<InventoryItem, 'id' | 'createdAt'>) => void;
  onDeleteItem: (id: string) => void;
  onQuickCreateOrder: (item: InventoryItem) => void;
  onSpeakAction: (text: string) => void;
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
const BUILT_IN_MACHINE_CATEGORIES = ['Máy chặt', 'Máy may', 'Máy gò mũi', 'Máy in', 'Máy ép đế', 'Khác'];
const CUSTOM_CATEGORY_VALUE = '__custom_category__';

const inferMachineCategory = (value: string): string => {
  const clean = stripAccentsLower(String(value || '')).replace(/\s+/g, ' ').trim();
  const rules: Array<[RegExp, string]> = [
    [/\bmay\s*chat\b/, 'Máy chặt'],
    [/\bmay\s*may\b/, 'Máy may'],
    [/\bmay\s*go\s*m(ui|ui)\b/, 'Máy gò mũi'],
    [/\bmay\s*in\b/, 'Máy in'],
    [/\bmay\s*ep\s*de\b/, 'Máy ép đế'],
  ];
  return rules.find(([pattern]) => pattern.test(clean))?.[1] || 'Khác';
};

export const TabInventory: React.FC<TabInventoryProps> = ({
  inventory,
  orders,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onQuickCreateOrder,
  onSpeakAction,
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
  const [customCategory, setCustomCategory] = useState('');
  const [categoryManual, setCategoryManual] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('Tất cả');
  const formRef = useRef<HTMLFormElement | null>(null);

  const handleNameChange = (nextName: string) => {
    setName(nextName);
    if (!categoryManual) setCategory(inferMachineCategory(nextName));
  };

  const availableCategories = useMemo(() => {
    const values = new Set<string>(BUILT_IN_MACHINE_CATEGORIES);
    inventory.forEach((item) => { if (item.category?.trim()) values.add(item.category.trim()); });
    return Array.from(values);
  }, [inventory]);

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
    setCategory(inferMachineCategory(found.name));
    setCategoryManual(false);
    setCustomCategory('');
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
    setName(item.name || '');
    setPriceDisplay(formatMoneyInput(item.price || 0));
    setStock(String(Math.max(1, item.stock || 1)));
    setCondition(item.condition || '');
    setImageUrls(item.imageUrls?.length ? item.imageUrls : item.imageUrl ? [item.imageUrl] : []);
    setVideoUrl(item.videoUrl || '');
    setProductionYear(item.productionYear || '');
    setWarranty(item.warranty || '');
    const inferred = inferMachineCategory(item.name || '');
    const savedCategory = item.category?.trim() || inferred;
    setCategory(savedCategory);
    setCategoryManual(Boolean(item.categoryManual) || (Boolean(item.category) && savedCategory !== inferred));
    setCustomCategory('');
    setMediaError('');
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      formRef.current?.querySelector<HTMLInputElement>('input[name="machine-name"]')?.focus({ preventScroll: true });
    });
  };

  const resetInventoryForm = () => {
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
    setCustomCategory('');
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
      category: (category === CUSTOM_CATEGORY_VALUE ? customCategory.trim() : category.trim()) || 'Khác',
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
    const itemCategory = item.category?.trim() || inferMachineCategory(item.name);
    return matchesSearch && (selectedCategory === 'Tất cả' || itemCategory === selectedCategory);
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      {/* Add Machine Liquid Glass Form */}
      <form ref={formRef} onSubmit={handleSubmit} className="app-card p-5 space-y-4 scroll-mt-4">
        <div className="flex items-center gap-3">
          <Icon3D name="inventory" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">{editingItemId ? 'Sửa thông tin máy trong kho' : 'Thêm máy vào kho'}</h2>
            <p className="text-xs app-text-muted">Lưu máy ngành giày da, ba lô, túi xách để tạo đơn nhanh.</p>
          </div>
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
            list="inventory-machine-suggestions"
            name="machine-name"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder="Nhập tên máy anh bán..."
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />
          <datalist id="inventory-machine-suggestions">
            {learnedTemplates.map((m) => (
              <option key={m.id} value={m.name} />
            ))}
          </datalist>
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
          <input
            type="text"
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
            placeholder="VD: Mới 100%, mô tơ liền trục, bảo hành 12 tháng"
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold">Phân loại máy</label>
          <select
            value={category === CUSTOM_CATEGORY_VALUE || (!availableCategories.includes(category) && category !== 'Khác') ? CUSTOM_CATEGORY_VALUE : category}
            onChange={(e) => {
              const next = e.target.value;
              setCategoryManual(true);
              setCategory(next);
              if (next !== CUSTOM_CATEGORY_VALUE) setCustomCategory('');
            }}
            className="w-full min-h-[44px] px-3.5 text-sm app-input"
          >
            {availableCategories.map((value) => <option key={value} value={value}>{value}</option>)}
            <option value={CUSTOM_CATEGORY_VALUE}>+ Tự thêm phân loại...</option>
          </select>
          {(category === CUSTOM_CATEGORY_VALUE || (!availableCategories.includes(category) && category !== 'Khác')) && (
            <input
              type="text"
              value={customCategory || (category !== CUSTOM_CATEGORY_VALUE ? category : '')}
              onChange={(e) => { setCustomCategory(e.target.value); setCategory(CUSTOM_CATEGORY_VALUE); setCategoryManual(true); }}
              placeholder="Nhập tên phân loại riêng"
              className="w-full min-h-[42px] px-3.5 text-sm app-input"
            />
          )}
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
              onChange={(e) => setWarranty(e.target.value)}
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

      {/* Inventory Grid */}
      <div className="lg:col-span-2 space-y-4">
        <div className="app-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold">Danh sách máy trong kho ({inventory.length})</h2>
            <p className="text-xs app-text-muted">
              Tổng số lượng: {inventory.reduce((s, i) => s + i.stock, 0)} máy
            </p>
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

        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 touch-pan-x" role="group" aria-label="Lọc phân loại máy">
          {['Tất cả', ...availableCategories].map((value) => {
            const count = value === 'Tất cả'
              ? inventory.length
              : inventory.filter((item) => (item.category?.trim() || inferMachineCategory(item.name)) === value).length;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setSelectedCategory(value)}
                aria-pressed={selectedCategory === value}
                className={`shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-bold border transition-colors cursor-pointer ${selectedCategory === value ? 'bg-violet-600 text-white border-violet-600' : 'btn-glass-secondary'}`}
              >
                {value} ({count})
              </button>
            );
          })}
        </div>

        {filtered.length === 0 ? (
          <div className="app-card p-10 text-center space-y-3">
            <Icon3D name="inventory" size={48} />
            <p className="text-sm app-text-muted">Không tìm thấy máy nào phù hợp trong kho.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {filtered.map((item) => (
              <div key={item.id} className="app-card app-card-interactive overflow-hidden flex flex-col">
                <div className="aspect-[4/3] w-full bg-white/30 relative overflow-hidden">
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

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-xs app-text-muted font-semibold">
                      Còn {item.stock} máy{item.condition ? ` · ${item.condition}` : ''}
                    </div>
                    <div className="mt-1"><span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold bg-violet-100/70 text-violet-800">{item.category?.trim() || inferMachineCategory(item.name)}</span></div>
                    <h3 className="font-extrabold text-base mt-1 leading-snug">{item.name}</h3>
                    <p className="text-lg font-extrabold font-mono tabular-nums mt-1.5 text-purple-700 dark:text-purple-300">
                      {formatVND(item.price)}
                    </p>
                    {(item.productionYear || item.warranty) && (
                      <p className="mt-1 text-[11px] app-text-muted">
                        {[item.productionYear ? `Năm SX ${item.productionYear}` : '', item.warranty ? `Bảo hành ${item.warranty}` : ''].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {item.videoUrl && <video src={item.videoUrl} controls playsInline preload="metadata" className="mt-2 w-full max-h-36 rounded-xl bg-black" />}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-white/40">
                    <button
                      type="button"
                      onClick={() => {
                        onSpeakAction(`Chọn ${item.name} để tạo đơn`);
                        onQuickCreateOrder(item);
                      }}
                      className="btn-glass-3d flex-1 min-h-[42px] px-3 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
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
                      onClick={() => {
                        onDeleteItem(item.id);
                      }}
                      aria-label={`Xóa ${item.name}`}
                      className="btn-glass-secondary min-h-[42px] min-w-[42px] flex items-center justify-center cursor-pointer"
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
    </div>
  );
};
