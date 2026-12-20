import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Contacts } from '@capacitor-community/contacts';
import { VIETNAMESE_BANKS } from '../data/banks';
import { OWNER_IDENTITY } from '../data/defaults';
import {
  AppSettings,
  BankAccountSaved,
  Customer,
  GlobalErrorAlert,
  InventoryItem,
  LearnedHabits,
  Order,
  PaymentDetail,
  PaymentMethod,
  RemainingMethod,
} from '../types/app';
import { stripAccentsLower } from '../utils/assistantEngine';
import {
  compressImageFileToDataUrl,
  formatMoneyInput,
  formatVND,
  isValidVNPhone,
  normalizeVNPhoneInput,
  normalizeVietnameseAddress,
  normalizeVietnamesePersonName,
  parseMoneyInput,
} from '../utils/format';
import { formatVNMoneySpeech } from '../utils/tts';
import { createUnifiedSpeechRecCtor, nativeCallPhone, nativeOpenZalo, nativePickContactPhone } from '../utils/capacitorBridge';
import {
  matchCustomerDetails,
  parseVoiceOrderDraft,
} from '../utils/voiceBusinessParser';
import { Icon3D } from './Icon3D';
import { OrderActionBubble, useLongPressOrder } from './OrderActionBubble';
import { OsmMapModal } from './OsmMapModal';
import { BankLogoBadge, PaymentMethodBottomSheet } from './PaymentMethodBottomSheet';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  AllApiKeysExhaustedError,
  executeUnifiedOrderParse,
  hasConfiguredClientSlots,
  isNetworkConnected,
  ONLINE_AI_TIMEOUT_MS,
} from '../services/apiKeyManager';
import { audioTaskManager } from '../services/audioTaskManager';

const ORDER_DRAFT_STORAGE_KEY = 'vl_order_draft';

interface OrderDraftState {
  editingOrderId: string | null;
  editingOrderCode: string | null;
  prefillNotice: string;
  warranty: string;
  customerName: string;
  phone: string;
  address: string;
  productName: string;
  productImage: string;
  totalPriceStr: string;
  depositStr: string;
  depositMethod?: PaymentMethod;
  shippingStr: string;
  shippingPaidBy?: 'customer' | 'owner';
  shippingPayment?: PaymentDetail;
  remainingMethod?: RemainingMethod;
  deliveryDate: string;
  notes: string;
  selectedBankId: string;
  bankAccountNumber: string;
  bankAccountOwner: string;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
  aiPasteText: string;
}

function loadOrderDraft(): Partial<OrderDraftState> | null {
  try {
    const raw =
      localStorage.getItem(ORDER_DRAFT_STORAGE_KEY) ||
      sessionStorage.getItem(ORDER_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OrderDraftState>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveOrderDraft(draft: OrderDraftState) {
  const serialized = JSON.stringify(draft);
  try {
    sessionStorage.setItem(ORDER_DRAFT_STORAGE_KEY, serialized);
  } catch {
    try {
      sessionStorage.setItem(
        ORDER_DRAFT_STORAGE_KEY,
        JSON.stringify({ ...draft, productImage: '' })
      );
    } catch {
      // Ignore sessionStorage quota failure
    }
  }
  try {
    localStorage.setItem(ORDER_DRAFT_STORAGE_KEY, serialized);
  } catch {
    try {
      localStorage.setItem(
        ORDER_DRAFT_STORAGE_KEY,
        JSON.stringify({ ...draft, productImage: '' })
      );
    } catch {
      // Ignore localStorage quota failure
    }
  }
}

function clearOrderDraftStorage() {
  try {
    localStorage.removeItem(ORDER_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
  try {
    sessionStorage.removeItem(ORDER_DRAFT_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface OrderPrefill {
  editingOrderId?: string;
  editingOrderCode?: string;
  customerName?: string;
  phone?: string;
  address?: string;
  productName?: string;
  productImage?: string;
  totalPrice?: number;
  depositAmount?: number;
  depositMethod?: PaymentMethod;
  remainingMethod?: RemainingMethod;
  shippingFee?: number;
  deliveryDate?: string;
  bankId?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountOwner?: string;
  paymentDeposit?: PaymentDetail;
  paymentRemaining?: PaymentDetail;
  warranty?: string;
  notes?: string;
  autoFillNotice?: string;
}

type ValidationField =
  | 'customerName'
  | 'phone'
  | 'productName'
  | 'totalPrice'
  | 'depositAmount'
  | 'paymentSplit'
  | 'deliveryDate';

interface FieldValidationIssue {
  field: ValidationField;
  message: string;
  speech: string;
}

interface TabOrdersProps {
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  savedBank: BankAccountSaved;
  settings: AppSettings;
  learnedHabits?: LearnedHabits | null;
  isActive?: boolean;
  prefill: OrderPrefill | null;
  onClearPrefill: () => void;
  onSaveOrder: (
    order: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ) => Order;
  onUpdateOrder?: (
    id: string,
    order: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'>,
    opts?: { skipActionTts?: boolean }
  ) => Order | null;
  onDeleteOrder?: (orderId: string) => void;
  onSaveBankAccount: (bank: BankAccountSaved) => void;
  onPreviewOrder: (order: Order) => void;
  onSpeakAction: (text: string) => void;
  onSpeakUrgent: (text: string) => void;
  onAfterSaveOrder?: (savedOrder: Order, isEdit: boolean) => void;
  onReportAppError?: (kind: GlobalErrorAlert['kind'], customMsg?: string) => void;
  onOpenShopSettings?: () => void;
}

export const TabOrders: React.FC<TabOrdersProps> = ({
  orders,
  customers,
  inventory,
  savedBank,
  settings,
  learnedHabits,
  isActive = true,
  prefill,
  onClearPrefill,
  onSaveOrder,
  onUpdateOrder,
  onDeleteOrder,
  onSaveBankAccount,
  onPreviewOrder,
  onSpeakAction,
  onSpeakUrgent,
  onAfterSaveOrder,
  onReportAppError,
  onOpenShopSettings,
}) => {
  const initialDraftRef = useRef<Partial<OrderDraftState> | null>(undefined);
  if (initialDraftRef.current === undefined) {
    initialDraftRef.current = loadOrderDraft();
  }
  const initialDraft = initialDraftRef.current;

  const [editingOrderId, setEditingOrderId] = useState<string | null>(
    initialDraft?.editingOrderId ?? null
  );
  const [orderFormOpen, setOrderFormOpen] = useState(false);
  const [editingOrderCode, setEditingOrderCode] = useState<string | null>(
    initialDraft?.editingOrderCode ?? null
  );
  const [prefillNotice, setPrefillNotice] = useState<string>(
    initialDraft?.prefillNotice ?? ''
  );
  const [habitFillNotice, setHabitFillNotice] = useState<string>('');
  const [habitSuggestedPrice, setHabitSuggestedPrice] = useState<{
    name: string;
    price: number;
  } | null>(null);
  const [warranty, setWarranty] = useState(initialDraft?.warranty ?? '');

  const [customerName, setCustomerName] = useState(initialDraft?.customerName ?? '');
  const [phone, setPhone] = useState(initialDraft?.phone ?? '');
  const [address, setAddress] = useState(initialDraft?.address ?? '');
  const [productName, setProductName] = useState(initialDraft?.productName ?? '');
  const [productImage, setProductImage] = useState(initialDraft?.productImage ?? '');

  const [totalPriceStr, setTotalPriceStr] = useState(initialDraft?.totalPriceStr ?? '0');
  const [depositStr, setDepositStr] = useState(initialDraft?.depositStr ?? '0');
  const [depositMethod, setDepositMethod] = useState<PaymentMethod | undefined>(initialDraft?.paymentDeposit?.method);
  const [shippingStr, setShippingStr] = useState(initialDraft?.shippingStr ?? '0');
  const [shippingPaidBy, setShippingPaidBy] = useState<'customer' | 'owner'>(initialDraft?.shippingPaidBy || 'customer');
  const [remainingMethod, setRemainingMethod] = useState<RemainingMethod | undefined>(initialDraft?.paymentRemaining?.method);
  const [deliveryDate, setDeliveryDate] = useState(
    () => initialDraft?.deliveryDate || new Date().toISOString().slice(0, 10)
  );
  const [notes, setNotes] = useState(initialDraft?.notes ?? '');

  const [selectedBankId, setSelectedBankId] = useState(
    initialDraft?.paymentDeposit?.method === 'transfer' || initialDraft?.paymentRemaining?.method === 'transfer' || initialDraft?.shippingPayment?.method === 'transfer'
      ? initialDraft?.selectedBankId || ''
      : ''
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(initialDraft?.bankAccountNumber || '');
  const [bankAccountOwner, setBankAccountOwner] = useState(initialDraft?.bankAccountOwner || '');

  const [paymentDeposit, setPaymentDeposit] = useState<PaymentDetail | undefined>(
    initialDraft?.paymentDeposit
  );
  const [paymentRemaining, setPaymentRemaining] = useState<PaymentDetail | undefined>(
    initialDraft?.paymentRemaining
  );
  const [shippingPayment, setShippingPayment] = useState<PaymentDetail | undefined>(initialDraft?.shippingPayment);
  const [activePaymentSheet, setActivePaymentSheet] = useState<'deposit' | 'remaining' | 'shipping' | null>(null);

  const [aiPasteText, setAiPasteText] = useState(initialDraft?.aiPasteText ?? '');
  const [aiParsing, setAiParsing] = useState(false);
  const aiParseLockRef = useRef(false);
  const aiParseFeedbackSpokenRef = useRef(false);
  const [aiError, setAiError] = useState('');
  const [isListeningVoice, setIsListeningVoice] = useState(false);

  const [showNameSug, setShowNameSug] = useState(false);
  const [showAddressSug, setShowAddressSug] = useState(false);
  const [showOrderMapModal, setShowOrderMapModal] = useState(false);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [deviceContacts, setDeviceContacts] = useState<Array<{ name: string; phone: string }>>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [contactError, setContactError] = useState('');
  const [contactsPermissionDenied, setContactsPermissionDenied] = useState(false);

  useEffect(() => {
    if (!activePaymentSheet) return;
    return registerBackModalHandler('orders-payment-sheet', () => {
      setActivePaymentSheet(null);
      return true;
    });
  }, [activePaymentSheet]);

  useEffect(() => {
    if (!contactPickerOpen) return;
    return registerBackModalHandler('orders-contact-picker', () => {
      setContactPickerOpen(false);
      return true;
    });
  }, [contactPickerOpen]);

  useEffect(() => {
    if (!contactPickerOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setContactPickerOpen(false);
      }
    };
    window.addEventListener('keydown', handleEscape, true);
    return () => window.removeEventListener('keydown', handleEscape, true);
  }, [contactPickerOpen]);

  const applyPickedContact = (pickedName: string, pickedPhone: string) => {
    const normalizedPhone = normalizeVNPhoneInput(pickedPhone);
    if (normalizedPhone) {
      setPhone(normalizedPhone);
      setFieldIssues((prev) => ({ ...prev, phone: undefined }));
    }
    if (!customerName.trim() && pickedName.trim()) {
      setCustomerName(normalizeVietnamesePersonName(pickedName));
      setFieldIssues((prev) => ({ ...prev, customerName: undefined }));
    }
    setContactPickerOpen(false);
    onSpeakAction(
      `Đã điền số ${pickedName ? `của ${pickedName}` : normalizedPhone} từ danh bạ`
    );
  };

  const getShopContactFallback = () => customers
    .filter((c) => Boolean(c.phone && c.phone.trim()))
    .map((c) => ({ name: c.name, phone: c.phone }));

  const loadDeviceContacts = async (requestPermission: boolean) => {
    const shopList = getShopContactFallback();
    setContactError('');
    setContactsPermissionDenied(false);
    setLoadingContacts(true);
    setContactPickerOpen(true);

    if (!Capacitor.isNativePlatform()) {
      setDeviceContacts(shopList);
      setLoadingContacts(false);
      return;
    }

    try {
      let permission = await Contacts.checkPermissions();
      if (permission.contacts !== 'granted' && requestPermission) {
        permission = await Contacts.requestPermissions();
      }
      if (permission.contacts !== 'granted') {
        setContactsPermissionDenied(true);
        setDeviceContacts(shopList);
        setContactError('Chưa có quyền đọc danh bạ thiết bị. Anh có thể cấp quyền hoặc chọn khách đã lưu của shop.');
        return;
      }

      // Contacts plugin performs the native query asynchronously; keep the picker responsive.
      const result = await Contacts.getContacts({
        projection: { name: true, phones: true },
      });
      const list: Array<{ name: string; phone: string }> = [];
      const seen = new Set<string>();
      for (const contact of result.contacts || []) {
        const displayName = contact.name?.display || 'Liên hệ';
        for (const entry of contact.phones || []) {
          const normalized = normalizeVNPhoneInput(entry.number || '');
          if (normalized && !seen.has(normalized)) {
            seen.add(normalized);
            list.push({ name: displayName, phone: normalized });
          }
        }
      }
      for (const customer of shopList) {
        const normalized = normalizeVNPhoneInput(customer.phone);
        if (normalized && !seen.has(normalized)) {
          seen.add(normalized);
          list.push({ name: customer.name, phone: normalized });
        }
      }
      setDeviceContacts(list);
      if (list.length === 0) setContactError('Danh bạ thiết bị chưa có số điện thoại và shop chưa có khách lưu số.');
    } catch (error) {
      setDeviceContacts(shopList);
      setContactsPermissionDenied(true);
      setContactError('Không đọc được danh bạ thiết bị. Anh có thể cấp lại quyền hoặc chọn khách của shop.');
    } finally {
      setLoadingContacts(false);
    }
  };

  const handlePickPhoneFromContacts = async () => {
    setContactSearch('');
    if (Capacitor.isNativePlatform()) {
      const picked = await nativePickContactPhone();
      if (picked?.picked && picked.phone) {
        applyPickedContact(picked.name || '', picked.phone);
        return;
      }
      if (picked?.cancelled) return;
      if (picked) {
        setContactError(picked.error || (picked.permissionDenied
          ? 'Chưa có quyền đọc danh bạ thiết bị. Hãy cấp quyền rồi thử lại.'
          : 'Không lấy được số điện thoại từ danh bạ.'));
        setContactsPermissionDenied(Boolean(picked.permissionDenied));
        setDeviceContacts(getShopContactFallback());
        setContactPickerOpen(true);
        return;
      }
    }
    await loadDeviceContacts(true);
  };

  // Real-time & submit validation state
  const [fieldIssues, setFieldIssues] = useState<Partial<Record<ValidationField, FieldValidationIssue>>>({});
  const [bypassedValidation, setBypassedValidation] = useState(false);

  const lastSpokenIssueSigRef = useRef<string>('');
  const liveDebounceRef = useRef<number | null>(null);
  const habitAutoPricedRef = useRef<string>('');
  const formRef = useRef<HTMLFormElement | null>(null);
  const skipInitialLiveSpeechRef = useRef(true);

  const { pressingOrderId, bubbleAnchor, closeBubble, getCardHandlers } = useLongPressOrder();

  useEffect(() => {
    if (!orderFormOpen) return;
    return registerBackModalHandler('orders-create-form', () => { setOrderFormOpen(false); return true; });
  }, [orderFormOpen]);

  useEffect(() => {
    if (!orderFormOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOrderFormOpen(false); };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => window.removeEventListener('keydown', closeOnEscape, true);
  }, [orderFormOpen]);

  useEffect(() => {
    if (!bubbleAnchor) return;
    return registerBackModalHandler('orders-action-bubble', () => {
      closeBubble();
      return true;
    });
  }, [bubbleAnchor, closeBubble]);

  const fieldRefs = useRef<Record<ValidationField, HTMLElement | null>>({
    customerName: null,
    phone: null,
    productName: null,
    totalPrice: null,
    depositAmount: null,
    paymentSplit: null,
    deliveryDate: null,
  });

  const hasUnsavedDraft = Boolean(
    customerName.trim() ||
      phone.trim() ||
      address.trim() ||
      productName.trim() ||
      productImage ||
      totalPriceStr.trim() ||
      depositStr.trim() ||
      shippingStr.trim() ||
      warranty.trim() ||
      notes.trim() ||
      paymentDeposit ||
      paymentRemaining ||
      shippingPayment ||
      aiPasteText.trim()
  );

  // Auto-persist unsaved form draft so switching tabs, opening Phiếu bán hàng,
  // picking images, or returning to the app never wipes user input before Lưu đơn.
  useEffect(() => {
    if (!hasUnsavedDraft && !editingOrderId) {
      clearOrderDraftStorage();
      return;
    }
    saveOrderDraft({
      editingOrderId,
      editingOrderCode,
      prefillNotice,
      warranty,
      customerName,
      phone,
      address,
      productName,
      productImage,
      totalPriceStr,
      depositStr,
      depositMethod,
      shippingStr,
      shippingPaidBy,
      shippingPayment,
      remainingMethod,
      deliveryDate,
      notes,
      selectedBankId,
      bankAccountNumber,
      bankAccountOwner,
      paymentDeposit,
      paymentRemaining,
      aiPasteText,
    });
  }, [
    hasUnsavedDraft,
    editingOrderId,
    editingOrderCode,
    prefillNotice,
    warranty,
    customerName,
    phone,
    address,
    productName,
    productImage,
    totalPriceStr,
    depositStr,
    depositMethod,
    shippingStr,
    shippingPaidBy,
    shippingPayment,
    remainingMethod,
    deliveryDate,
    notes,
    selectedBankId,
    bankAccountNumber,
    bankAccountOwner,
    paymentDeposit,
    paymentRemaining,
    aiPasteText,
  ]);

  const resetOrderForm = () => {
    setOrderFormOpen(false);
    setEditingOrderId(null);
    setEditingOrderCode(null);
    setPrefillNotice('');
    setHabitFillNotice('');
    setHabitSuggestedPrice(null);
    setFieldIssues({});
    setBypassedValidation(false);
    habitAutoPricedRef.current = '';
    setCustomerName('');
    setPhone('');
    setAddress('');
    setProductName('');
    setProductImage('');
    setTotalPriceStr('0');
    setDepositStr('0');
    setShippingStr('0');
    setShippingPaidBy('customer');
    setShippingPayment(undefined);
    setSelectedBankId('');
    setBankAccountNumber('');
    setBankAccountOwner('');
    setDepositMethod(undefined);
    setRemainingMethod(undefined);
    setDeliveryDate(new Date().toISOString().slice(0, 10));
    setWarranty('');
    setNotes('');
    setAiPasteText('');
    setPaymentDeposit(undefined);
    setPaymentRemaining(undefined);
    setShippingPayment(undefined);
    clearOrderDraftStorage();
  };

  useEffect(() => {
    if (prefill) {
      setOrderFormOpen(true);
      const isEditingTarget = Boolean(prefill.editingOrderId);
      setEditingOrderId(prefill.editingOrderId || null);
      setEditingOrderCode(prefill.editingOrderCode || null);
      setPrefillNotice(prefill.autoFillNotice || '');
      setBypassedValidation(false);
      setFieldIssues({});
      if (isEditingTarget) {
        setCustomerName(normalizeVietnamesePersonName(prefill.customerName || ''));
        setPhone(prefill.phone || '');
        setAddress(normalizeVietnameseAddress(prefill.address || ''));
        setProductName(prefill.productName || '');
        setProductImage(prefill.productImage || '');
        setTotalPriceStr(
          prefill.totalPrice && prefill.totalPrice > 0 ? formatMoneyInput(prefill.totalPrice) : '0'
        );
        setDepositStr(
          prefill.depositAmount && prefill.depositAmount > 0
            ? formatMoneyInput(prefill.depositAmount)
            : '0'
        );
        setShippingStr(
          prefill.shippingFee && prefill.shippingFee > 0
            ? formatMoneyInput(prefill.shippingFee)
            : ''
        );
        setWarranty(prefill.warranty || '');
        setNotes(prefill.notes || '');
      } else {
        if (prefill.customerName !== undefined) setCustomerName(prefill.customerName);
        if (prefill.phone !== undefined) setPhone(prefill.phone);
        if (prefill.address !== undefined) setAddress(prefill.address);
        if (prefill.productName !== undefined) setProductName(prefill.productName);
        if (prefill.productImage !== undefined) setProductImage(prefill.productImage);
        if (prefill.totalPrice !== undefined) {
          setTotalPriceStr(prefill.totalPrice > 0 ? formatMoneyInput(prefill.totalPrice) : '0');
        }
        if (prefill.depositAmount !== undefined) {
          setDepositStr(prefill.depositAmount > 0 ? formatMoneyInput(prefill.depositAmount) : '0');
        }
        if (prefill.shippingFee !== undefined) {
          setShippingStr(prefill.shippingFee > 0 ? formatMoneyInput(prefill.shippingFee) : '0');
        }
        if (prefill.warranty !== undefined) setWarranty(prefill.warranty);
        if (prefill.notes !== undefined) setNotes(prefill.notes);
      }
      if (prefill.depositMethod) setDepositMethod(prefill.depositMethod);
      if (prefill.remainingMethod) setRemainingMethod(prefill.remainingMethod);
      if (prefill.deliveryDate) setDeliveryDate(prefill.deliveryDate);
      if (prefill.bankAccountNumber !== undefined) setBankAccountNumber(prefill.bankAccountNumber);
      if (prefill.bankAccountOwner !== undefined) setBankAccountOwner(prefill.bankAccountOwner);

      if (prefill.paymentDeposit) {
        setPaymentDeposit(prefill.paymentDeposit);
      } else if (isEditingTarget) {
        setPaymentDeposit(undefined);
      }

      if (prefill.paymentRemaining) {
        setPaymentRemaining(prefill.paymentRemaining);
      } else if (isEditingTarget) {
        setPaymentRemaining(undefined);
      }
      onClearPrefill();
    }
  }, [prefill, onClearPrefill, savedBank]);

  const startEditingOrder = (order: Order) => {
    setOrderFormOpen(true);
    setEditingOrderId(order.id);
    setEditingOrderCode(order.orderCode);
    setPrefillNotice(
      `Đang sửa lại đơn #${order.orderCode} (lưu sẽ cập nhật trực tiếp, không tạo trùng).`
    );
    setHabitFillNotice('');
    setHabitSuggestedPrice(null);
    setBypassedValidation(false);
    setFieldIssues({});

    setCustomerName(normalizeVietnamesePersonName(order.customerName || ''));
    setPhone(order.phone || '');
    setAddress(normalizeVietnameseAddress(order.address || ''));
    setProductName(order.productName || '');
    setProductImage(order.productImage || '');
    setTotalPriceStr(order.totalPrice > 0 ? formatMoneyInput(order.totalPrice) : '0');
    setDepositStr(order.depositAmount > 0 ? formatMoneyInput(order.depositAmount) : '0');
    setShippingStr(order.shippingFee > 0 ? formatMoneyInput(order.shippingFee) : '0');
    setDepositMethod(order.depositMethod);
    setRemainingMethod(order.remainingMethod);
    setDeliveryDate(order.deliveryDate || new Date().toISOString().slice(0, 10));
    setWarranty(order.warranty || '');
    setNotes(order.notes || '');

    const matchedBank =
      VIETNAMESE_BANKS.find(
        (b) =>
          b.id === order.bankId ||
          (order.bankName && b.shortName.toLowerCase().includes(order.bankName.toLowerCase()))
      ) ||
      VIETNAMESE_BANKS.find((b) => b.id === savedBank.bankId) ||
      VIETNAMESE_BANKS[0];

    setSelectedBankId(matchedBank.id);
    setBankAccountNumber(order.bankAccountNumber || '');
    setBankAccountOwner(order.bankAccountOwner || '');

    if (order.paymentDeposit) {
      setPaymentDeposit(order.paymentDeposit);
    } else if (order.depositAmount > 0) {
      setPaymentDeposit(
        order.depositMethod === 'transfer'
          ? {
              method: 'transfer',
              amount: order.depositAmount,
              bankName: order.bankName || matchedBank.shortName,
              bankCode: matchedBank.code,
              bankLogo: matchedBank.logo,
              accountNumber: order.bankAccountNumber || savedBank.accountNumber,
              accountName: order.bankAccountOwner || savedBank.accountOwner,
            }
          : { method: 'cash', amount: order.depositAmount }
      );
    } else {
      setPaymentDeposit(undefined);
    }

    setPaymentRemaining(order.paymentRemaining);
    setShippingPayment(order.shippingPayment);
    setShippingPaidBy(order.shippingPaidBy || 'customer');
    onSpeakAction(`Mở sửa đơn ${order.orderCode} của ${order.customerName}`);
    window.setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const totalPrice = parseMoneyInput(totalPriceStr);
  const depositAmount = parseMoneyInput(depositStr);
  const shippingFee = parseMoneyInput(shippingStr);
  const shippingAdjustment = shippingPaidBy === 'customer' ? shippingFee : 0;
  const remainingAmount = Math.max(0, totalPrice + shippingAdjustment - depositAmount);

  useEffect(() => {
    setPaymentRemaining((prev) => {
      if (!prev || prev.amount === remainingAmount) return prev;
      return { ...prev, amount: remainingAmount };
    });
  }, [remainingAmount]);

  useEffect(() => {
    setShippingPayment((prev) => shippingFee <= 0 ? undefined : prev && prev.amount !== shippingFee ? { ...prev, amount: shippingFee } : prev);
  }, [shippingFee]);

  const selectedBank = VIETNAMESE_BANKS.find((b) => b.id === selectedBankId);

  const validateLiveRules = (): Partial<Record<ValidationField, FieldValidationIssue>> => {
    const issues: Partial<Record<ValidationField, FieldValidationIssue>> = {};
    const expectedTotal = totalPrice + (shippingPaidBy === 'customer' ? shippingFee : 0);
    const effectiveDep = paymentDeposit ? paymentDeposit.amount : depositAmount;
    const effectiveRem = paymentRemaining ? paymentRemaining.amount : remainingAmount;

    if (totalPrice > 0 && effectiveDep > expectedTotal) {
      issues.depositAmount = {
        field: 'depositAmount',
        message: `Tiền cọc (${formatVND(effectiveDep)}) đang lớn hơn giá máy (${formatVND(totalPrice)}).`,
        speech: `Anh Lương ơi, tiền cọc ${formatVNMoneySpeech(effectiveDep)} lớn hơn giá máy ${formatVNMoneySpeech(totalPrice)} rồi anh, anh kiểm tra lại đi, cọc không được lớn hơn giá máy đâu`,
      };
    } else if (
      totalPrice > 0 &&
      (paymentDeposit || paymentRemaining) &&
      effectiveDep + effectiveRem !== expectedTotal
    ) {
      issues.paymentSplit = {
        field: 'paymentSplit',
        message: `Cọc ${formatVND(effectiveDep)} + Còn lại ${formatVND(effectiveRem)} = ${formatVND(effectiveDep + effectiveRem)} ≠ Tổng ${formatVND(expectedTotal)}`,
        speech: `Anh ơi, cọc ${formatVNMoneySpeech(effectiveDep)} cộng còn lại ${formatVNMoneySpeech(effectiveRem)} bằng ${formatVNMoneySpeech(effectiveDep + effectiveRem)}, không bằng tổng tiền ${formatVNMoneySpeech(expectedTotal)}, anh nhập sai rồi`,
      };
    }

    if (phone.trim()) {
      const hasLetters = /[a-zA-Z]/.test(phone);
      if (hasLetters || !isValidVNPhone(phone)) {
        issues.phone = {
          field: 'phone',
          message: 'SĐT phải hợp lệ dạng 0xxxxxxxxx hoặc +84xxxxxxxxx.',
          speech: 'SĐT anh nhập chưa đúng định dạng Việt Nam',
        };
      }
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    if (deliveryDate && deliveryDate < todayIso && !editingOrderId) {
      issues.deliveryDate = {
        field: 'deliveryDate',
        message: `Ngày giao ${deliveryDate} là ngày đã qua.`,
        speech: 'Ngày giao anh chọn đã qua rồi anh',
      };
    }

    return issues;
  };

  // Real-time check while typing (never waits for Lưu đơn!)
  useEffect(() => {
    if (!isActive) return;
    if (skipInitialLiveSpeechRef.current) {
      skipInitialLiveSpeechRef.current = false;
      return;
    }
    if (liveDebounceRef.current) window.clearTimeout(liveDebounceRef.current);

    liveDebounceRef.current = window.setTimeout(() => {
      const liveIssues = validateLiveRules();
      setFieldIssues((prev) => {
        const merged: Partial<Record<ValidationField, FieldValidationIssue>> = { ...liveIssues };
        if (prev.customerName && !customerName.trim()) merged.customerName = prev.customerName;
        if (prev.productName && !productName.trim()) merged.productName = prev.productName;
        if (prev.totalPrice && totalPrice <= 0) merged.totalPrice = prev.totalPrice;
        return merged;
      });

      const firstLive =
        liveIssues.depositAmount ||
        liveIssues.paymentSplit ||
        liveIssues.phone ||
        liveIssues.deliveryDate;

      if (firstLive) {
        const sig = `${firstLive.field}:${firstLive.message}`;
        if (lastSpokenIssueSigRef.current !== sig && !bypassedValidation) {
          lastSpokenIssueSigRef.current = sig;
          onSpeakUrgent(firstLive.speech);
        }
      } else {
        lastSpokenIssueSigRef.current = '';
      }
    }, 1800);

    return () => {
      if (liveDebounceRef.current) window.clearTimeout(liveDebounceRef.current);
    };
  }, [
    isActive,
    totalPrice,
    depositAmount,
    shippingFee,
    paymentDeposit,
    paymentRemaining,
    phone,
    deliveryDate,
    editingOrderId,
    bypassedValidation,
  ]);

  // Habit Learning: Offer optional 1-tap suggested price (never silently auto-fill money amounts)
  useEffect(() => {
    if (!isActive || editingOrderId || !learnedHabits?.topProduct) return;
    const typedNorm = stripAccentsLower(productName);
    const topNorm = stripAccentsLower(learnedHabits.topProduct.name);
    if (
      typedNorm.length >= 4 &&
      (typedNorm === topNorm || topNorm.includes(typedNorm) || typedNorm.includes(topNorm)) &&
      totalPrice <= 0 &&
      habitAutoPricedRef.current !== topNorm
    ) {
      habitAutoPricedRef.current = topNorm;
      const p = learnedHabits.topProduct.typicalPrice;
      if (p > 0) {
        setHabitSuggestedPrice({ name: learnedHabits.topProduct.name, price: p });
        setHabitFillNotice(
          `Anh hay bán ${learnedHabits.topProduct.name} (giá quen ${formatVND(p)}). Bấm áp dụng nếu anh muốn điền nhanh.`
        );
      }
    }
  }, [isActive, editingOrderId, productName, totalPrice, learnedHabits]);

  const matchingCustomers = customers.filter(
    (c) =>
      customerName.trim().length > 0 &&
      (c.name.toLowerCase().includes(customerName.toLowerCase()) || c.phone.includes(customerName))
  );

  const uniqueAddresses = Array.from(
    new Set([
      ...customers.map((c) => c.address).filter(Boolean),
      'Đường Tên Lửa, Bình Trị Đông B, Bình Tân, TP.HCM',
      'Kinh Dương Vương, An Lạc, Bình Tân, TP.HCM',
      'Quốc Lộ 1A, Bình Hưng Hòa, Bình Tân, TP.HCM',
      '293 Nguyễn Văn Linh, Phúc Lợi, Long Biên, Hà Nội',
    ])
  ).filter((a) => address.trim().length > 0 && a.toLowerCase().includes(address.toLowerCase()));

  const applyAiParsedOrder = (parsed: Record<string, unknown>) => {
    if (typeof parsed.customerName === 'string' && parsed.customerName) setCustomerName(parsed.customerName);
    if (typeof parsed.phone === 'string' && parsed.phone) setPhone(parsed.phone);
    if (typeof parsed.address === 'string' && parsed.address) setAddress(parsed.address);
    if (typeof parsed.productName === 'string' && parsed.productName) {
      setProductName(parsed.productName);
      const matchedInv = inventory.find((i) =>
        i.name.toLowerCase().includes(String(parsed.productName).toLowerCase())
      );
      if (matchedInv?.imageUrl) setProductImage(matchedInv.imageUrl);
    }
    if (typeof parsed.totalPrice === 'number' && parsed.totalPrice > 0) {
      setTotalPriceStr(formatMoneyInput(parsed.totalPrice));
    }
    if (typeof parsed.depositAmount === 'number' && parsed.depositAmount > 0) {
      setDepositStr(formatMoneyInput(parsed.depositAmount));
    }
    if (typeof parsed.shippingFee === 'number' && parsed.shippingFee > 0) {
      setShippingStr(formatMoneyInput(parsed.shippingFee));
    }
    if (parsed.paymentType === 'cash') setDepositMethod('cash');
    if (parsed.paymentType === 'transfer') setDepositMethod('transfer');
    if (typeof parsed.bankName === 'string' && parsed.bankName) {
      const foundBank = VIETNAMESE_BANKS.find(
        (b) =>
          b.shortName.toLowerCase().includes(String(parsed.bankName).toLowerCase()) ||
          b.code.toLowerCase() === String(parsed.bankName).toLowerCase()
      );
      if (foundBank) setSelectedBankId(foundBank.id);
    }
    if (typeof parsed.warranty === 'string' && parsed.warranty) setWarranty(parsed.warranty);
    if (typeof parsed.notes === 'string' && parsed.notes) setNotes(parsed.notes);
    if (!aiParseFeedbackSpokenRef.current) {
      aiParseFeedbackSpokenRef.current = true;
      onSpeakAction('Đã phân tích và điền thông tin đơn hàng');
    }
  };

  const tryParseOrderLocally = (content: string): boolean => {
    const draft = parseVoiceOrderDraft(
      `tạo đơn ${content}`,
      customers,
      inventory,
      savedBank,
      null
    );
    const phoneHit = content.match(/\b(0\d{9,10})\b/)?.[1];
    const matchedCust = draft?.customerName
      ? matchCustomerDetails(draft.customerName, customers)
      : null;

    if (draft && (draft.customerName || draft.productName || draft.totalPrice > 0)) {
      applyAiParsedOrder({
        customerName: matchedCust?.name || draft.customerName || '',
        phone: phoneHit || matchedCust?.phone || draft.phone || '',
        address: matchedCust?.address || draft.address || '',
        productName: draft.productName || '',
        totalPrice: draft.totalPrice || 0,
        depositAmount: draft.depositAmount || 0,
        shippingFee: draft.shippingFee || 0,
        paymentType: draft.depositMethod || 'cash',
        bankName: draft.bankName,
        warranty: draft.warranty || '',
      });
      return true;
    }
    return false;
  };

  const handleAiParseText = async (overrideText?: string) => {
    setOrderFormOpen(true);
    const content = (overrideText ?? aiPasteText).trim();
    if (!content || aiParseLockRef.current) return;
    aiParseLockRef.current = true;
    aiParseFeedbackSpokenRef.current = false;
    setAiError('');

    const connected = await isNetworkConnected();
    if (!connected) {
      tryParseOrderLocally(content);
      onReportAppError?.('wifi_offline');
      aiParseLockRef.current = false;
      return;
    }

    // Only run local-first short-circuit when user explicitly chose [Tự động] mode
    if (settings.onlinePriorityMode === 'auto' && settings.apiSaverMode) {
      const localSuccess = tryParseOrderLocally(content);
      if (localSuccess) { aiParseLockRef.current = false; return; }
    }

    setAiParsing(true);
    try {
      if (hasConfiguredClientSlots()) {
        try {
          const unified = await executeUnifiedOrderParse({ text: content });
          applyAiParsedOrder(unified.order || {});
          return;
        } catch (err: unknown) {
          if (err instanceof AllApiKeysExhaustedError) {
            onReportAppError?.('api_key_expired', err.message);
            tryParseOrderLocally(content);
            return;
          }
        }
      }

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), ONLINE_AI_TIMEOUT_MS);
      try {
        const res = await fetch('/api/ai/parse-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: content,
            preferredProvider: settings.preferredAiProvider || 'gemini',
          }),
          signal: controller.signal,
        });
        const data = await res.json();
        if (res.status === 429 || data.quotaExhausted) {
          onReportAppError?.('api_key_expired');
          tryParseOrderLocally(content);
          return;
        }
        if (!res.ok || !data.ok) {
          onReportAppError?.('api_key_expired');
          tryParseOrderLocally(content);
          return;
        }
        applyAiParsedOrder(data.order || {});
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      const stillConnected = await isNetworkConnected();
      onReportAppError?.(stillConnected ? 'api_key_expired' : 'wifi_offline');
      tryParseOrderLocally(content);
    } finally {
      setAiParsing(false);
      aiParseLockRef.current = false;
    }
  };

  const handleAiScanImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setOrderFormOpen(true);
    const file = e.target.files?.[0];
    if (!file || aiParseLockRef.current) return;
    aiParseLockRef.current = true;
    aiParseFeedbackSpokenRef.current = false;
    const connected = await isNetworkConnected();
    if (!connected) {
      onReportAppError?.('wifi_offline');
      aiParseLockRef.current = false;
      return;
    }
    setAiParsing(true);
    setAiError('');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const imgData = typeof reader.result === 'string' ? reader.result : '';
        if (hasConfiguredClientSlots()) {
          try {
            const unified = await executeUnifiedOrderParse({
              imageBase64: imgData,
              mimeType: file.type || 'image/jpeg',
            });
            applyAiParsedOrder(unified.order || {});
            return;
          } catch (err: unknown) {
            if (err instanceof AllApiKeysExhaustedError) {
              onReportAppError?.('api_key_expired', err.message);
              return;
            }
          }
        }

        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), ONLINE_AI_TIMEOUT_MS);
        try {
          const res = await fetch('/api/ai/parse-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: imgData,
              mimeType: file.type || 'image/jpeg',
            }),
            signal: controller.signal,
          });
          const data = await res.json();
          if (res.status === 429 || data.quotaExhausted || !res.ok || !data.ok) {
            onReportAppError?.('api_key_expired');
            return;
          }
          applyAiParsedOrder(data.order || {});
        } finally {
          window.clearTimeout(timer);
        }
      } catch {
        const stillConnected = await isNetworkConnected();
        onReportAppError?.(stillConnected ? 'api_key_expired' : 'wifi_offline');
      } finally {
        setAiParsing(false);
        aiParseLockRef.current = false;
      }
    };
    reader.onerror = () => { setAiParsing(false); aiParseLockRef.current = false; setAiError('Không đọc được ảnh đơn hàng. Anh thử chọn lại ảnh nhé.'); };
    reader.readAsDataURL(file);
  };

  const handleVoiceOrder = () => {
    setOrderFormOpen(true);
    const SpeechRec = createUnifiedSpeechRecCtor();

    if (!SpeechRec) {
      setAiError('Trình duyệt này chưa hỗ trợ thu âm trực tiếp. Anh hãy dán chữ hoặc dùng trên Android APK.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'vi-VN';
    recognition.interimResults = false;
    setIsListeningVoice(true);
    setAiError('');
    audioTaskManager.beginListening(true);
    onSpeakAction('Đang nghe anh đọc thông tin đơn hàng');

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setAiPasteText(transcript);
        handleAiParseText(transcript);
      }
    };
    recognition.onerror = (ev) => {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
      if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
        onReportAppError?.('mic_permission');
      } else {
        setAiError('Không nhận được giọng nói. Anh chạm mic nói lại giúp em nhé.');
        onSpeakUrgent('Em chưa nghe rõ giọng nói, anh bấm thử lại giùm em nhé');
      }
    };
    recognition.onend = () => {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
    };
    try {
      recognition.start();
    } catch {
      setIsListeningVoice(false);
      audioTaskManager.endListening();
    }
  };

  const handleProductImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file);
      setProductImage(compressed);
    } catch {
      // Ignore invalid image file
    }
  };

  const focusField = (field: ValidationField) => {
    const el = fieldRefs.current[field];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (typeof (el as HTMLInputElement).focus === 'function') {
        (el as HTMLInputElement).focus();
      }
    }
  };

  const collectSubmitIssues = (): Partial<Record<ValidationField, FieldValidationIssue>> => {
    const issues = validateLiveRules();

    if (!customerName.trim()) {
      issues.customerName = {
        field: 'customerName',
        message: 'Anh chưa nhập tên khách hàng.',
        speech: 'Anh chưa nhập tên khách',
      };
    }

    if (!phone.trim()) {
      issues.phone = {
        field: 'phone',
        message: 'Anh chưa nhập SĐT khách (SĐT phải đủ 10 số).',
        speech: 'SĐT anh nhập sai rồi, SĐT phải 10 số',
      };
    }

    if (!productName.trim()) {
      issues.productName = {
        field: 'productName',
        message: 'Anh chưa nhập tên máy.',
        speech: 'Anh chưa nhập tên máy',
      };
    }

    if (totalPrice <= 0) {
      issues.totalPrice = {
        field: 'totalPrice',
        message: 'Giá bán máy đang bằng 0 hoặc còn trống.',
        speech: 'Anh chưa nhập giá máy kìa',
      };
    }

    return issues;
  };

  const executeOrderSave = () => {
    const finalDepositMethod = paymentDeposit?.method || depositMethod;
    const finalDepositAmount = paymentDeposit ? paymentDeposit.amount : depositAmount;
    const finalRemainingMethod = paymentRemaining?.method || remainingMethod;
    const finalRemainingAmount = remainingAmount;
    const finalPaymentRemaining = paymentRemaining ? { ...paymentRemaining, amount: remainingAmount } : undefined;
    const finalShippingPayment = shippingPayment ? { ...shippingPayment, amount: shippingFee } : undefined;

    const transferDetail =
      paymentDeposit?.method === 'transfer'
        ? paymentDeposit
        : paymentRemaining?.method === 'transfer'
          ? paymentRemaining
          : shippingPayment?.method === 'transfer'
            ? shippingPayment
            : undefined;

    const transferBankId = (transferDetail?.bankCode || selectedBank?.id || '').toLowerCase();
    const transferBankName = transferDetail?.bankName || selectedBank?.shortName || '';
    if (transferDetail?.accountNumber?.trim() && transferBankId && transferBankName) {
      onSaveBankAccount({
        bankId: transferBankId,
        bankName: transferBankName,
        accountNumber: transferDetail.accountNumber.trim(),
        accountOwner: transferDetail.accountName?.trim() || '',
      });
    }

    const orderPayload: Omit<Order, 'id' | 'orderCode' | 'createdAt' | 'status'> = {
      customerName: normalizeVietnamesePersonName(customerName.trim() || 'Khách lẻ'),
      phone: normalizeVNPhoneInput(phone.trim() || '0900000000'),
      address: normalizeVietnameseAddress(address.trim()),
      productName: productName.trim() || 'Máy chưa đặt tên',
      productImage: productImage || undefined,
      totalPrice,
      depositAmount: finalDepositAmount,
      depositMethod: finalDepositMethod,
      shippingFee,
      shippingPaidBy,
      shippingPayment: finalShippingPayment,
      remainingAmount: finalRemainingAmount,
      remainingMethod: finalRemainingMethod,
      deliveryDate,
      bankId: transferDetail ? (transferDetail.bankCode || selectedBank?.id || undefined)?.toLowerCase() : undefined,
      bankName: transferDetail?.bankName || selectedBank?.shortName || undefined,
      bankAccountNumber: transferDetail?.accountNumber?.trim() || undefined,
      bankAccountOwner: transferDetail?.accountName?.trim() || undefined,
      paymentDeposit,
      paymentRemaining: finalPaymentRemaining,
      warranty: warranty.trim() || undefined,
      notes: notes.trim() || undefined,
    };

    const wasEdit = Boolean(editingOrderId && onUpdateOrder);
    const saved =
      wasEdit && editingOrderId && onUpdateOrder
        ? onUpdateOrder(editingOrderId, orderPayload, { skipActionTts: true })
        : onSaveOrder(orderPayload, { skipActionTts: true });

    resetOrderForm();

    if (saved && onAfterSaveOrder) {
      onAfterSaveOrder(saved, wasEdit);
    } else {
      onSpeakAction('Đã lưu đơn hàng và cập nhật sang danh sách khách');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const issues = collectSubmitIssues();
    const issueList = Object.values(issues).filter((x): x is FieldValidationIssue => Boolean(x));

    if (issueList.length > 0 && !bypassedValidation) {
      setFieldIssues(issues);
      const firstIssue = issueList[0];
      onSpeakUrgent(firstIssue.speech);
      focusField(firstIssue.field);
      return;
    }

    executeOrderSave();
  };

  const renderFieldErrorBubble = (field: ValidationField) => {
    const issue = fieldIssues[field];
    if (!issue) return null;
    return (
      <div className="mt-1.5 p-2.5 rounded-2xl bg-red-500/20 border border-red-400/80 text-red-900 dark:text-red-100 text-[11px] font-extrabold space-y-2 shadow-lg backdrop-blur-md">
        <div className="flex items-start justify-between gap-2">
          <p className="min-w-0 flex-1">⚠️ {issue.message}</p>
          <button
            type="button"
            onClick={() =>
              setFieldIssues((prev) => {
                const next = { ...prev };
                delete next[field];
                return next;
              })
            }
            aria-label="Đóng cảnh báo trường"
            className="w-6 h-6 rounded-full bg-red-500/20 hover:bg-red-500/35 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setBypassedValidation(false);
              focusField(field);
            }}
            className="btn-glass-secondary px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
          >
            Sửa ngay
          </button>
          <button
            type="button"
            onClick={() => {
              setBypassedValidation(true);
              setFieldIssues({});
              executeOrderSave();
            }}
            className="btn-glass-3d px-2.5 py-1 text-[11px] font-extrabold cursor-pointer"
          >
            Vẫn lưu - Tôi biết rồi
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* AI Smart Order Parser Card */}
      <div className="app-card p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="sparkle" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Tạo đơn bằng AI thông minh</h2>
              <p className="text-xs app-text-muted">
                Dán tin nhắn Zalo, nói giọng nói hoặc quét ảnh — Ưu tiên phân tích nội bộ không tốn API Key.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleVoiceOrder}
              className={`${isListeningVoice ? 'btn-glass-3d' : 'btn-glass-secondary'} min-h-[42px] px-3.5 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap`}
            >
              <Icon3D name="mic" size={28} />
              <span>{isListeningVoice ? 'Đang nghe...' : 'Giọng nói tạo đơn'}</span>
            </button>
            <label className="btn-glass-secondary min-h-[42px] px-3.5 py-2 text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap">
              <Icon3D name="camera" size={28} />
              <span>Quét ảnh đơn</span>
              <input type="file" accept="image/*" onChange={handleAiScanImage} className="hidden" />
            </label>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <textarea
            rows={2}
            value={aiPasteText}
            onChange={(e) => setAiPasteText(e.target.value)}
            placeholder='VD: "Anh Sơn 0909123456 ở Bình Tân chốt máy chặt da giá 5tr cọc 500k chuyển khoản ACB"'
            className="flex-1 p-3.5 text-sm app-input resize-none"
          />
          <button
            type="button"
            onClick={() => handleAiParseText()}
            disabled={aiParsing || !aiPasteText.trim()}
            className="btn-glass-3d min-h-[48px] px-5 text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Icon3D name="sparkle" size={28} className={aiParsing ? 'animate-spin' : ''} />
            <span>{aiParsing ? 'Đang phân tích...' : 'Phân tích & Điền'}</span>
          </button>
        </div>
        {aiError && <p className="text-xs text-red-600 font-bold">{aiError}</p>}
      </div>

      {/* Saved orders are the default view; create/edit form opens in an isolated portal */}
      <div className="space-y-4 pb-28">
        {orderFormOpen && createPortal(
          <div className="fixed inset-0 z-[2147483002] flex items-center justify-center bg-slate-950/50 backdrop-blur-md p-3 sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget) setOrderFormOpen(false); }}>
            <div role="dialog" aria-modal="true" aria-label={editingOrderId ? 'Sửa đơn hàng' : 'Tạo đơn hàng mới'} className="w-full max-w-3xl max-h-[88dvh] overflow-y-auto overscroll-contain rounded-[28px] p-3 sm:p-5 pb-[max(28px,env(safe-area-inset-bottom))] shadow-2xl" style={{ background: 'var(--app-card-bg, rgba(235,244,255,.96))', border: '1px solid rgba(255,255,255,.72)', backdropFilter: 'blur(28px)' }}>
        <form
          ref={formRef}
          noValidate
          onSubmit={handleSubmit}
          className="lg:col-span-2 app-card p-5 md:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/40 pb-3">
            <div className="flex items-center gap-3">
              <Icon3D name="orders" size={36} />
              <h2 className="text-lg font-extrabold">
                {editingOrderId
                  ? `Đang sửa đơn #${editingOrderCode || ''}`
                  : 'Thông tin đơn hàng mới'}
              </h2>
            </div>
            <div className="flex items-center gap-2">
              {editingOrderId ? (
                <button
                  type="button"
                  onClick={() => {
                    resetOrderForm();
                    onSpeakAction('Đã hủy sửa đơn');
                  }}
                  className="btn-glass-secondary min-h-[32px] px-3 text-xs font-bold cursor-pointer"
                >
                  Hủy sửa
                </button>
              ) : hasUnsavedDraft ? (
                <button
                  type="button"
                  onClick={() => {
                    resetOrderForm();
                    onSpeakAction('Đã xóa nháp đơn hàng');
                  }}
                  className="btn-glass-secondary min-h-[32px] px-3 text-xs font-bold cursor-pointer"
                >
                  Xóa nháp
                </button>
              ) : null}
              <span className="text-xs app-text-muted font-semibold">
                {editingOrderId ? 'Lưu đè vào đơn cũ (không tạo trùng)' : 'Lưu xong tự đọc lại đơn'}
              </span>
              <button type="button" onClick={() => setOrderFormOpen(false)} className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold">Đóng</button>
            </div>
          </div>

          {/* Fixed Seller Identity Auto-filled (Part 2) */}
          <div className="app-card-muted px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Icon3D name="bank" size={28} />
              <span className="font-bold truncate">
                Người bán (tự điền): <strong>{settings.ownerName || OWNER_IDENTITY.fullName}</strong> ·{' '}
                {settings.shopAddress || OWNER_IDENTITY.shopAddress}
              </span>
            </div>
            <span className="font-mono font-extrabold text-violet-700 dark:text-violet-300 shrink-0">
              {savedBank.bankName} · {savedBank.accountNumber}
            </span>
          </div>

          {prefillNotice && (
            <div className="p-3 rounded-2xl bg-violet-500/20 border border-white/70 text-xs font-extrabold text-violet-900 dark:text-violet-100">
              {prefillNotice}
            </div>
          )}

          {habitFillNotice && (
            <div className="p-3 rounded-2xl bg-emerald-500/18 border border-emerald-400/60 text-xs font-extrabold text-emerald-900 dark:text-emerald-100 flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1">💡 {habitFillNotice}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                {habitSuggestedPrice && habitSuggestedPrice.price > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTotalPriceStr(formatMoneyInput(habitSuggestedPrice.price));
                      onSpeakAction(
                        `Đã áp dụng giá ${formatVNMoneySpeech(habitSuggestedPrice.price)}`
                      );
                      setHabitFillNotice('');
                      setHabitSuggestedPrice(null);
                    }}
                    className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-extrabold cursor-pointer"
                  >
                    Áp dụng {formatVND(habitSuggestedPrice.price)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setHabitFillNotice('');
                    setHabitSuggestedPrice(null);
                  }}
                  aria-label="Đóng gợi ý giá"
                  className="w-6 h-6 rounded-full bg-white/40 hover:bg-white/70 dark:bg-slate-800/60 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 relative">
              <label className="text-xs font-bold">Tên khách hàng</label>
              <input
                ref={(el) => {
                  fieldRefs.current.customerName = el;
                }}
                type="text"
                value={customerName}
                onFocus={() => setShowNameSug(true)}
                onBlur={() => { setCustomerName((v) => normalizeVietnamesePersonName(v)); setTimeout(() => setShowNameSug(false), 180); }}
                onChange={(e) => {
                  setCustomerName(e.target.value);
                  setShowNameSug(true);
                  setBypassedValidation(false);
                }}
                placeholder="Nhập tên khách..."
                className={`w-full min-h-[44px] px-3.5 text-sm app-input ${
                  fieldIssues.customerName ? 'input-error-shake' : ''
                }`}
              />
              {renderFieldErrorBubble('customerName')}
              {showNameSug && matchingCustomers.length > 0 && (
                <div className="absolute z-20 left-0 right-0 top-full mt-1 app-card overflow-hidden">
                  {matchingCustomers.slice(0, 4).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCustomerName(c.name);
                        setPhone(c.phone);
                        if (c.address) setAddress(c.address);
                        setShowNameSug(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-white/30 flex items-center justify-between cursor-pointer"
                    >
                      <span className="font-bold">{c.name}</span>
                      <span className="font-mono app-text-muted">{c.phone}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Số điện thoại / Zalo</label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={(el) => {
                    fieldRefs.current.phone = el;
                  }}
                  type="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(normalizeVNPhoneInput(e.target.value));
                    setBypassedValidation(false);
                  }}
                  onBlur={() => {
                    if (phone.trim()) {
                      setPhone((prev) => normalizeVNPhoneInput(prev));
                    }
                  }}
                  placeholder="+84909xxxxxx hoặc 0909xxxxxx"
                  className={`flex-1 min-w-0 min-h-[44px] px-3.5 text-sm font-mono app-input ${
                    fieldIssues.phone ? 'input-error-shake' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={handlePickPhoneFromContacts}
                  title="Chọn số từ Danh bạ điện thoại"
                  aria-label="Mở danh bạ điện thoại"
                  className="btn-glass-secondary min-h-[44px] px-3 flex items-center gap-1 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  <span>📒</span>
                  <span className="hidden sm:inline">Danh bạ</span>
                </button>
              </div>
              {renderFieldErrorBubble('phone')}
            </div>
          </div>

          <div className="space-y-1.5 relative">
            <label className="text-xs font-bold">Địa chỉ giao máy</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={address}
                onFocus={() => setShowAddressSug(true)}
                onBlur={() => { setAddress((v) => normalizeVietnameseAddress(v)); setTimeout(() => setShowAddressSug(false), 180); }}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setShowAddressSug(true);
                }}
                placeholder="Số nhà, đường, quận/huyện..."
                className="flex-1 min-h-[44px] px-3.5 text-sm app-input"
              />
              <button
                type="button"
                onClick={() => {
                  onSpeakAction('Đang mở bản đồ OpenStreetMap chỉ đường');
                  setShowOrderMapModal(true);
                }}
                title="Mở bản đồ OpenStreetMap chỉ đường & chọn vị trí"
                className="btn-glass-secondary min-h-[44px] px-3.5 flex items-center gap-1.5 text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                <Icon3D name="address" size={28} />
                <span>Maps</span>
              </button>
            </div>
            {showAddressSug && uniqueAddresses.length > 0 && (
              <div className="absolute z-20 left-0 right-16 top-full mt-1 app-card overflow-hidden">
                {uniqueAddresses.slice(0, 4).map((addr) => (
                  <button
                    key={addr}
                    type="button"
                    onClick={() => {
                      setAddress(addr);
                      setShowAddressSug(false);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-white/30 cursor-pointer"
                  >
                    {addr}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold">Tên máy & Hình ảnh máy</label>
              <select
                aria-label="Chọn nhanh máy từ Kho"
                value=""
                onChange={(e) => {
                  const val = e.target.value;
                  const foundInv = inventory.find((i) => i.id === val);
                  if (foundInv) {
                    setProductName(foundInv.name);
                    setTotalPriceStr(formatMoneyInput(foundInv.price));
                    if (foundInv.imageUrl) setProductImage(foundInv.imageUrl);
                    const condWarranty = foundInv.condition?.match(
                      /bảo hành\s+([^,.;]+)/i
                    )?.[1];
                    if (condWarranty) {
                      setWarranty(condWarranty.trim());
                    }
                  }
                }}
                className="text-xs px-3 py-1.5 app-input cursor-pointer"
              >
                <option value="">
                  {inventory.length > 0
                    ? `-- Chọn nhanh từ Kho (${inventory.length}) --`
                    : '-- Kho chưa có máy (thêm ở tab Kho) --'}
                </option>
                {inventory.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({formatVND(i.price)})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-2 items-center">
              <input
                ref={(el) => {
                  fieldRefs.current.productName = el;
                }}
                type="text"
                value={productName}
                onChange={(e) => {
                  setProductName(e.target.value);
                  setBypassedValidation(false);
                }}
                placeholder="VD: Máy chặt da, Máy gò mũi giày..."
                className={`flex-1 min-h-[44px] px-3.5 text-sm app-input ${
                  fieldIssues.productName ? 'input-error-shake' : ''
                }`}
              />
              <label className="btn-glass-secondary min-h-[44px] px-3.5 flex items-center gap-1.5 text-xs font-bold cursor-pointer whitespace-nowrap">
                <Icon3D name="camera" size={28} />
                <span>{productImage ? 'Đổi ảnh' : 'Ảnh máy'}</span>
                <input type="file" accept="image/*" onChange={handleProductImageUpload} className="hidden" />
              </label>
            </div>
            {renderFieldErrorBubble('productName')}
            {productImage && (
              <div className="flex items-center gap-3 pt-1">
                <img
                  src={productImage}
                  alt="Ảnh máy đơn hàng"
                  className="w-16 h-20 rounded-xl object-cover border border-white/70 shadow-sm"
                  referrerPolicy="no-referrer"
                />
                <span className="text-xs app-text-muted">Ảnh sẽ tự động gắn vào Phiếu bán hàng khi in.</span>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-xs font-bold flex items-center gap-1.5">Giá bán máy (₫) {fieldIssues.totalPrice && <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-red-600 text-white text-[10px] font-black">!</span>}</label>
              <input
                ref={(el) => { fieldRefs.current.totalPrice = el; }}
                type="text"
                inputMode="numeric"
                value={totalPriceStr}
                onChange={(e) => { setTotalPriceStr(formatMoneyInput(e.target.value)); setBypassedValidation(false); }}
                onBlur={() => setTotalPriceStr((v) => v.trim() ? formatMoneyInput(v) : '0')}
                placeholder="0"
                className={`w-full min-h-[44px] px-3.5 text-sm font-mono font-bold tabular-nums app-input ${fieldIssues.totalPrice ? 'input-error-shake border-red-500 bg-red-50/50' : ''}`}
              />
              {totalPrice > 0 && <p className="text-xs font-mono font-bold text-purple-700 dark:text-purple-300">= {formatVND(totalPrice)}</p>}
              {renderFieldErrorBubble('totalPrice')}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5 items-end">
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold flex items-center gap-1">Tiền khách cọc (₫) {fieldIssues.depositAmount && <span className="text-red-600">!</span>}</label>
                <input
                  ref={(el) => { fieldRefs.current.depositAmount = el; }}
                  type="text"
                  inputMode="numeric"
                  value={depositStr}
                  onChange={(e) => {
                    const formatted = formatMoneyInput(e.target.value);
                    setDepositStr(formatted);
                    setBypassedValidation(false);
                    if (paymentDeposit) setPaymentDeposit({ ...paymentDeposit, amount: parseMoneyInput(formatted) });
                  }}
                  onBlur={() => setDepositStr((v) => v.trim() ? formatMoneyInput(v) : '0')}
                  placeholder="0"
                  className={`w-full min-h-[44px] px-3 text-sm font-mono font-bold tabular-nums app-input ${fieldIssues.depositAmount ? 'input-error-shake border-red-500 bg-red-50/50' : ''}`}
                />
                {depositAmount > 0 && <p className="text-[11px] font-mono app-text-muted">= {formatVND(depositAmount)}</p>}
                {renderFieldErrorBubble('depositAmount')}
              </div>
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold">Nhận tiền cọc</label>
                <button type="button" onClick={() => setActivePaymentSheet('deposit')} className="w-full min-h-[44px] app-card-muted rounded-xl px-2.5 py-2 flex items-center justify-between gap-1.5 text-left">
                  <span className="min-w-0 truncate text-[11px] font-bold">{!paymentDeposit ? 'Tiền mặt / Chuyển khoản' : paymentDeposit.method === 'cash' ? 'Tiền mặt' : ['Chuyển khoản', paymentDeposit.bankName, paymentDeposit.accountNumber, paymentDeposit.accountName].filter(Boolean).join(' · ')}</span>
                  <span className="shrink-0 text-[10px] font-extrabold text-purple-700">{paymentDeposit ? 'Sửa' : 'Chọn'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5 items-end">
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold">Phí vận chuyển (₫)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={shippingStr}
                  onChange={(e) => setShippingStr(formatMoneyInput(e.target.value))}
                  onBlur={() => setShippingStr((v) => v.trim() ? formatMoneyInput(v) : '0')}
                  placeholder="0"
                  className="w-full min-h-[44px] px-3 text-sm font-mono font-bold tabular-nums app-input"
                />
                {shippingFee > 0 && <p className="text-[11px] font-mono app-text-muted">= {formatVND(shippingFee)}</p>}
              </div>
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold">Nhận phí vận chuyển</label>
                <button type="button" onClick={() => setActivePaymentSheet('shipping')} className="w-full min-h-[44px] app-card-muted rounded-xl px-2.5 py-2 flex items-center justify-between gap-1.5 text-left">
                  <span className="min-w-0 truncate text-[11px] font-bold">{!shippingPayment ? 'Tiền mặt / Chuyển khoản' : shippingPayment.method === 'cash' ? 'Tiền mặt' : ['Chuyển khoản', shippingPayment.bankName, shippingPayment.accountNumber, shippingPayment.accountName].filter(Boolean).join(' · ')}</span>
                  <span className="shrink-0 text-[10px] font-extrabold text-purple-700">{shippingPayment ? 'Sửa' : 'Chọn'}</span>
                </button>
              </div>
              <div className="col-span-2 flex items-center gap-2 -mt-1">
                <span className="text-[11px] font-bold app-text-muted">Bên trả phí:</span>
                <button type="button" onClick={() => setShippingPaidBy('customer')} className={`min-h-[30px] px-3 rounded-xl text-[11px] font-extrabold ${shippingPaidBy === 'customer' ? 'btn-glass-3d' : 'btn-glass-secondary'}`}>Khách trả</button>
                <button type="button" onClick={() => setShippingPaidBy('owner')} className={`min-h-[30px] px-3 rounded-xl text-[11px] font-extrabold ${shippingPaidBy === 'owner' ? 'btn-glass-3d' : 'btn-glass-secondary'}`}>Chủ trả</button>
              </div>
            </div>

            <div
              ref={(el) => { fieldRefs.current.paymentSplit = el; }}
              className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5 items-end rounded-2xl ${fieldIssues.paymentSplit ? 'p-2 border border-red-400/80 input-error-shake' : ''}`}
            >
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold">Thanh toán còn lại (tự tính)</label>
                <input type="text" readOnly value={formatMoneyInput(String(paymentRemaining ? paymentRemaining.amount : remainingAmount))} className="w-full min-h-[44px] px-3 text-sm font-mono font-bold tabular-nums app-input opacity-90" />
                <p className="text-[10px] app-text-muted">Theo giá bán, phí vận chuyển và tiền cọc.</p>
              </div>
              <div className="space-y-1.5 min-w-0">
                <label className="text-xs font-bold">Nhận thanh toán còn lại</label>
                <button type="button" onClick={() => setActivePaymentSheet('remaining')} className="w-full min-h-[44px] app-card-muted rounded-xl px-2.5 py-2 flex items-center justify-between gap-1.5 text-left">
                  <span className="min-w-0 truncate text-[11px] font-bold">{!paymentRemaining ? 'Tiền mặt / Chuyển khoản' : paymentRemaining.method === 'cash' ? 'Tiền mặt' : ['Chuyển khoản', paymentRemaining.bankName, paymentRemaining.accountNumber, paymentRemaining.accountName].filter(Boolean).join(' · ')}</span>
                  <span className="shrink-0 text-[10px] font-extrabold text-purple-700">{paymentRemaining ? 'Sửa' : 'Chọn'}</span>
                </button>
              </div>
              {renderFieldErrorBubble('paymentSplit')}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold">Ngày giao máy</label>
              <input
                ref={(el) => { fieldRefs.current.deliveryDate = el; }}
                type="date"
                value={deliveryDate}
                onChange={(e) => { setDeliveryDate(e.target.value); setBypassedValidation(false); }}
                className={`w-full min-h-[44px] px-3 text-xs font-mono font-bold app-input ${fieldIssues.deliveryDate ? 'input-error-shake' : ''}`}
              />
              {renderFieldErrorBubble('deliveryDate')}
            </div>
          </div>

          <div className="app-card-muted p-4 flex items-center justify-between">
            <span className="text-sm font-bold">Số tiền khách còn phải thanh toán:</span>
            <span className="text-xl font-extrabold font-mono tabular-nums text-purple-700 dark:text-purple-300">
              {formatVND(paymentRemaining ? paymentRemaining.amount : remainingAmount)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-bold">
                Bảo hành (tự lưu &amp; đồng bộ Google Lịch)
              </label>
              <input
                type="text"
                value={warranty}
                onChange={(e) => setWarranty(e.target.value)}
                placeholder="VD: 12 tháng, 6 tháng, hoặc 08/12/2027"
                className="w-full min-h-[42px] px-3.5 text-sm app-input"
              />
              <p className="text-[11px] app-text-muted leading-snug">
                Khi lưu đơn có điền bảo hành, ứng dụng tự tạo nhắc cả ngày giao máy &amp; ngày bảo hành lên Google Lịch.
              </p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-bold">Ghi chú thêm</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tình trạng máy, phụ kiện kèm theo..."
                className="w-full min-h-[42px] px-3.5 text-sm app-input"
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn-glass-3d w-full min-h-[50px] px-5 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Icon3D name="save" size={28} />
            <span>{editingOrderId ? 'Cập nhật đơn hàng' : 'Lưu đơn & Đọc lại đơn'}</span>
          </button>
        </form>
            </div>
          </div>,
          document.body
        )}

        {/* Saved Orders */}
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="orders" size={36} />
            <div>
              <h3 className="text-base font-extrabold">Đơn đã lưu ({orders.length})</h3>
              {orders.length > 0 && (
                <p className="text-[11px] app-text-muted font-medium">
                  Bấm giữ vào đơn để hiện nút sửa hoặc xóa
                </p>
              )}
            </div>
            <button type="button" onClick={() => { setOrderFormOpen(true); }} className="btn-glass-3d min-h-[40px] px-4 text-xs font-extrabold shrink-0">+ Tạo đơn</button>
          </div>

          {orders.length === 0 ? (
            <p className="text-xs app-text-muted py-6 text-center">
              Chưa có đơn hàng nào được lưu.
            </p>
          ) : (
            <div className="space-y-3 max-h-[700px] overflow-y-auto pr-1">
              {orders.map((order) => {
                const isPressing = pressingOrderId === order.id;
                const isBubbleOpen = bubbleAnchor?.order.id === order.id;
                return (
                  <div
                    key={order.id}
                    {...getCardHandlers(order)}
                    className={`app-card-muted p-3.5 touch-callout-none transition-all duration-200 cursor-pointer border ${
                      order.remainingAmount > 0 ? 'border-red-500/90 ring-1 ring-red-400/35' : 'border-transparent'
                    } ${
                      isPressing
                        ? 'scale-[0.98] ring-2 ring-purple-400/70'
                        : isBubbleOpen
                          ? 'ring-2 ring-purple-500/85 shadow-lg'
                          : ''
                    }`}
                  >
                    <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-3 items-stretch">
                      <div className="min-h-[150px] rounded-2xl overflow-hidden bg-gradient-to-br from-indigo-500 to-fuchsia-500 border border-white/70 flex items-center justify-center">
                        {order.productImage ? (
                          <img src={order.productImage} alt={order.productName} className="w-full h-full min-h-[150px] object-cover" />
                        ) : (
                          <Icon3D name="inventory" size={48} />
                        )}
                      </div>
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[10px] app-text-muted">
                          <span className="font-mono font-bold truncate">#{order.orderCode}</span>
                          <span className="shrink-0">{order.deliveryDate || new Date(order.createdAt).toLocaleDateString('vi-VN')}</span>
                        </div>
                        <p className="font-extrabold text-sm leading-snug">{order.customerName}</p>
                        <p className="text-[11px] app-text-muted">{order.phone}</p>
                        <p className="text-xs font-semibold leading-snug">{order.productName}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button type="button" onClick={(e) => { e.stopPropagation(); void nativeCallPhone(order.phone, order.customerName); }} className="min-h-[30px] px-2 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold flex items-center gap-1"><Icon3D name="phone" size={28} /> Gọi</button>
                          <button type="button" onClick={(e) => { e.stopPropagation(); void nativeOpenZalo(order.phone); }} className="relative z-10 pointer-events-auto min-h-[30px] px-2 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[10px] font-extrabold flex items-center gap-1"><Icon3D name="zalo" size={28} /> Zalo</button>
                          <button type="button" title="Sao chép số điện thoại" onClick={(e) => { e.stopPropagation(); const value = (order.phone || '').trim(); if (navigator.clipboard?.writeText) { void navigator.clipboard.writeText(value); } else { const field = document.createElement('textarea'); field.value = value; field.style.position = 'fixed'; field.style.opacity = '0'; document.body.appendChild(field); field.select(); try { document.execCommand('copy'); } finally { document.body.removeChild(field); } } }} className="min-h-[30px] px-2 rounded-full bg-slate-500/10 text-slate-700 dark:text-slate-200 text-[10px] font-extrabold">SĐT</button>
                          <button type="button" onClick={(e) => { e.stopPropagation(); const url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.address || order.customerName)}`; window.open(url, '_blank', 'noopener,noreferrer'); }} className="min-h-[30px] px-2 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-extrabold flex items-center gap-1"><Icon3D name="address" size={28} /> Maps</button>
                        </div>
                        <p className="text-sm font-extrabold font-mono tabular-nums text-purple-700 dark:text-purple-300">{formatVND(order.totalPrice)}</p>
                        <p className="text-[11px] font-semibold">Cọc {formatVND(order.depositAmount)} · Còn {formatVND(order.remainingAmount)}</p>
                        {order.remainingAmount > 0 && (
                          <p className="text-[11px] font-extrabold text-red-600 dark:text-red-300">! CHƯA THANH TOÁN · NỢ {formatVND(order.remainingAmount)}</p>
                        )}
                        <button
                          type="button"
                          onClick={() => onPreviewOrder(order)}
                          className="btn-glass-3d min-h-[34px] px-3 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Icon3D name="print" size={28} />
                          <span>In phiếu</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating Long-Press Action Bubble (Sửa / Xóa đơn) */}
      <OrderActionBubble
        anchor={bubbleAnchor}
        theme={settings.theme}
        onClose={closeBubble}
        onEdit={startEditingOrder}
        onDelete={(ord) => {
          if (editingOrderId === ord.id) {
            setEditingOrderId(null);
            setEditingOrderCode(null);
            setPrefillNotice('');
          }
          onDeleteOrder?.(ord.id);
        }}
      />

      {/* Liquid Glass Bottom Sheet cho 2 ô Hình thức thanh toán */}
      <PaymentMethodBottomSheet
        isOpen={activePaymentSheet !== null}
        fieldType={activePaymentSheet || 'deposit'}
        initialValue={activePaymentSheet === 'deposit' ? paymentDeposit : activePaymentSheet === 'shipping' ? shippingPayment : paymentRemaining}
        suggestedAmount={activePaymentSheet === 'deposit' ? depositAmount : activePaymentSheet === 'shipping' ? shippingFee : remainingAmount}
        savedBank={savedBank}
        onClose={() => setActivePaymentSheet(null)}
        onSave={(detail) => {
          setBypassedValidation(false);
          if (activePaymentSheet === 'deposit') {
            setPaymentDeposit(detail);
            setDepositMethod(detail.method);
            setDepositStr(formatMoneyInput(detail.amount));
          } else if (activePaymentSheet === 'shipping') {
            setShippingPayment(detail);
            setShippingStr(formatMoneyInput(detail.amount));
          } else {
            setPaymentRemaining(detail);
            setRemainingMethod(detail.method);
          }

          if (detail.method === 'transfer' && detail.accountNumber) {
            setSelectedBankId((detail.bankCode || 'vcb').toLowerCase());
            setBankAccountNumber(detail.accountNumber);
            setBankAccountOwner(detail.accountName || OWNER_IDENTITY.accountOwner);
            onSaveBankAccount({
              bankId: (detail.bankCode || 'vcb').toLowerCase(),
              bankName: detail.bankName || '',
              accountNumber: detail.accountNumber,
              accountOwner: detail.accountName || OWNER_IDENTITY.accountOwner,
            });
          }

          onSpeakAction(
            detail.method === 'cash'
              ? `Đã chọn tiền mặt ${formatVND(detail.amount)}`
              : `Đã chọn chuyển khoản ${detail.bankName} ${formatVND(detail.amount)}`
          );
        }}
      />

      {/* Interactive OpenStreetMap + Leaflet Directions Modal */}
      <OsmMapModal
        isOpen={showOrderMapModal}
        destinationAddress={address || settings.shopAddress || OWNER_IDENTITY.shopAddress}
        destinationLabel={customerName.trim() || 'Điểm giao máy'}
        customerPhone={phone.trim() || undefined}
        shopAddress={settings.shopAddress || OWNER_IDENTITY.shopAddress}
        shopLat={settings.shopLat}
        shopLon={settings.shopLon}
        shopAddressConfigured={Boolean(settings.shopAddressConfigured)}
        onOpenShopSettings={onOpenShopSettings}
        onClose={() => setShowOrderMapModal(false)}
        onSelectAddress={(pickedAddress) => setAddress(pickedAddress)}
        onSpeakAction={onSpeakAction}
      />

      {/* Contact Picker Modal (fallback or multi-select when Contacts.getContacts is used) */}
      {contactPickerOpen && createPortal(
        <div
          className="fixed inset-0 z-[2147483000] bg-slate-950/55 backdrop-blur-md flex items-center justify-center p-4 pointer-events-auto"
          role="presentation"
          onClick={() => setContactPickerOpen(false)}
          onTouchMove={(event) => event.stopPropagation()}
        >
          <div
            className="app-card relative z-[2147483001] max-w-md w-full p-5 space-y-3 max-h-[82dvh] flex flex-col pointer-events-auto shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Chọn khách từ Danh bạ"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => { if (event.key === 'Escape') setContactPickerOpen(false); }}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">📒 Chọn khách từ Danh bạ</h3>
              <button
                type="button"
                onClick={() => setContactPickerOpen(false)}
                className="btn-glass-secondary px-3 py-1.5 text-xs font-bold cursor-pointer"
              >
                Đóng
              </button>
            </div>
            <input
              type="text"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              placeholder="Tìm tên hoặc số điện thoại..."
              className="app-input w-full min-h-[40px] px-3 text-xs"
            />
            {contactError && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-rose-600">{contactError}</p>
                {contactsPermissionDenied && Capacitor.isNativePlatform() && (
                  <button
                    type="button"
                    onClick={handlePickPhoneFromContacts}
                    disabled={loadingContacts}
                    className="btn-glass-secondary w-full min-h-[42px] px-3 text-xs font-extrabold disabled:opacity-50"
                  >
                    Cấp quyền Danh bạ / Thử lại
                  </button>
                )}
              </div>
            )}
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {loadingContacts ? (
                <p className="text-xs app-text-muted text-center py-4">Đang đọc danh bạ...</p>
              ) : (
                deviceContacts
                  .filter((c) => {
                    const q = stripAccentsLower(contactSearch);
                    if (!q) return true;
                    return (
                      stripAccentsLower(c.name).includes(q) ||
                      c.phone.toLowerCase().includes(q)
                    );
                  })
                  .slice(0, 60)
                  .map((c, idx) => (
                    <button
                      key={`${c.phone}-${idx}`}
                      type="button"
                      onClick={() => applyPickedContact(c.name, c.phone)}
                      className="w-full app-card-muted p-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/60 cursor-pointer"
                    >
                      <span className="text-xs font-extrabold truncate">{c.name}</span>
                      <span className="text-xs font-mono app-text-muted shrink-0">
                        {normalizeVNPhoneInput(c.phone)}
                      </span>
                    </button>
                  ))
              )}
              {!loadingContacts && deviceContacts.length === 0 && (
                <p className="text-xs app-text-muted text-center py-4">
                  Chưa tìm thấy liên hệ có số điện thoại.
                </p>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
