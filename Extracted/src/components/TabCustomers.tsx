import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarReminderRecord, Customer, GoogleUserProfile, Order } from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import { registerBackModalHandler } from '../utils/backNavigation';
import { formatVND, normalizeVNPhone, normalizeVNPhoneInput, normalizeVietnameseAddress, normalizeVietnamesePersonName } from '../utils/format';
import { buildGoogleCalendarPrefillUrl } from '../services/googleCalendar';
import { nativeCallPhone, nativeOpenZalo, nativePickContactPhone } from '../utils/capacitorBridge';
import { showFloatingToast } from '../services/toastBus';
import { Icon3D } from './Icon3D';
import { OsmMapModal } from './OsmMapModal';
import { CategoryManagerModal } from './CategoryManagerModal';
import { ClassificationConfig, inferCustomerCategory } from '../services/classificationStore';

export interface CustomerCalendarSyncActionResult {
  ok: boolean;
  authRequired?: boolean;
  syncedCount: number;
  needsConfirmCount: number;
  message: string;
}

interface TabCustomersProps {
  customers: Customer[];
  orders: Order[];
  calendarReminders: CalendarReminderRecord[];
  googleProfile: GoogleUserProfile | null;
  hasGoogleAccessToken: boolean;
  shopAddress?: string;
  shopLat?: number;
  shopLon?: number;
  shopAddressConfigured?: boolean;
  onOpenShopSettings?: () => void;
  onOrderForCustomer: (customer: Customer) => void;
  onEditOrder?: (order: Order) => void;
  onDeleteOrder?: (orderId: string) => void;
  onSaveCustomer?: (customerId: string, patch: Pick<Customer, 'name' | 'phone' | 'address'>) => void;
  onDeleteCustomer?: (customerId: string) => void;
  onSyncAllContacts?: () => Promise<{ added: number; updated: number; failed: number; skipped: number }>; 
  onSpeakAction: (text: string) => void;
  onSyncCustomerCalendar: (
    customer: Customer,
    options?: { allowPatchExisting?: boolean }
  ) => Promise<CustomerCalendarSyncActionResult>;
  onSignInAndSyncCustomer: (customer: Customer) => Promise<CustomerCalendarSyncActionResult>;
  onSyncSingleReminder: (
    reminder: CalendarReminderRecord,
    allowPatchExisting?: boolean
  ) => Promise<{ ok: boolean; authRequired?: boolean; message: string }>;
  classification: ClassificationConfig;
  onClassificationChange: (next: ClassificationConfig) => void;
  onUpdateCustomerCategory: (customerId: string, category: string, manual: boolean) => void;
  onRerunCategorization: () => void;
}

function doesRecordBelongToCustomer(
  rec: { phone?: string; customerName: string },
  customer: Customer
): boolean {
  const cPhone = normalizeVNPhone(customer.phone || '');
  const rPhone = normalizeVNPhone(rec.phone || '');
  if (cPhone && rPhone && cPhone === rPhone) return true;
  return stripAccentsLower(rec.customerName) === stripAccentsLower(customer.name);
}

const GoogleLogoSvg: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const TabCustomers: React.FC<TabCustomersProps> = ({
  customers,
  orders,
  calendarReminders,
  googleProfile,
  hasGoogleAccessToken,
  shopAddress,
  shopLat,
  shopLon,
  shopAddressConfigured = false,
  onOpenShopSettings,
  onOrderForCustomer,
  onEditOrder,
  onDeleteOrder,
  onSaveCustomer,
  onDeleteCustomer,
  onSyncAllContacts,
  onSpeakAction,
  onSyncCustomerCalendar,
  onSignInAndSyncCustomer,
  onSyncSingleReminder,
  classification,
  onClassificationChange,
  onUpdateCustomerCategory,
  onRerunCategorization,
}) => {
  const [search, setSearch] = useState('');
  const [selectedGroup, setSelectedGroup] = useState('Tất cả');
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);
  useEffect(() => { if (selectedGroup !== 'Tất cả' && !classification.customerGroups.some(g => g.name === selectedGroup)) setSelectedGroup('Tất cả'); }, [classification.customerGroups, selectedGroup]);
  const [mapTarget, setMapTarget] = useState<Customer | null>(null);
  const [calendarTarget, setCalendarTarget] = useState<Customer | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string>('');
  const [confirmPatchPending, setConfirmPatchPending] = useState(false);
  const [heldCustomerId, setHeldCustomerId] = useState<string | null>(null);
  const [confirmDeleteOrderId, setConfirmDeleteOrderId] = useState<string | null>(null);
  const [confirmDeleteCustomerId, setConfirmDeleteCustomerId] = useState<string | null>(null);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [customerEditError, setCustomerEditError] = useState('');
  const [contactSyncBusy, setContactSyncBusy] = useState(false);
  const [contactSyncSummary, setContactSyncSummary] = useState('');
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);

  const clearCustomerHold = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
  };

  const startCustomerHold = (event: React.PointerEvent<HTMLDivElement>, customerId: string) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [role="button"]')) return;
    clearCustomerHold();
    holdStartRef.current = { x: event.clientX, y: event.clientY };
    holdTimerRef.current = setTimeout(() => {
      setHeldCustomerId(customerId);
      setConfirmDeleteOrderId(null);
      holdTimerRef.current = null;
    }, 600);
  };

  const moveCustomerHold = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!holdTimerRef.current || !holdStartRef.current) return;
    const dx = event.clientX - holdStartRef.current.x;
    const dy = event.clientY - holdStartRef.current.y;
    if (Math.hypot(dx, dy) > 10) clearCustomerHold();
  };

  const beginEditCustomer = (customer: Customer) => {
    setHeldCustomerId(null);
    setConfirmDeleteCustomerId(null);
    setCustomerEditError('');
    setEditingCustomer({ ...customer });
  };

  const saveEditedCustomer = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingCustomer) return;
    const name = normalizeVietnamesePersonName(editingCustomer.name);
    const phone = normalizeVNPhoneInput(editingCustomer.phone || '');
    const address = normalizeVietnameseAddress(editingCustomer.address || '');
    if (!name) {
      setCustomerEditError('Vui lòng nhập tên khách hàng.');
      return;
    }
    setCustomerEditError('');
    onSaveCustomer?.(editingCustomer.id, { name, phone, address });
    setEditingCustomer(null);
    showFloatingToast({ severity: 'success', title: 'Đã cập nhật khách hàng', message: name });
  };

  const pickCustomerPhone = async () => {
    setCustomerEditError('');
    const picked = await nativePickContactPhone();
    if (picked?.picked && picked.phone && editingCustomer) {
      setEditingCustomer((current) => current ? {
        ...current,
        phone: normalizeVNPhoneInput(picked.phone),
        name: current.name.trim() ? current.name : normalizeVietnamesePersonName(picked.name || ''),
      } : current);
      return;
    }
    if (picked?.cancelled) return;
    setCustomerEditError(picked?.error || 'Không mở được danh bạ Android. Hãy thử lại trên thiết bị.');
  };

  useEffect(() => {
    if (!calendarTarget) return;
    return registerBackModalHandler('customers-calendar-modal', () => {
      setCalendarTarget(null);
      return true;
    });
  }, [calendarTarget]);

  useEffect(() => {
    if (!editingCustomer) return;
    return registerBackModalHandler('customers-edit-modal', () => {
      setEditingCustomer(null);
      setCustomerEditError('');
      return true;
    });
  }, [editingCustomer]);

  const filtered = customers.filter((c) => {
    const matchesSearch = c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search) || c.lastProduct.toLowerCase().includes(search.toLowerCase());
    const group = c.category || inferCustomerCategory(c, orders, classification.customerGroups);
    return matchesSearch && (selectedGroup === 'Tất cả' || group === selectedGroup);
  });

  const customerReminders = useMemo(() => {
    if (!calendarTarget) return [];
    const matchingOrderIds = new Set(
      orders
        .filter((o) => doesRecordBelongToCustomer(o, calendarTarget))
        .map((o) => o.id)
    );
    return calendarReminders
      .filter(
        (r) =>
          matchingOrderIds.has(r.orderId) ||
          doesRecordBelongToCustomer(r, calendarTarget)
      )
      .sort((a, b) => {
        if (a.targetDateIso !== b.targetDateIso) {
          return a.targetDateIso.localeCompare(b.targetDateIso);
        }
        return a.type === 'delivery' ? -1 : 1;
      });
  }, [calendarTarget, calendarReminders, orders]);

  const customerOrdersWithoutWarranty = useMemo(() => {
    if (!calendarTarget) return [];
    return orders.filter(
      (o) =>
        doesRecordBelongToCustomer(o, calendarTarget) &&
        !o.warranty?.trim() &&
        !o.notes?.toLowerCase().includes('bảo hành')
    );
  }, [calendarTarget, orders]);

  const openCalendarModalForCustomer = (customer: Customer) => {
    setCalendarTarget(customer);
    setSyncFeedback('');
    setConfirmPatchPending(false);
    onSpeakAction(`Đang mở lịch giao máy và bảo hành của ${customer.name}`);
  };

  const handleSyncAllClick = async (allowPatchExisting = false) => {
    if (!calendarTarget || syncBusy) return;
    setSyncBusy(true);
    setSyncFeedback('');
    try {
      const res = await onSyncCustomerCalendar(calendarTarget, { allowPatchExisting });
      setSyncFeedback(res.message);
      if (res.needsConfirmCount > 0 && !allowPatchExisting) {
        setConfirmPatchPending(true);
      } else {
        setConfirmPatchPending(false);
      }
      if (res.ok && res.syncedCount > 0) {
        onSpeakAction(res.message);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleSignInAndSyncClick = async () => {
    if (!calendarTarget || syncBusy) return;
    setSyncBusy(true);
    setSyncFeedback('');
    try {
      const res = await onSignInAndSyncCustomer(calendarTarget);
      setSyncFeedback(res.message);
      if (res.needsConfirmCount > 0) {
        setConfirmPatchPending(true);
      }
      if (res.ok) {
        onSpeakAction(res.message);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const pendingEditUpdatesCount = customerReminders.filter(
    (r) => Boolean(r.googleEventId) && r.syncStatus !== 'synced'
  ).length;
  const newUnsyncedCount = customerReminders.filter(
    (r) => !r.googleEventId && r.syncStatus !== 'synced'
  ).length;

  return (
    <div className="space-y-5">
      <div className="app-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <Icon3D name="customers" size={48} />
          <div>
            <h2 className="text-lg font-extrabold">Khách hàng tự động lưu ({customers.length})</h2>
            <p className="text-xs app-text-muted mt-0.5">
              Bấm Zalo để mở thẳng cuộc trò chuyện, bấm Lịch để xem &amp; đồng bộ ngày giao máy, bảo hành lên Google Lịch.
            </p>
          </div>
        </div>
        <button type="button" disabled={contactSyncBusy || customers.length === 0} onClick={async () => {
          if (!onSyncAllContacts) return; setContactSyncBusy(true); setContactSyncSummary('');
          try { const result = await onSyncAllContacts(); setContactSyncSummary(`Đồng bộ xong: thêm ${result.added}, cập nhật ${result.updated}, lỗi ${result.failed}, bỏ qua ${result.skipped}.`); }
          finally { setContactSyncBusy(false); }
        }} className="shrink-0 min-h-[42px] px-3 rounded-xl btn-glass-3d text-xs font-extrabold">{contactSyncBusy ? 'Đang đồng bộ…' : 'Đồng bộ danh bạ'}</button>
        <div className="flex items-center gap-2 w-full sm:w-72">
          <Icon3D name="search" size={36} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, SĐT, máy..."
            className="w-full min-h-[44px] px-4 text-sm app-input"
          />
        </div>
        {contactSyncSummary && <p className="basis-full text-xs font-bold app-text-muted">{contactSyncSummary}</p>}
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 touch-pan-x" role="group" aria-label="Lọc nhóm khách hàng">
        {['Tất cả', ...classification.customerGroups.map(g => g.name)].map(group => {
          const count = group === 'Tất cả' ? customers.length : customers.filter(c => (c.category || inferCustomerCategory(c, orders, classification.customerGroups)) === group).length;
          return <button key={group} type="button" onClick={() => setSelectedGroup(group)} aria-pressed={selectedGroup === group} className={`shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-bold border ${selectedGroup === group ? 'bg-violet-600 text-white border-violet-600' : 'btn-glass-secondary'}`}>{group} ({count})</button>;
        })}
        <button type="button" onClick={() => setCategoryManagerOpen(true)} className="shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-extrabold btn-glass-3d">+ Thêm nhóm</button>
        <button type="button" onClick={onRerunCategorization} className="shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-bold btn-glass-secondary">Chạy lại tự động phân loại</button>
      </div>
      <CategoryManagerModal open={categoryManagerOpen} title="Quản lý nhóm khách hàng" categories={classification.customerGroups} onClose={() => setCategoryManagerOpen(false)} onSave={(customerGroups) => onClassificationChange({ ...classification, customerGroups })} />

      {filtered.length === 0 ? (
        <div className="app-card p-12 text-center space-y-2">
          <Icon3D name="customers" size={48} />
          <p className="text-sm app-text-muted">Chưa có khách hàng khớp tìm kiếm.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((customer) => {
            const matchingForCard = calendarReminders.filter((r) =>
              doesRecordBelongToCustomer(r, customer)
            );
            const allSynced =
              matchingForCard.length > 0 &&
              matchingForCard.every((r) => r.syncStatus === 'synced');
            const hasWarrantyEvent = matchingForCard.some((r) => r.type === 'warranty');
            const matchingOrders = orders.filter((o) => doesRecordBelongToCustomer(o, customer));
            const latestOrder = [...matchingOrders].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
            const currentDebt = matchingOrders.length
              ? matchingOrders.reduce((sum, order) => sum + Math.max(0, order.remainingAmount || 0), 0)
              : Math.max(0, customer.totalDebt || 0);

            return (
              <div
                key={customer.id}
                onPointerDown={(event) => startCustomerHold(event, customer.id)}
                onPointerMove={moveCustomerHold}
                onPointerUp={clearCustomerHold}
                onPointerCancel={clearCustomerHold}
                onPointerLeave={clearCustomerHold}
                onContextMenu={(event) => {
                  event.preventDefault();
                  clearCustomerHold();
                  setConfirmDeleteOrderId(null);
                  setConfirmDeleteCustomerId(null);
                  setHeldCustomerId(customer.id);
                }}
                className={`app-card app-card-interactive relative p-5 space-y-4 border select-none touch-pan-y ${currentDebt > 0 ? 'border-red-500/90 ring-1 ring-red-400/35' : 'border-transparent'}`}
              >
                {heldCustomerId === customer.id && (
                  <div className="relative z-30 rounded-xl border border-purple-400/50 bg-purple-500/10 p-3 space-y-3 pointer-events-auto">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-extrabold">THAO TÁC KHÁCH HÀNG</p>
                      <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setHeldCustomerId(null)} className="btn-glass-secondary min-h-[32px] px-3 text-[11px] font-bold">Đóng</button>
                    </div>
                    {confirmDeleteCustomerId === customer.id ? (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-red-700 dark:text-red-300">Xóa hồ sơ khách hàng {customer.name}? Các đơn hàng và lịch sử giao dịch cũ vẫn được giữ nguyên.</p>
                        <div className="flex flex-wrap gap-2">
                          <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => {
                            onDeleteCustomer?.(customer.id);
                            setConfirmDeleteCustomerId(null);
                            setHeldCustomerId(null);
                          }} className="min-h-[40px] rounded-xl bg-red-600 px-4 text-xs font-extrabold text-white touch-manipulation">Xác nhận xóa khách</button>
                          <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setConfirmDeleteCustomerId(null)} className="btn-glass-secondary min-h-[40px] px-4 text-xs font-bold">Hủy</button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => beginEditCustomer(customer)} className="btn-glass-3d min-h-[40px] px-4 text-xs font-extrabold touch-manipulation">Sửa khách hàng</button>
                        <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setConfirmDeleteCustomerId(customer.id)} className="min-h-[40px] rounded-xl border border-red-500/50 bg-red-500/10 px-4 text-xs font-extrabold text-red-700 dark:text-red-300 touch-manipulation">Xóa khách hàng</button>
                      </div>
                    )}
                    {latestOrder && <div className="border-t border-purple-400/25 pt-2 space-y-2">
                      <p className="text-[11px] font-extrabold">ĐƠN GẦN NHẤT · #{latestOrder.orderCode}</p>
                      {confirmDeleteOrderId === latestOrder.id ? (
                        <>
                          <p className="text-xs font-semibold text-red-700 dark:text-red-300">Xóa đơn này? Thao tác sẽ xóa đơn và các lịch giao máy/bảo hành liên quan.</p>
                          <div className="flex gap-2">
                            <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => { onDeleteOrder?.(latestOrder.id); setConfirmDeleteOrderId(null); setHeldCustomerId(null); }} className="min-h-[40px] rounded-xl bg-red-600 px-4 text-xs font-extrabold text-white">Xác nhận xóa đơn</button>
                            <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setConfirmDeleteOrderId(null)} className="btn-glass-secondary min-h-[40px] px-4 text-xs font-bold">Hủy</button>
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {onEditOrder && <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => { setHeldCustomerId(null); onEditOrder(latestOrder); }} className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold">Sửa đơn</button>}
                          {onDeleteOrder && <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setConfirmDeleteOrderId(latestOrder.id)} className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold text-red-700 dark:text-red-300">Xóa đơn</button>}
                        </div>
                      )}
                    </div>}
                  </div>
                )}
                {currentDebt > 0 && (
                  <div className="flex items-center gap-2 rounded-xl bg-red-500/10 border border-red-500/35 px-3 py-2 text-red-700 dark:text-red-300">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-600 text-white font-black">!</span>
                    <span className="text-xs font-extrabold">CÒN CÔNG NỢ: {formatVND(currentDebt)}</span>
                  </div>
                )}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs app-text-muted font-semibold">
                      {customer.orderCount} đơn · Gần nhất: #{customer.lastOrderCode}
                    </div>
                    <h3 className="text-base font-extrabold mt-1 truncate">{customer.name}</h3>
                    <p className="text-sm font-mono tabular-nums app-text-muted">{customer.phone}</p>
                    <select value={customer.category || inferCustomerCategory(customer, orders, classification.customerGroups)} onChange={(e) => onUpdateCustomerCategory(customer.id, e.target.value, true)} className="mt-2 max-w-full min-h-[34px] rounded-lg px-2 text-[11px] app-input" aria-label={`Nhóm của ${customer.name}`}>
                      {classification.customerGroups.map(group => <option key={group.id} value={group.name}>{group.name}</option>)}
                    </select>
                  </div>
                  <div className="text-right shrink-0 flex flex-col items-end gap-1">
                    <button
                      type="button"
                      aria-label={`Thao tác khách hàng ${customer.name}`}
                      title="Sửa hoặc xóa khách hàng"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        setConfirmDeleteOrderId(null);
                        setConfirmDeleteCustomerId(null);
                        setHeldCustomerId((current) => current === customer.id ? null : customer.id);
                      }}
                      className="relative z-20 pointer-events-auto touch-manipulation min-h-[32px] min-w-[36px] rounded-full border border-white/60 bg-white/35 px-2 text-lg font-black leading-none cursor-pointer"
                    >
                      …
                    </button>
                    <p className="text-xs app-text-muted">Tổng mua</p>
                    <p className="text-sm font-extrabold font-mono tabular-nums">
                      {formatVND(customer.totalSpent)}
                    </p>
                    {currentDebt > 0 && (
                      <p className="text-xs font-mono tabular-nums text-red-600 dark:text-red-300 font-extrabold">
                        ! Nợ: {formatVND(currentDebt)}
                      </p>
                    )}
                  </div>
                </div>

                <div className="app-card-muted p-3.5 text-xs flex gap-3 items-start">
                  <div className="w-24 min-h-[112px] shrink-0 rounded-xl overflow-hidden bg-gradient-to-br from-indigo-500 to-fuchsia-500 flex items-center justify-center border border-white/70">
                    {(latestOrder?.productImage) ? (
                      <img src={latestOrder.productImage} alt={latestOrder.productName} className="w-full h-full min-h-[112px] object-cover" />
                    ) : (
                      <Icon3D name="inventory" size={36} />
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="font-bold">Máy đã mua: {latestOrder?.productName || customer.lastProduct}</p>
                    <p className="app-text-muted">
                      Ngày mua: {new Date(latestOrder?.createdAt || customer.lastOrderDate).toLocaleDateString('vi-VN')}
                      {customer.address ? ` · ${customer.address}` : ''}
                    </p>
                    {currentDebt > 0 && <p className="font-extrabold text-red-600 dark:text-red-300">! Chưa thanh toán đủ</p>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSpeakAction(`Đang mở Zalo của ${customer.name}`);
                      nativeOpenZalo(customer.phone);
                    }}
                    className="btn-glass-3d min-h-[42px] px-3.5 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Icon3D name="zalo" size={28} />
                    <span>Zalo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const digits = (customer.phone || '').replace(/[^\d]/g, '');
                      if (digits.length < 8) {
                        const msg = `Khách ${customer.name} chưa có số điện thoại hợp lệ.`;
                        onSpeakAction(msg);
                        showFloatingToast({
                          severity: 'warning',
                          title: 'Thiếu số điện thoại',
                          message: msg,
                        });
                        return;
                      }
                      onSpeakAction(`Đang gọi ${customer.name}`);
                      void nativeCallPhone(customer.phone, customer.name);
                    }}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Icon3D name="phone" size={28} />
                    <span>Gọi</span>
                  </button>

                  {customer.address && (
                    <button
                      type="button"
                      onClick={() => {
                        onSpeakAction(`Đang mở bản đồ chỉ đường tới ${customer.name}`);
                        setMapTarget(customer);
                      }}
                      className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Icon3D name="address" size={28} />
                      <span>GMap</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openCalendarModalForCustomer(customer)}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    title={
                      hasWarrantyEvent
                        ? 'Xem lịch giao máy & bảo hành'
                        : 'Xem lịch giao máy & đồng bộ Google Lịch'
                    }
                  >
                    <Icon3D name="calendar" size={28} />
                    <span>
                      Lịch{matchingForCard.length > 0 ? ` (${matchingForCard.length})` : ''}
                    </span>
                    {matchingForCard.length > 0 && (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          allSynced ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOrderForCustomer(customer)}
                    className="btn-glass-secondary min-h-[42px] px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ml-auto"
                  >
                    <Icon3D name="orders" size={28} />
                    <span>Bán thêm</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <OsmMapModal
        isOpen={Boolean(mapTarget)}
        destinationAddress={mapTarget?.address || ''}
        destinationLabel={mapTarget?.name || 'Khách hàng'}
        customerPhone={mapTarget?.phone}
        shopAddress={shopAddress}
        shopLat={shopLat}
        shopLon={shopLon}
        shopAddressConfigured={shopAddressConfigured}
        onOpenShopSettings={() => {
          setMapTarget(null);
          onOpenShopSettings?.();
        }}
        onClose={() => setMapTarget(null)}
        onSpeakAction={onSpeakAction}
      />

      {calendarTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] bg-slate-900/55 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-5"
            onClick={() => setCalendarTarget(null)}
          >
            <div
              className="app-card max-w-lg w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div className="p-4 sm:p-5 border-b border-white/30 flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Icon3D name="calendar" size={36} />
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold truncate">
                      Lịch Giao Máy &amp; Bảo Hành
                    </h3>
                    <p className="text-xs app-text-muted truncate">
                      {calendarTarget.name} · {calendarTarget.phone}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCalendarTarget(null)}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer shrink-0"
                >
                  Đóng
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
                {/* Google Connection & Sync Controls */}
                <div className="app-card-muted p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold">
                      {hasGoogleAccessToken
                        ? `Google Lịch: ${googleProfile?.email || 'Đã kết nối'}`
                        : googleProfile
                          ? `Phiên Google (${googleProfile.email}) cần cấp lại quyền đồng bộ`
                          : 'Chưa đăng nhập Google Lịch'}
                    </span>
                    <span
                      className={`font-extrabold ${
                        customerReminders.length > 0 &&
                        customerReminders.every((r) => r.syncStatus === 'synced')
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {customerReminders.filter((r) => r.syncStatus === 'synced').length}/
                      {customerReminders.length} đã đồng bộ
                    </span>
                  </div>

                  {!hasGoogleAccessToken ? (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={handleSignInAndSyncClick}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-white text-[#1f1f1f] border border-[#747775] hover:bg-slate-50 active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 text-sm font-bold shadow-sm cursor-pointer disabled:opacity-60"
                    >
                      <GoogleLogoSvg />
                      <span>
                        {syncBusy
                          ? 'Đang đăng nhập & đồng bộ...'
                          : 'Đăng nhập Google & Đồng bộ lịch ngay'}
                      </span>
                    </button>
                  ) : (
                    customerReminders.some((r) => r.syncStatus !== 'synced') && (
                      <button
                        type="button"
                        disabled={syncBusy}
                        onClick={() => handleSyncAllClick(false)}
                        className="btn-glass-3d w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <Icon3D name="calendar" size={28} />
                        <span>
                          {syncBusy
                            ? 'Đang đồng bộ lên Google Lịch...'
                            : newUnsyncedCount > 0
                              ? `Đồng bộ ${newUnsyncedCount} sự kiện lên Google Lịch`
                              : 'Kiểm tra & đồng bộ Google Lịch'}
                        </span>
                      </button>
                    )
                  )}

                  {(confirmPatchPending || pendingEditUpdatesCount > 0) && hasGoogleAccessToken && (
                    <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/50 space-y-2 text-xs">
                      <p className="font-bold text-amber-950 dark:text-amber-100">
                        Có {pendingEditUpdatesCount} sự kiện đã đồng bộ trước đó vừa thay đổi ngày hoặc thông tin khi sửa đơn. Anh có muốn cập nhật lại trên Google Lịch không?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={syncBusy}
                          onClick={() => handleSyncAllClick(true)}
                          className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
                        >
                          Xác nhận cập nhật Google Lịch
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPatchPending(false)}
                          className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Để sau
                        </button>
                      </div>
                    </div>
                  )}

                  {syncFeedback && (
                    <p className="text-xs font-bold text-purple-800 dark:text-purple-200 leading-relaxed">
                      {syncFeedback}
                    </p>
                  )}
                </div>

                {/* Reminders List */}
                {customerReminders.length === 0 ? (
                  <div className="app-card-muted p-6 text-center space-y-2">
                    <p className="text-sm font-bold">Chưa có lịch hẹn nào cho khách này</p>
                    <p className="text-xs app-text-muted">
                      Khi anh tạo hoặc cập nhật đơn hàng, lịch ngày giao máy và ngày bảo hành sẽ tự động được lưu tại đây.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {customerReminders.map((rem) => {
                      const isWarranty = rem.type === 'warranty';
                      const prefillUrl = rem.googleEventUrl || buildGoogleCalendarPrefillUrl(rem);
                      return (
                        <div key={rem.id} className="app-card-muted p-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2 text-xs font-extrabold">
                                <span
                                  className={
                                    isWarranty
                                      ? 'text-purple-700 dark:text-purple-300'
                                      : 'text-sky-700 dark:text-sky-300'
                                  }
                                >
                                  {isWarranty ? '🛡️ Ngày bảo hành' : '🚚 Ngày giao máy'}
                                </span>
                                <span className="app-text-muted font-mono">#{rem.orderCode}</span>
                              </div>
                              <p className="text-sm font-extrabold truncate">{rem.productName}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-sm font-mono font-extrabold text-purple-700 dark:text-purple-300">
                                {rem.targetDateDisplay}
                              </p>
                              <p
                                className={`text-[11px] font-bold ${
                                  rem.syncStatus === 'synced'
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : rem.syncStatus === 'error'
                                      ? 'text-rose-600 dark:text-rose-300'
                                      : 'text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {rem.syncStatus === 'synced'
                                  ? 'Đã đồng bộ Google Lịch ✓'
                                  : rem.syncStatus === 'error'
                                    ? 'Lỗi đồng bộ'
                                    : 'Đã lưu · Chờ đồng bộ'}
                              </p>
                            </div>
                          </div>

                          {rem.lastError && rem.syncStatus !== 'synced' && (
                            <p className="text-[11px] text-rose-700 dark:text-rose-300 font-semibold">
                              {rem.lastError}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {rem.syncStatus !== 'synced' && hasGoogleAccessToken && (
                              <button
                                type="button"
                                disabled={syncBusy}
                                onClick={async () => {
                                  setSyncBusy(true);
                                  try {
                                    const res = await onSyncSingleReminder(
                                      rem,
                                      Boolean(rem.googleEventId)
                                    );
                                    setSyncFeedback(res.message);
                                    if (res.ok) onSpeakAction(res.message);
                                  } finally {
                                    setSyncBusy(false);
                                  }
                                }}
                                className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                              >
                                {rem.googleEventId ? 'Cập nhật Google Lịch' : 'Đồng bộ ngay'}
                              </button>
                            )}

                            <a
                              href={prefillUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <Icon3D name="calendar" size={28} />
                              <span>
                                {rem.syncStatus === 'synced'
                                  ? 'Xem trên Google Lịch'
                                  : 'Mở nhanh Google Lịch'}
                              </span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Helpful prompt if customer has an order missing warranty */}
                {customerOrdersWithoutWarranty.length > 0 && onEditOrder && (
                  <div className="app-card-muted p-3.5 space-y-2 border border-dashed border-purple-400/50">
                    <p className="text-xs font-bold">
                      Đơn chưa điền ngày/thời hạn bảo hành:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {customerOrdersWithoutWarranty.map((ord) => (
                        <button
                          key={ord.id}
                          type="button"
                          onClick={() => {
                            setCalendarTarget(null);
                            onEditOrder(ord);
                          }}
                          className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                        >
                          Sửa #{ord.orderCode} để thêm bảo hành
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
      {editingCustomer && createPortal(
        <div
          className="fixed inset-0 z-[2147483500] flex items-center justify-center bg-slate-950/60 backdrop-blur-md p-3 sm:p-5"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setEditingCustomer(null); }}
          onTouchMove={(event) => event.stopPropagation()}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Sửa thông tin khách hàng"
            onSubmit={saveEditedCustomer}
            onClick={(event) => event.stopPropagation()}
            className="app-card relative flex w-full max-w-xl max-h-[88dvh] min-h-0 flex-col overflow-hidden rounded-[26px] p-4 sm:p-5 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-extrabold">Sửa khách hàng</h2>
                <p className="text-xs app-text-muted">Thông tin hồ sơ khách; lịch sử đơn hàng được giữ nguyên.</p>
              </div>
              <button type="button" onClick={() => setEditingCustomer(null)} className="btn-glass-secondary min-h-[40px] shrink-0 px-3 text-xs font-bold">Đóng</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-3 pb-8" style={{ WebkitOverflowScrolling: 'touch' }}>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold">Tên khách hàng</span>
                <input autoFocus value={editingCustomer.name} onChange={(event) => setEditingCustomer((current) => current ? { ...current, name: event.target.value } : current)} onBlur={() => setEditingCustomer((current) => current ? { ...current, name: normalizeVietnamesePersonName(current.name) } : current)} className="app-input min-h-[46px] w-full px-3.5 text-sm" placeholder="Tên khách hàng" />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold">Số điện thoại / Zalo</span>
                <div className="flex items-center gap-2">
                  <input type="tel" value={editingCustomer.phone || ''} onChange={(event) => setEditingCustomer((current) => current ? { ...current, phone: normalizeVNPhoneInput(event.target.value) } : current)} className="app-input min-h-[46px] min-w-0 flex-1 px-3.5 text-sm font-mono" placeholder="09xx xxx xxx" />
                  <button type="button" onClick={() => void pickCustomerPhone()} aria-label="Chọn số từ danh bạ" title="Chọn số từ danh bạ thiết bị" className="btn-glass-secondary min-h-[46px] shrink-0 px-3 text-lg touch-manipulation">📒</button>
                </div>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold">Địa chỉ</span>
                <textarea rows={2} value={editingCustomer.address || ''} onChange={(event) => setEditingCustomer((current) => current ? { ...current, address: event.target.value } : current)} onBlur={() => setEditingCustomer((current) => current ? { ...current, address: normalizeVietnameseAddress(current.address || '') } : current)} className="app-input min-h-[72px] w-full resize-y whitespace-normal break-words px-3.5 py-2.5 text-sm" placeholder="Địa chỉ khách hàng" />
              </label>
              {customerEditError && <p role="alert" className="rounded-xl bg-rose-500/10 p-3 text-xs font-semibold text-rose-700 dark:text-rose-300">{customerEditError}</p>}
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-white/30 pt-3">
              <button type="button" onClick={() => setEditingCustomer(null)} className="btn-glass-secondary min-h-[44px] px-4 text-sm font-bold">Hủy</button>
              <button type="submit" className="btn-glass-3d min-h-[44px] px-5 text-sm font-extrabold">Lưu khách hàng</button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
};
