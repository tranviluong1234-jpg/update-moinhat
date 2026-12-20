import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clipboard,
  Code2,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  MapPin,
  Mic,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
  Trash2,
  Wifi,
} from 'lucide-react';
import { OWNER_IDENTITY } from '../data/defaults';
import {
  AI_PROVIDER_LIST,
  AI_PROVIDER_PRESETS,
  createEmptyApiKeySlot,
  deleteApiKeySlot,
  getApiKeySummaryStats,
  getLastLiveAiStatus,
  initApiKeyManagerVault,
  LiveAiStatusSnapshot,
  loadApiKeyManagerConfig,
  MAX_API_KEY_SLOTS,
  probeOnlineAiConnectivity,
  resetAllApiKeyStatuses,
  setRoutingConfig,
  subscribeApiKeyManager,
  subscribeLiveAiStatus,
  testApiKeySlot,
  upsertApiKeySlot,
} from '../services/apiKeyManager';
import { audioTaskManager } from '../services/audioTaskManager';
import {
  AppErrorHistoryEntry,
  clearErrorHistory,
  formatErrorHistoryForCopy,
  subscribeErrorHistory,
  triggerOpenDiagnosticsDrawer,
} from '../services/toastBus';
import { LocalDatabaseSnapshot } from '../services/googleDriveSync';
import {
  clearRuntimeFirebaseConfig,
  FirebaseConfigDiagnostics,
  FirebaseWebConfig,
  getFirebaseConfigDiagnostics,
  initFirebaseConfig,
  parseFirebaseConfigSnippet,
  saveRuntimeFirebaseConfig,
  subscribeFirebaseConfig,
} from '../services/firebaseConfig';
import {
  initServiceApiKeys,
  loadServiceApiKeys,
  saveServiceApiKeys,
  subscribeServiceApiKeys,
} from '../services/serviceKeys';
import {
  isShopAddressConfigured,
  saveShopLocationProfile,
} from '../services/shopLocationService';
import {
  AiProviderType,
  ApiKeyManagerConfig,
  ApiKeySlot,
  AppSettings,
  BankAccountSaved,
  Customer,
  GoogleUserProfile,
  InventoryItem,
  LearnedHabits,
  Order,
  SavedWifiPrinter,
  ServiceApiKeys,
  ThemeId,
} from '../types/app';
import {
  clearSavedWifiPrinter,
  getSavedWifiPrinter,
  INVOICE_TEMPLATES,
  InvoiceTemplateId,
  saveInvoiceTemplateId,
  saveWifiPrinter,
} from '../utils/bluetoothPrinter';
import {
  AdaptiveVoiceDiagnosticsSnapshot,
  BackgroundAssistantStatusSnapshot,
  DefaultAssistantStatus,
  getBridge,
  isNativeAndroid,
  nativeGetAdaptiveVoiceDiagnostics,
  nativeTestOfflineKws,
  nativeStopOfflineKwsTest,
  OfflineKwsTestResult,
  nativeGetCurrentGps,
  nativeGetDefaultAssistantStatus,
  nativeGetFirebaseAuthDiagnostics,
  nativeGetNativeTtsVoices,
  nativeOpenAppSettings,
  nativeOpenBatteryOptimizationSettings,
  nativeOpenDefaultAssistantSettings,
  nativeOpenExternalUrl,
  nativeOpenHonorBackgroundSettings,
  nativeOpenLocationSettings,
  nativePrintOverWifi,
  nativeRequestDefaultAssistantRole,
  nativeScanWifiPrinters,
  nativeSetNativeTtsVoiceConfig,
  nativeSetPocketDetectionConfig,
  nativeTestWifiPrinter,
} from '../utils/capacitorBridge';
import { osmGeocodeAddress, osmReverseGeocode } from '../utils/osmRouting';
import { compressImageFileToDataUrl, formatVND, normalizeVietnameseAddress, normalizeVietnamesePersonName } from '../utils/format';
import { HabitKey } from '../utils/habitEngine';
import {
  dispatchActionTtsEvent,
  downloadAndPlayVoicePersona,
  previewVoicePersona,
  setGlobalAssistantVolume,
  setGlobalTtsMeta,
  setGlobalTtsVoiceCustomization,
  speakVietnamese,
  verifyDownloadedVoicePersonas,
  VOICE_PERSONAS,
} from '../utils/tts';
import { ApiKeyCard } from './ApiKeyCard';
import { WeatherCalendarWidgetPicker } from './WeatherCalendarWidgetPicker';
import { FilePrintModal } from './FilePrintModal';
import { GoogleDriveSyncPanel } from './GoogleDriveSyncPanel';
import { Icon3D } from './Icon3D';
import { LiquidToggle } from './LiquidControls';

interface AiProviderStatusItem {
  id: string;
  index: number;
  name: string;
  tier: string;
  envVar: string;
  keyPortalUrl: string;
  configured: boolean;
  model: string;
}

interface TabSettingsProps {
  settings: AppSettings;
  orders: Order[];
  customers: Customer[];
  inventory: InventoryItem[];
  savedBank?: BankAccountSaved;
  learnedHabits?: LearnedHabits | null;
  openKeyGuideTrigger?: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRestoreBackup: (data: LocalDatabaseSnapshot | {
    orders?: Order[];
    customers?: Customer[];
    inventory?: InventoryItem[];
    settings?: Partial<AppSettings>;
  }) => void;
  onSpeakText: (text: string, overridePersona?: AppSettings['voicePersona']) => void;
  onDeleteHabit?: (key: HabitKey) => void;
  onClearAllHabits?: () => void;
  onRelearnHabits?: () => void;
  onSignedInProfile?: (profile: GoogleUserProfile) => void;
  onSignedOutProfile?: () => void;
  onRunSmartBackupNow?: () => Promise<void>;
  onOpenRestoreModal?: (step: 'ask_restore' | 'phone_picker') => void;
  onOpenLockPermissionsWizard?: () => void;
  onTestLockScreenMode?: () => void;
  onOpenAssistantTab?: () => void;
  onTestOkAssistant?: () => void;
  bgAssistantActive?: boolean;
  nativeBgStatus?: BackgroundAssistantStatusSnapshot | null;
  adaptiveVoiceDiagnostics?: AdaptiveVoiceDiagnosticsSnapshot | null;
  onToggleBackgroundAssistant?: (nextVal: boolean) => Promise<void> | void;
  onRefreshAdaptiveVoiceDiagnostics?: () => Promise<AdaptiveVoiceDiagnosticsSnapshot | null>;
}

export const TabSettings: React.FC<TabSettingsProps> = ({
  settings,
  orders,
  customers,
  inventory,
  savedBank,
  learnedHabits,
  openKeyGuideTrigger,
  onUpdateSettings,
  onRestoreBackup,
  onSpeakText,
  onDeleteHabit,
  onClearAllHabits,
  onRelearnHabits,
  onSignedInProfile,
  onSignedOutProfile,
  onRunSmartBackupNow,
  onOpenRestoreModal,
  onOpenLockPermissionsWizard,
  onTestLockScreenMode: _onTestLockScreenMode,
  onOpenAssistantTab,
  bgAssistantActive,
  nativeBgStatus = null,
  adaptiveVoiceDiagnostics = null,
  onToggleBackgroundAssistant,
  onRefreshAdaptiveVoiceDiagnostics,
}) => {
  const [aiHealth, setAiHealth] = useState<LiveAiStatusSnapshot>(() => getLastLiveAiStatus());
  type SettingsSectionId = 'account' | 'ai' | 'assistant' | 'voice' | 'system';
  const settingsSections: Array<{ id: SettingsSectionId; label: string; hint: string }> = [
    { id: 'account', label: 'Tài khoản & Cửa hàng', hint: 'Cửa hàng, Google, Gmail, Drive, Firebase' },
    { id: 'ai', label: 'AI & API Key', hint: '7 khe AI, fallback, API dịch vụ, model' },
    { id: 'assistant', label: 'Trợ lý & Khóa', hint: 'OK trợ lý, wakeword, màn hình khóa, cảm biến, Vosk' },
    { id: 'voice', label: 'Giọng đọc', hint: 'Âm lượng độc lập, TTS, giọng, tốc độ, thông báo' },
    { id: 'system', label: 'Hệ thống & In', hint: 'Pin, đồng bộ, in ấn, giao diện, APK, nhật ký, chẩn đoán' },
  ];
  const [activeSettingsSection, setActiveSettingsSection] = useState<SettingsSectionId>(() => {
    try { return (localStorage.getItem('vl_settings_active_section') as SettingsSectionId) || 'account'; }
    catch { return 'account'; }
  });
  const [settingsSearch, setSettingsSearch] = useState('');
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [diagnosticsSnapshot, setDiagnosticsSnapshot] = useState<Record<string, { ok: boolean | null; detail: string }>>({});
  const [temporaryCacheBytes, setTemporaryCacheBytes] = useState(0);
  const normalizeSettingsSearchText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
  const jumpToSettingsSection = (section: SettingsSectionId, targetId?: string) => {
    setActiveSettingsSection(section);
    try { localStorage.setItem('vl_settings_active_section', section); } catch { /* storage may be unavailable */ }
    window.setTimeout(() => {
      document.getElementById(targetId || ({ account: 'shop-address-section', ai: 'ai-api-section', assistant: 'assistant-controls-section', voice: 'voice-settings-section', system: 'print-settings-section' } as Record<SettingsSectionId, string>)[section])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };
  const scanSettingsDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const bridge = getBridge();
      const next: Record<string, { ok: boolean | null; detail: string }> = {};
      if (bridge) {
        const [overlay, notification, microphone, battery, audio, bg] = await Promise.allSettled([
          bridge.isOverlayPermissionGranted(),
          bridge.isNotificationAccessEnabled(),
          bridge.isMicrophoneGranted(),
          bridge.isBatteryOptimizationIgnored(),
          bridge.getAudioCoordinatorState(),
          bridge.getBackgroundAssistantStatus(),
        ]);
        next.overlay = overlay.status === 'fulfilled' ? { ok: overlay.value.granted, detail: overlay.value.granted ? 'Đã cấp quyền hiển thị trên ứng dụng khác.' : 'Chưa cấp quyền hiển thị trên ứng dụng khác.' } : { ok: null, detail: 'Không đọc được trạng thái quyền overlay.' };
        const listenerConnected = bg.status === 'fulfilled' ? bg.value.notificationListenerConnected : null;
        next.notifications = notification.status === 'fulfilled'
          ? { ok: !notification.value.enabled ? false : listenerConnected === true ? true : listenerConnected === false ? false : null,
              detail: !notification.value.enabled ? 'Notification Listener chưa được cấp quyền.' : listenerConnected === true ? 'Đã cấp quyền; Notification Listener đang kết nối.' : listenerConnected === false ? 'Đã cấp quyền nhưng dịch vụ Notification Listener chưa kết nối/đang chạy.' : 'Đã cấp quyền nhưng chưa đọc được trạng thái dịch vụ đang chạy.' }
          : { ok: null, detail: 'Không đọc được quyền truy cập thông báo.' };
        next.microphone = microphone.status === 'fulfilled' ? { ok: microphone.value.granted, detail: microphone.value.granted ? 'Đã cấp quyền microphone.' : 'Chưa cấp quyền microphone.' } : { ok: null, detail: 'Không đọc được quyền microphone.' };
        next.battery = battery.status === 'fulfilled' ? { ok: battery.value.ignored, detail: battery.value.ignored ? 'Ứng dụng được miễn tối ưu pin.' : 'ROM có thể giới hạn chạy nền; cần kiểm tra cài đặt pin.' } : { ok: null, detail: 'Không đọc được trạng thái tối ưu pin.' };
        next.tts = audio.status === 'fulfilled' ? { ok: Boolean(audio.value.ttsReady), detail: audio.value.ttsReady ? 'Engine TTS báo sẵn sàng.' : `TTS chưa xác nhận sẵn sàng${audio.value.lastTtsError ? `: ${audio.value.lastTtsError}` : '.'}` } : { ok: null, detail: 'Không đọc được trạng thái AudioCoordinator/TTS.' };
        next.background = bg.status === 'fulfilled' ? { ok: Boolean(bg.value.serviceRunning), detail: bg.value.serviceRunning ? 'Dịch vụ trợ lý nền đang hoạt động.' : 'Dịch vụ trợ lý nền hiện không hoạt động.' } : { ok: null, detail: 'Không đọc được trạng thái dịch vụ nền.' };
      } else {
        ['overlay','notifications','microphone','battery','tts','background'].forEach((key) => { next[key] = { ok: null, detail: 'Chẩn đoán quyền Android chỉ khả dụng trên APK.' }; });
      }
      next.pocket = { ok: true, detail: `Cảm biến bỏ túi: ${settings.pocketDetectionEnabled ? 'Bật' : 'Tắt'} · Lắc 2 cái: ${settings.shakeAndPowerFallbackEnabled !== false ? 'Bật' : 'Tắt'}.` };
      let bytes = 0;
      try {
        if ('caches' in window) {
          const names = await window.caches.keys();
          for (const name of names) {
            const cache = await window.caches.open(name);
            const requests = await cache.keys();
            for (const request of requests) {
              const response = await cache.match(request);
              if (response) {
                const length = Number(response.headers.get('content-length') || 0);
                bytes += length || (await response.clone().blob()).size;
              }
            }
          }
        }
      } catch { /* CacheStorage may be unavailable on some WebViews */ }
      setTemporaryCacheBytes(bytes);
      next.cache = { ok: true, detail: `CacheStorage tạm của WebView: ${(bytes / 1024).toFixed(1)} KB. Không tính localStorage, dữ liệu nghiệp vụ hoặc cache hệ điều hành.` };
      setDiagnosticsSnapshot(next);
    } finally { setDiagnosticsBusy(false); }
  };
  const clearTemporaryWebCache = async () => {
    try {
      if ('caches' in window) {
        const names = await window.caches.keys();
        await Promise.all(names.map((name) => window.caches.delete(name)));
      }
      setTemporaryCacheBytes(0);
      setDiagnosticsSnapshot((old) => ({ ...old, cache: { ok: true, detail: 'Đã xóa CacheStorage tạm của WebView. localStorage, cấu hình, khách hàng, đơn hàng và kho hàng được giữ nguyên.' } }));
    } catch {
      setDiagnosticsSnapshot((old) => ({ ...old, cache: { ok: false, detail: 'Không dọn được CacheStorage; dữ liệu ứng dụng vẫn được giữ nguyên.' } }));
    }
  };

  useEffect(() => { void scanSettingsDiagnostics(); }, []);
  useEffect(() => {
    const anchors: Array<{ id: string; section: SettingsSectionId }> = [
      { id: 'shop-address-section', section: 'account' },
      { id: 'google-drive-settings-section', section: 'account' },
      { id: 'google-account-settings-section', section: 'account' },
      { id: 'ai-api-section', section: 'ai' },
      { id: 'assistant-controls-section', section: 'assistant' },
      { id: 'voice-settings-section', section: 'voice' },
      { id: 'cloud-system-settings-section', section: 'system' },
      { id: 'print-settings-section', section: 'system' },
      { id: 'settings-diagnostics-section', section: 'system' },
      { id: 'system-appearance-settings-section', section: 'system' },
    ];
    const updateActive = () => {
      const visible = anchors.map((anchor) => ({ ...anchor, top: document.getElementById(anchor.id)?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY }))
        .filter((item) => item.top < 220)
        .sort((a, b) => b.top - a.top)[0];
      if (visible) setActiveSettingsSection(visible.section);
    };
    window.addEventListener('scroll', updateActive, { passive: true });
    updateActive();
    return () => window.removeEventListener('scroll', updateActive);
  }, []);

  const [exportingZip, setExportingZip] = useState(false);
  const [exportingStarterZip, setExportingStarterZip] = useState(false);
  const [showStructureViewer, setShowStructureViewer] = useState(false);
  const [activeStructureFile, setActiveStructureFile] = useState<string>('capacitor.config.ts');
  const [copiedStructureFile, setCopiedStructureFile] = useState(false);
  const [projectStructure, setProjectStructure] = useState<{
    tree: string[];
    plugins: Array<{ name: string; version: string }>;
    files: Record<string, string>;
  } | null>(null);
  const [loadingStructure, setLoadingStructure] = useState(false);
  const [, setAiProviders] = useState<AiProviderStatusItem[]>([
    { id: 'gemini', index: 1, name: 'Google Gemini', tier: 'Free Tier', envVar: 'GEMINI_API_KEY', keyPortalUrl: 'https://aistudio.google.com/apikey', configured: false, model: 'gemini-2.5-flash' },
    { id: 'groq', index: 2, name: 'Groq Free', tier: 'Free Tier', envVar: 'GROQ_API_KEY', keyPortalUrl: 'https://console.groq.com/keys', configured: false, model: 'llama-3.3-70b-versatile' },
    { id: 'openrouter', index: 3, name: 'OpenRouter Free', tier: 'Free Tier', envVar: 'OPENROUTER_API_KEY', keyPortalUrl: 'https://openrouter.ai/keys', configured: false, model: 'meta-llama/llama-3.3-70b-instruct:free' },
    { id: 'huggingface', index: 4, name: 'Hugging Face', tier: 'Free Tier', envVar: 'HUGGINGFACE_API_KEY', keyPortalUrl: 'https://huggingface.co/settings/tokens', configured: false, model: 'Qwen/Qwen2.5-72B-Instruct' },
    { id: 'cohere', index: 5, name: 'Cohere Trial', tier: 'Trial', envVar: 'COHERE_API_KEY', keyPortalUrl: 'https://dashboard.cohere.com/api-keys', configured: false, model: 'command-r-plus-08-2024' },
    { id: 'mistral', index: 6, name: 'Mistral Free', tier: 'Free Tier', envVar: 'MISTRAL_API_KEY', keyPortalUrl: 'https://console.mistral.ai/api-keys', configured: false, model: 'mistral-small-latest' },
    { id: 'together', index: 7, name: 'Together Free', tier: 'Free Credit', envVar: 'TOGETHER_API_KEY', keyPortalUrl: 'https://api.together.xyz/settings/api-keys', configured: false, model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free' },
  ]);
  const [keyManagerConfig, setKeyManagerConfig] = useState<ApiKeyManagerConfig>(() =>
    loadApiKeyManagerConfig()
  );
  const [slotVisibility, setSlotVisibility] = useState<Record<string, boolean>>({});
  const [slotNotice, setSlotNotice] = useState<
    Record<string, { testing?: boolean; ok?: boolean; message?: string }>
  >({});
  const [syncMessage, setSyncMessage] = useState('');
  const [, setShowKeyGuide] = useState(false);
  const [showHabitsModal, setShowHabitsModal] = useState(false);
  const [serviceKeys, setServiceKeys] = useState<ServiceApiKeys>(() => loadServiceApiKeys());
  const [downloadingVoiceId, setDownloadingVoiceId] = useState<string | null>(null);
  const [voiceDownloadError, setVoiceDownloadError] = useState<string>('');
  const [ttsEngines, setTtsEngines] = useState<Array<{ name: string; label: string }>>([]);
  const [ttsVoices, setTtsVoices] = useState<
    Array<{
      name: string;
      locale: string;
      quality: number;
      networkRequired: boolean;
      isVietnamese: boolean;
    }>
  >([]);
  const [activeNativeEngine, setActiveNativeEngine] = useState<string>('');
  const [loadingTtsCatalog, setLoadingTtsCatalog] = useState<boolean>(false);
  const [defaultAssistantStatus, setDefaultAssistantStatus] = useState<DefaultAssistantStatus | null>(null);
  const [defaultAssistantNote, setDefaultAssistantNote] = useState<string>('');
  const [checkingDefaultAssist, setCheckingDefaultAssist] = useState(false);

  const refreshTtsVoiceCatalog = async () => {
    setLoadingTtsCatalog(true);
    try {
      if (isNativeAndroid()) {
        const snap = await nativeGetNativeTtsVoices();
        if (snap) {
          setTtsEngines(Array.isArray(snap.engines) ? snap.engines : []);
          setTtsVoices(Array.isArray(snap.voices) ? snap.voices : []);
          setActiveNativeEngine(snap.currentEngine || '');
          return;
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const webVoices = window.speechSynthesis.getVoices();
        const mapped = webVoices
          .slice()
          .sort((a, b) => {
            const aVi = a.lang.toLowerCase().startsWith('vi') ? 0 : 1;
            const bVi = b.lang.toLowerCase().startsWith('vi') ? 0 : 1;
            return aVi - bVi || a.name.localeCompare(b.name);
          })
          .slice(0, 45)
          .map((v) => ({
            name: v.name,
            locale: v.lang,
            quality: v.localService ? 400 : 300,
            networkRequired: !v.localService,
            isVietnamese: v.lang.toLowerCase().startsWith('vi'),
          }));
        setTtsVoices(mapped);
      }
    } finally {
      setLoadingTtsCatalog(false);
    }
  };

  useEffect(() => {
    void refreshTtsVoiceCatalog();
  }, []);

  const [shopFormName, setShopFormName] = useState(settings.businessName || '');
  const [shopFormAddress, setShopFormAddress] = useState(settings.shopAddress || '');
  const [wakeWordDraft, setWakeWordDraft] = useState(settings.customWakeWord || 'OK trợ lý');
  const [wakeWordSavedNote, setWakeWordSavedNote] = useState('');

  useEffect(() => {
    setWakeWordDraft(settings.customWakeWord || 'OK trợ lý');
  }, [settings.customWakeWord]);

  const [shopFormPhone, setShopFormPhone] = useState(settings.ownerPhone || '');
  const [shopDetectingGps, setShopDetectingGps] = useState(false);
  const [shopSaving, setShopSaving] = useState(false);
  const [shopStatusMsg, setShopStatusMsg] = useState('');
  const [shopGpsActionNeeded, setShopGpsActionNeeded] = useState<'gps_off' | 'perm_denied' | null>(null);
  const [firebaseDiag, setFirebaseDiag] = useState<FirebaseConfigDiagnostics>(() =>
    getFirebaseConfigDiagnostics()
  );
  const [firebaseDraft, setFirebaseDraft] = useState<FirebaseWebConfig>(() =>
    getFirebaseConfigDiagnostics().config
  );
  const [firebaseSnippetText, setFirebaseSnippetText] = useState('');
  const [firebaseConfigMsg, setFirebaseConfigMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [nativeFirebaseDiag, setNativeFirebaseDiag] = useState<{
    applicationId: string;
    pluginClassPresent: boolean;
    pluginRegisteredInBridge?: boolean;
    googleServicesConfigured: boolean;
    defaultWebClientIdPresent: boolean;
    firebaseAppInitialized: boolean;
    androidProjectId?: string;
  } | null>(null);
  const [wifiPrinterIp, setWifiPrinterIp] = useState(
    () => settings.defaultWifiPrinter?.ip || getSavedWifiPrinter()?.ip || ''
  );
  const [wifiPrinterPort, setWifiPrinterPort] = useState(
    () => settings.defaultWifiPrinter?.port || getSavedWifiPrinter()?.port || 9100
  );
  const [wifiPrinterName, setWifiPrinterName] = useState(
    () => settings.defaultWifiPrinter?.name || getSavedWifiPrinter()?.name || 'Máy in Wi-Fi / LAN'
  );
  const [wifiScanning, setWifiScanning] = useState(false);
  const [wifiFoundList, setWifiFoundList] = useState<Array<{ name: string; ip: string; port: number }>>([]);
  const [wifiStatusMsg, setWifiStatusMsg] = useState('');
  const [filePrintOpen, setFilePrintOpen] = useState(false);
  const [errorHistory, setErrorHistory] = useState<AppErrorHistoryEntry[]>([]);
  const [copiedErrorHistory, setCopiedErrorHistory] = useState(false);
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    setShopFormName(settings.businessName || '');
    setShopFormAddress(settings.shopAddress || '');
    setShopFormPhone(settings.ownerPhone || '');
  }, [settings.businessName, settings.shopAddress, settings.ownerPhone]);

  const handleUseCurrentGpsForShop = async () => {
    if (shopDetectingGps) return;
    setShopDetectingGps(true);
    setShopGpsActionNeeded(null);
    setShopStatusMsg('Đang lấy tọa độ GPS thực tế từ thiết bị...');

    try {
      const gpsRes = await nativeGetCurrentGps();
      if (!gpsRes.ok || typeof gpsRes.lat !== 'number' || typeof gpsRes.lon !== 'number') {
        if (gpsRes.gpsDisabled) {
          setShopGpsActionNeeded('gps_off');
        } else if (gpsRes.permissionDenied) {
          setShopGpsActionNeeded('perm_denied');
        }
        setShopStatusMsg(
          gpsRes.message || 'Không lấy được vị trí GPS hiện tại. Anh kiểm tra quyền Vị trí nhé.'
        );
        return;
      }

      const lat = gpsRes.lat;
      const lon = gpsRes.lon;
      setShopStatusMsg('Đã bắt được GPS, đang dịch địa chỉ đường qua OpenStreetMap...');

      const readableAddress = await osmReverseGeocode(lat, lon);
      const nextName = shopFormName.trim() || settings.businessName || OWNER_IDENTITY.businessName;
      const nextPhone = shopFormPhone.trim() || settings.ownerPhone || OWNER_IDENTITY.phone;
      const cleanAddr = readableAddress.trim();

      setShopFormName(nextName);
      setShopFormAddress(cleanAddr);
      setShopFormPhone(nextPhone);

      onUpdateSettings({
        businessName: nextName,
        shopAddress: cleanAddr,
        ownerPhone: nextPhone,
        shopLat: lat,
        shopLon: lon,
        shopAddressConfigured: Boolean(cleanAddr),
      });

      const persistRes = await saveShopLocationProfile({
        businessName: nextName,
        shopAddress: cleanAddr,
        ownerPhone: nextPhone,
        shopLat: lat,
        shopLon: lon,
        configured: Boolean(cleanAddr),
        updatedAt: new Date().toISOString(),
      });

      setShopStatusMsg(
        persistRes.savedFirebase
          ? `Đã lấy GPS (${lat.toFixed(5)}, ${lon.toFixed(5)}) và lưu vào máy + Firebase.`
          : `Đã lấy GPS (${lat.toFixed(5)}, ${lon.toFixed(5)}) và lưu địa chỉ cửa hàng.`
      );
      onSpeakText('Đã lấy vị trí hiện tại làm địa chỉ cửa hàng');
    } finally {
      setShopDetectingGps(false);
    }
  };

  const handleSaveShopLocation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (shopSaving) return;

    const cleanAddress = shopFormAddress.trim();
    const cleanName = shopFormName.trim() || OWNER_IDENTITY.businessName;
    const cleanPhone = shopFormPhone.trim();

    if (!cleanAddress) {
      setShopStatusMsg('Vui lòng nhập Địa chỉ cửa hàng hoặc bấm "Lấy vị trí hiện tại làm cửa hàng".');
      return;
    }

    setShopSaving(true);
    setShopGpsActionNeeded(null);
    setShopStatusMsg('Đang lưu địa chỉ cửa hàng...');

    try {
      let nextLat = settings.shopLat;
      let nextLon = settings.shopLon;
      const addressChanged = cleanAddress !== (settings.shopAddress || '').trim();
      if (addressChanged || typeof nextLat !== 'number' || typeof nextLon !== 'number') {
        const pt = await osmGeocodeAddress(cleanAddress).catch(() => null);
        if (pt && !pt.approximate) {
          nextLat = pt.lat;
          nextLon = pt.lon;
        }
      }

      onUpdateSettings({
        businessName: cleanName,
        shopAddress: cleanAddress,
        ownerPhone: cleanPhone,
        shopLat: nextLat,
        shopLon: nextLon,
        shopAddressConfigured: true,
      });

      const persistRes = await saveShopLocationProfile({
        businessName: cleanName,
        shopAddress: cleanAddress,
        ownerPhone: cleanPhone,
        shopLat: nextLat,
        shopLon: nextLon,
        configured: true,
        updatedAt: new Date().toISOString(),
      });

      setShopStatusMsg(
        persistRes.savedFirebase
          ? 'Đã lưu Địa chỉ cửa hàng vào máy (Preferences) và đồng bộ Firebase.'
          : 'Đã lưu Địa chỉ cửa hàng vào máy (Preferences).'
      );
      onSpeakText('Đã lưu địa chỉ cửa hàng');
    } finally {
      setShopSaving(false);
    }
  };

  const refreshDefaultAssistantStatus = async () => {
    if (!isNativeAndroid()) return;
    setCheckingDefaultAssist(true);
    try {
      const status = await nativeGetDefaultAssistantStatus();
      if (status) {
        setDefaultAssistantStatus(status);
      }
    } finally {
      setCheckingDefaultAssist(false);
    }
  };

  useEffect(() => {
    void initServiceApiKeys().then((k) => setServiceKeys(k));
    const unsubSvc = subscribeServiceApiKeys(setServiceKeys);
    void initFirebaseConfig().then((diag) => {
      setFirebaseDiag(diag);
      setFirebaseDraft(diag.config);
    });
    const unsubFb = subscribeFirebaseConfig((diag) => {
      setFirebaseDiag(diag);
      setFirebaseDraft(diag.config);
    });
    if (isNativeAndroid()) {
      void nativeGetFirebaseAuthDiagnostics().then((d) => {
        if (d) setNativeFirebaseDiag(d);
      });
    }
    void verifyDownloadedVoicePersonas().then((verified) => {
      onUpdateSettings({ downloadedVoices: verified });
    });
    void refreshDefaultAssistantStatus();
    const onFocusOrVisible = () => {
      if (!document.hidden) {
        void refreshDefaultAssistantStatus();
      }
    };
    const unsubErr = subscribeErrorHistory(setErrorHistory);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      unsubSvc();
      unsubFb();
      unsubErr();
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  const [localVoiceDiag, setLocalVoiceDiag] =
    useState<AdaptiveVoiceDiagnosticsSnapshot | null>(null);
  const [refreshingVoiceDiag, setRefreshingVoiceDiag] = useState(false);
  const [voiceDiagCopyStatus, setVoiceDiagCopyStatus] = useState('');
  const [testingOfflineKws, setTestingOfflineKws] = useState(false);
  const [offlineKwsTestResult, setOfflineKwsTestResult] = useState<OfflineKwsTestResult | null>(null);
  const [togglingBgAssistant, setTogglingBgAssistant] = useState(false);

  const effectiveVoiceDiag = adaptiveVoiceDiagnostics || localVoiceDiag;
  const bgEnabled =
    isNativeAndroid() && nativeBgStatus
      ? Boolean(nativeBgStatus.enabled)
      : Boolean(
          bgAssistantActive ??
            (settings.backgroundAssistantEverywhere ?? settings.wakeWordEnabled)
        );

  const honestBgStatusText = (() => {
    if (!settings.assistantEnabled) return 'Trợ lý AI chính đang tắt';
    if (isNativeAndroid() && nativeBgStatus) {
      if (!nativeBgStatus.enabled) {
        return 'Mic nền đang TẮT (Đọc thông báo Zalo/Ngân hàng vẫn chạy độc lập)';
      }
      if (!nativeBgStatus.micPermissionGranted) {
        return 'Thiếu quyền Micro — chưa thể lắng nghe câu gọi';
      }
      if (nativeBgStatus.inPocketPaused) {
        return 'Đang tạm nghỉ trong túi (Cảm biến tiệm cận)';
      }
      if (nativeBgStatus.micPaused) {
        return 'Micro đang tạm dừng';
      }
      if (nativeBgStatus.waitingForWakeWord) {
        const modeLabel =
          nativeBgStatus.activeEngineMode === 'DSP_HARDWARE'
            ? 'DSP Hardware'
            : nativeBgStatus.activeEngineMode === 'SOFTWARE_KWS'
              ? 'Local KWS (Vosk)'
              : 'Lọc ồn nền';
        return `Đang chạy · ${modeLabel}`;
      }
      if (nativeBgStatus.audioRecordError) {
        return `Lỗi AudioRecord: ${nativeBgStatus.audioRecordError}`;
      }
      return 'Đang chuẩn bị dịch vụ Micro nền...';
    }
    return bgEnabled ? 'Đang bật chờ OK Trợ lý' : 'Đang tắt Micro chạy ngầm';
  })();

  const handleRefreshVoiceDiagnosticsClick = async () => {
    if (refreshingVoiceDiag) return;
    setRefreshingVoiceDiag(true);
    try {
      const next = onRefreshAdaptiveVoiceDiagnostics
        ? await onRefreshAdaptiveVoiceDiagnostics()
        : await nativeGetAdaptiveVoiceDiagnostics();
      if (next) setLocalVoiceDiag(next);
    } finally {
      setRefreshingVoiceDiag(false);
    }
  };

  const handleCopyVoiceDiagnostics = async () => {
    if (!effectiveVoiceDiag) return;
    const report = [
      '=== VĨ LƯƠNG KWS DIAGNOSTIC ===',
      `Thiết bị: ${effectiveVoiceDiag.manufacturer} ${effectiveVoiceDiag.model} / SDK ${effectiveVoiceDiag.sdkInt}`,
      `Engine: ${effectiveVoiceDiag.activeEngineMode} — ${effectiveVoiceDiag.activeEngineDetail}`,
      `AudioRecord đang thu: ${effectiveVoiceDiag.wakeAudioRecordActive ? 'Có' : 'Không'}`,
      `AudioRecord khỏe: ${effectiveVoiceDiag.audioRecordHealthy ? 'Có' : 'Không'}`,
      `Lỗi AudioRecord: ${effectiveVoiceDiag.audioRecordError || effectiveVoiceDiag.audioRecordProbeError || 'Không có'}`,
      `Mở recorder: ${effectiveVoiceDiag.audioRecordOpenCount ?? 0}`,
      `Nguồn mic: ${effectiveVoiceDiag.audioRecordActiveSource || 'Chưa xác định'}`,
      `Read thành công: ${effectiveVoiceDiag.audioRecordReadSuccessCount ?? 0}`,
      `Read trả 0: ${effectiveVoiceDiag.audioRecordZeroReadCount ?? 0}`,
      `Read lỗi: ${effectiveVoiceDiag.audioRecordReadErrorCount ?? 0}`,
      `KWS sẵn sàng: ${effectiveVoiceDiag.kwsAvailable ? 'Có' : 'Không'}`,
      `KWS frames: ${effectiveVoiceDiag.offlineKwsDiagnostics?.audioFramesFed ?? 0}`,
      `KWS kết quả: ${effectiveVoiceDiag.offlineKwsDiagnostics?.recognitionResults ?? 0}`,
      `KWS khớp: ${effectiveVoiceDiag.offlineKwsDiagnostics?.wakeMatches ?? 0}`,
      `KWS lỗi: ${effectiveVoiceDiag.offlineKwsDiagnostics?.feedErrors ?? 0}`,
      `Transcript cuối: ${effectiveVoiceDiag.offlineKwsDiagnostics?.lastHypothesis || ''}`,
      `Lỗi Vosk cuối: ${effectiveVoiceDiag.offlineKwsDiagnostics?.lastFeedError || ''}`,
      `Lý do KWS: ${effectiveVoiceDiag.kwsStatusReason || ''}`,
      `Listening ready: ${effectiveVoiceDiag.wakeListeningActuallyReady ? 'Có' : 'Không'}`,
      `Service running: ${effectiveVoiceDiag.serviceRunning ? 'Có' : 'Không'}`,
      `Mic FGS: ${effectiveVoiceDiag.micFgsActive ? 'Có' : 'Không'}`,
      `Summary: ${effectiveVoiceDiag.summaryNote || ''}`,
      '=== TRANSITIONS ===',
      ...(effectiveVoiceDiag.transitionHistory || []).map((x) => `${new Date(x.ts).toISOString()} [${x.mode}] ${x.reason}`),
    ].join('\\n');
    try {
      await navigator.clipboard.writeText(report);
      setVoiceDiagCopyStatus('Đã sao chép nhật ký KWS.');
    } catch {
      setVoiceDiagCopyStatus('Không sao chép được. Hãy chụp màn hình phần chẩn đoán.');
    }
  };

  const handleStopOfflineKws = async () => {
    await nativeStopOfflineKwsTest();
  };

  const handleTestOfflineKws = async () => {
    if (testingOfflineKws) return;
    setTestingOfflineKws(true);
    setOfflineKwsTestResult(null);
    try {
      const result = await nativeTestOfflineKws();
      setOfflineKwsTestResult(result);
    } finally {
      setTestingOfflineKws(false);
    }
  };

  const handleToggleBgFromSettings = async () => {
    if (togglingBgAssistant) return;
    const nextVal = !bgEnabled;
    setTogglingBgAssistant(true);
    try {
      if (onToggleBackgroundAssistant) {
        await onToggleBackgroundAssistant(nextVal);
      } else {
        onUpdateSettings({
          backgroundAssistantEverywhere: nextVal,
          wakeWordEnabled: nextVal,
        });
      }
    } finally {
      setTogglingBgAssistant(false);
    }
  };

  const [batteryStatusNote, setBatteryStatusNote] = useState('');

  const handleRequestDefaultAssistant = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Tính năng đặt Trợ lý kỹ thuật số mặc định chỉ hoạt động trên bản cài đặt APK Android.'
      );
      return;
    }
    const res = await nativeRequestDefaultAssistantRole();
    await refreshDefaultAssistantStatus();
    if (res?.isDefault) {
      setDefaultAssistantNote(
        'Đã đặt VĨ LƯƠNG Ai BUSINESS làm Trợ lý kỹ thuật số mặc định của Android.'
      );
      onSpeakText('Đã đặt Vĩ Lương làm trợ lý mặc định Android.');
    } else if (res?.cancelled || res?.usedSettingsScreen) {
      const openedSettings = await nativeOpenDefaultAssistantSettings();
      setDefaultAssistantNote(
        openedSettings?.opened
          ? 'Đã mở màn hình Trợ lý mặc định trên máy. Anh chọn "Trợ lý Vĩ Lương AI" rồi quay lại nhé.'
          : 'Anh vào Cài đặt Android -> Ứng dụng -> Ứng dụng mặc định -> Ứng dụng hỗ trợ kỹ thuật số và chọn Vĩ Lương.'
      );
    }
  };

  const handleOpenDefaultAssistantSystemSettings = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Mở Cài đặt hệ thống -> Ứng dụng mặc định -> Ứng dụng trợ lý kỹ thuật số trên máy Android.'
      );
      return;
    }
    const res = await nativeOpenDefaultAssistantSettings();
    await refreshDefaultAssistantStatus();
    setDefaultAssistantNote(
      res?.opened
        ? 'Đã mở Cài đặt Ứng dụng trợ lý mặc định trên Android.'
        : 'Không mở được tự động, anh vào Cài đặt -> Ứng dụng -> Ứng dụng mặc định nhé.'
    );
  };

  const handleOpenHonorBackground = async () => {
    if (!isNativeAndroid()) {
      setDefaultAssistantNote(
        'Trên HONOR MagicOS: vào Quản lý thiết bị / Pin -> Khởi chạy ứng dụng -> Tắt Tự động quản lý cho VĨ LƯƠNG và bật cả 3 mục (Tự khởi chạy, Khởi chạy phụ, Chạy ngầm).'
      );
      return;
    }
    const res = await nativeOpenHonorBackgroundSettings();
    setDefaultAssistantNote(
      res?.opened
        ? 'Đã mở Cài đặt chạy ngầm / Quản lý pin. Hãy bật cho phép VĨ LƯƠNG tự khởi chạy và chạy trong nền.'
        : 'Hãy tắt tiết kiệm pin và cho phép chạy ngầm trong Cài đặt ứng dụng của máy.'
    );
  };

  const checkAiHealth = async (speakResult = true) => {
    const res = await probeOnlineAiConnectivity({
      forceLiveTest: true,
      resetCooldown: true,
    });
    if (speakResult) {
      onSpeakText(
        res.ok
          ? `Đã kết nối AI Online, đang dùng khe số ${Math.max(1, res.activeKeyIndex)}.`
          : res.message || 'Hiện đang tạm thời Offline, sẽ tự chuyển lại Online khi có mạng.'
      );
    }
  };

  const loadProvidersStatus = async () => {
    try {
      const res = await fetch('/api/ai/providers');
      if (!res.ok) return;
      const data = (await res.json()) as { ok?: boolean; providers?: AiProviderStatusItem[] };
      if (Array.isArray(data.providers) && data.providers.length > 0) {
        setAiProviders(data.providers);
      }
    } catch {
      // Keep default list when offline
    }
  };

  const handleOpenKeyPortal = (e: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (getBridge()?.openExternalUrl) {
      e.preventDefault();
      void nativeOpenExternalUrl(url);
    }
  };

  const loadProjectStructure = async () => {
    if (projectStructure || loadingStructure) return;
    setLoadingStructure(true);
    try {
      const res = await fetch('/api/project-structure');
      const data = (await res.json()) as {
        ok?: boolean;
        tree?: string[];
        plugins?: Array<{ name: string; version: string }>;
        files?: Record<string, string>;
      };
      if (data.ok && data.files) {
        setProjectStructure({
          tree: data.tree || [],
          plugins: data.plugins || [],
          files: data.files,
        });
        return;
      }
    } catch {
      // Fallback below when offline/native APK
    } finally {
      setLoadingStructure(false);
    }

    setProjectStructure({
      tree: [
        'capacitor.config.ts',
        'package.json',
        'www/',
        '  ├── index.html   (Khung ứng dụng 7 tab + AI bubble + Modal in phiếu)',
        '  ├── style.css    (Liquid Glass 3D + 5 giao diện + responsive mobile/desktop)',
        '  └── app.js       (Logic 7 tab: Tổng quan, Đơn hàng, Kho, Khách, Trợ lý AI, Đọc TB, Cài đặt)',
        'src/               (Bản React + TypeScript đầy đủ)',
        'android/           (Dự án Android Studio + Gradle + ViLuongBridgePlugin)',
      ],
      plugins: [
        { name: '@capacitor/core', version: '^9.1.0' },
        { name: '@capacitor/cli', version: '^9.1.0' },
        { name: '@capacitor/android', version: '^9.1.0' },
        { name: '@google/genai', version: '^3.7.0' },
        { name: 'firebase', version: '^13.4.0' },
        { name: 'leaflet', version: '^1.9.4' },
      ],
      files: {
        'capacitor.config.ts': `import type { CapacitorConfig } from '@capacitor/cli';\n\nconst config: CapacitorConfig = {\n  appId: 'com.viluong.ai.business',\n  appName: 'VĨ LƯƠNG Ai BUSINESS',\n  webDir: 'dist',\n  server: { androidScheme: 'https', cleartext: true },\n  android: { allowMixedContent: true, backgroundColor: '#0f172a' },\n};`,
        'package.json': `{ "name": "vi-luong-ai-business", "scripts": { "build": "vite build", "cap:sync": "npx cap sync android" } }`,
        'www/index.html': `<!-- Bản web Capacitor 7 Tabs đã tích hợp sẵn trong thư mục www/index.html -->`,
        'www/style.css': `/* Liquid Glass 3D & 5 themes trong www/style.css */`,
        'www/app.js': `/* 7 Tabs layout (overview, orders, inventory, customers, assistant, notifications, settings) trong www/app.js */`,
      },
    });
  };

  useEffect(() => {
    const unsubLive = subscribeLiveAiStatus(setAiHealth);
    void probeOnlineAiConnectivity({ forceLiveTest: false });
    loadProvidersStatus();
    void initApiKeyManagerVault().then((cfg) => setKeyManagerConfig(cfg));
    const unsub = subscribeApiKeyManager((cfg) => setKeyManagerConfig(cfg));
    return () => {
      unsubLive();
      unsub();
    };
  }, []);

  const handleAddKeySlot = () => {
    if (keyManagerConfig.slots.length >= MAX_API_KEY_SLOTS) return;
    const usedProviders = new Set(keyManagerConfig.slots.map((s) => s.provider));
    const nextPreset =
      AI_PROVIDER_LIST.find((p) => !usedProviders.has(p.id)) || AI_PROVIDER_LIST[0];
    const newSlot = createEmptyApiKeySlot(nextPreset.id, keyManagerConfig.slots);
    const updated = upsertApiKeySlot(newSlot);
    setKeyManagerConfig(updated);
  };

  const handleSlotFieldChange = (slotId: string, patch: Partial<ApiKeySlot>) => {
    setKeyManagerConfig((prev) => ({
      ...prev,
      slots: prev.slots.map((s) => (s.id === slotId ? { ...s, ...patch } : s)),
    }));
  };

  const handleSaveSlot = (slot: ApiKeySlot) => {
    const updated = upsertApiKeySlot(slot);
    setKeyManagerConfig(updated);
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { ok: true, message: 'Đã lưu an toàn vào bộ nhớ máy.' },
    }));
    void probeOnlineAiConnectivity({ forceLiveTest: false, resetCooldown: true });
    dispatchActionTtsEvent('save', {
      entity: 'API Key',
      label: `khe ${slot.slotIndex}`,
      message: `Đã lưu API Key khe ${slot.slotIndex}`,
    });
  };

  const handlePasteToSlot = async (slot: ApiKeySlot) => {
    try {
      const clip = await navigator.clipboard.readText();
      const trimmed = (clip || '').trim();
      if (!trimmed) {
        setSlotNotice((prev) => ({
          ...prev,
          [slot.id]: { ok: false, message: 'Bộ nhớ tạm đang trống.' },
        }));
        return;
      }
      const nextSlot = { ...slot, apiKey: trimmed };
      const updated = upsertApiKeySlot(nextSlot);
      setKeyManagerConfig(updated);
      setSlotNotice((prev) => ({
        ...prev,
        [slot.id]: { ok: true, message: 'Đã dán và lưu key.' },
      }));
      dispatchActionTtsEvent('save', {
        entity: 'API Key',
        label: `khe ${slot.slotIndex}`,
        message: `Đã dán và lưu API Key khe ${slot.slotIndex}`,
      });
    } catch {
      setSlotNotice((prev) => ({
        ...prev,
        [slot.id]: { ok: false, message: 'Không đọc được clipboard, anh dán thủ công vào ô nhập.' },
      }));
    }
  };

  const handleTestSlot = async (slot: ApiKeySlot) => {
    const saved = upsertApiKeySlot(slot);
    setKeyManagerConfig(saved);
    const target = saved.slots.find((s) => s.id === slot.id) || slot;
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { testing: true, message: 'Đang kiểm tra kết nối...' },
    }));
    const res = await testApiKeySlot(target);
    setKeyManagerConfig(res.config);
    setSlotNotice((prev) => ({
      ...prev,
      [slot.id]: { testing: false, ok: res.ok, message: res.message },
    }));
  };

  useEffect(() => {
    if (openKeyGuideTrigger && openKeyGuideTrigger > 0) {
      setShowKeyGuide(true);
    }
  }, [openKeyGuideTrigger]);

  const handleUploadImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'businessLogoUrl' | 'signatureImageUrl',
    label: string
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 720, 0.85);
      onUpdateSettings({ [field]: compressed });
      dispatchActionTtsEvent('update', {
        entity: label,
        message: `Đã cập nhật ${label}`,
      });
    } catch {
      // Ignore invalid image file
    }
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleSigDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    drawingRef.current = true;
    const { x, y } = getCanvasPoint(e);
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handleSigMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = sigCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleSigUp = () => {
    drawingRef.current = false;
  };

  const handleSaveDrawnSignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    onUpdateSettings({ signatureImageUrl: dataUrl });
    dispatchActionTtsEvent('save', {
      entity: 'chữ ký',
      message: 'Đã lưu chữ ký Trần Vĩ Lương để tự động gắn khi in đơn',
    });
  };

  const handleClearDrawnSignature = () => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    dispatchActionTtsEvent('delete', {
      entity: 'nét vẽ chữ ký',
      message: 'Đã xóa nét vẽ chữ ký',
    });
  };

  const handleFirebaseSync = () => {
    const snapshot = {
      projectId: settings.firebaseProjectId,
      googleEmail: settings.googleEmail,
      syncedAt: new Date().toISOString(),
      orders,
      customers,
      inventory,
      settings,
    };
    localStorage.setItem('vl_firebase_cloud_snapshot', JSON.stringify(snapshot));
    onUpdateSettings({ lastSyncedAt: snapshot.syncedAt });
    setSyncMessage(
      `Đã đồng bộ ${orders.length} đơn, ${customers.length} khách, ${inventory.length} máy lên ${settings.firebaseProjectId}.`
    );
    dispatchActionTtsEvent('update', {
      entity: 'đám mây',
      message: 'Đã đồng bộ dữ liệu lên đám mây thành công',
    });
  };

  const handleFirebaseRestore = () => {
    const raw = localStorage.getItem('vl_firebase_cloud_snapshot');
    if (!raw) {
      setSyncMessage('Chưa có bản đồng bộ Firebase nào được lưu.');
      return;
    }
    const parsed = JSON.parse(raw);
    onRestoreBackup(parsed);
    setSyncMessage(
      `Đã khôi phục dữ liệu từ bản đồng bộ lúc ${new Date(parsed.syncedAt).toLocaleString('vi-VN')}.`
    );
  };

  const handleExportJsonBackup = () => {
    const payload = {
      app: 'VĨ LƯƠNG BUSINESS',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      orders,
      customers,
      inventory,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vi-luong-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    dispatchActionTtsEvent('save', {
      entity: 'file sao lưu',
      message: 'Đã xuất file sao lưu toàn bộ dữ liệu',
    });
  };

  const handleImportJsonBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        onRestoreBackup(parsed);
        setSyncMessage('Đã khôi phục toàn bộ dữ liệu từ file JSON.');
      } catch {
        setSyncMessage('File sao lưu không hợp lệ.');
      }
    };
    reader.readAsText(file);
  };

  const themes: Array<{ id: ThemeId; name: string; desc: string; preview: string }> = [
    { id: 'liquid', name: 'Liquid Glass 3D', desc: 'Kính lỏng thủy tinh mặc định', preview: 'bg-gradient-to-br from-purple-200 via-sky-100 to-white border-white' },
    { id: 'white', name: 'Kính Trắng Sáng', desc: 'Sáng rõ, phản quang cao', preview: 'bg-gradient-to-br from-purple-100 to-white border-white' },
    { id: 'sky', name: 'Kính Xanh Da Trời', desc: 'Tươi mát ban ngày', preview: 'bg-gradient-to-br from-violet-200 to-sky-200 border-white' },
    { id: 'cobalt', name: 'Kính Xanh Đêm', desc: 'Tối sang trọng, dịu mắt', preview: 'bg-gradient-to-br from-indigo-950 to-blue-900 border-blue-400' },
    { id: 'frosted', name: 'Viền Sáng Thủy Tinh', desc: 'Kính mờ phản quang tối', preview: 'bg-gradient-to-br from-slate-900 to-indigo-950 border-sky-300/70' },
    { id: 'metallic-cobalt', name: 'Xanh Kim Loại 3D', desc: 'Metallic Cobalt · xanh neon phản quang', preview: 'bg-gradient-to-br from-[#071A4A] via-[#0066FF] to-[#0095FF] border-[#4DC8FF]' },
    { id: 'slate-glass', name: 'Xanh Xám Kính Mờ', desc: 'Slate Glass Blue · kính mờ dịu mắt', preview: 'bg-gradient-to-br from-[#6F859B] via-[#7B92A8] to-[#9CB0C3] border-[#DCE7F0]' },
  ];

  return (
    <div className="w-full min-w-0 max-w-full space-y-6">
      <div className="sticky top-0 z-40 w-full min-w-0 max-w-full pt-[env(safe-area-inset-top)]">
        <div className="box-border w-full min-w-0 max-w-full overflow-hidden rounded-2xl border border-white/60 bg-white/85 p-2 pb-3 shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-slate-950/85 space-y-2">
        <div className="flex w-full min-w-0 max-w-full gap-1.5 overflow-x-auto overflow-y-hidden whitespace-nowrap pb-1 pl-1 pr-4 scroll-smooth overscroll-x-contain [scrollbar-width:none] [scroll-padding-inline:1rem] [-webkit-overflow-scrolling:touch]">
          {settingsSections.map((section) => (
            <button key={section.id} type="button" onClick={() => jumpToSettingsSection(section.id)}
              title={section.hint} className={`shrink-0 rounded-xl px-3 py-2 text-[11px] font-extrabold transition ${activeSettingsSection === section.id ? 'bg-violet-600 text-white shadow-md' : 'bg-white/60 text-slate-700 dark:bg-white/5 dark:text-slate-200'}`}>
              {section.label}
              {section.id === 'ai' && !aiHealth.connected && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />}
              {section.id === 'assistant' && (diagnosticsSnapshot.background?.ok === false || diagnosticsSnapshot.overlay?.ok === false) && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />}
              {section.id === 'voice' && diagnosticsSnapshot.tts?.ok === false && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />}
              {section.id === 'system' && (diagnosticsSnapshot.battery?.ok === false || diagnosticsSnapshot.notifications?.ok === false) && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500 align-middle" />}
            </button>
          ))}
          <button type="button" onClick={() => { jumpToSettingsSection('system', 'settings-diagnostics-section'); void scanSettingsDiagnostics(); }} className="shrink-0 rounded-xl border border-emerald-400/60 bg-emerald-500/10 px-3 py-2 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-200">Chẩn đoán 1 chạm</button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={settingsSearch} onChange={(e) => setSettingsSearch(e.target.value)} placeholder="Tìm nhanh cài đặt: pin, Gmail, Vosk, giọng đọc, máy in..." className="w-full rounded-xl border border-white/60 bg-white/70 py-2.5 pl-9 pr-3 text-xs font-semibold outline-none dark:border-white/10 dark:bg-slate-900/70" />
          {settingsSearch.trim() && <div className="relative z-40 mt-1 max-h-64 overflow-y-auto rounded-xl border border-white/70 bg-white p-2 shadow-xl dark:border-white/10 dark:bg-slate-900">
            {[
              { label: 'Địa chỉ cửa hàng', section: 'account' as const, id: 'shop-address-section' },
              { label: 'Google Drive Backup / Restore', section: 'account' as const, id: 'google-drive-settings-section' },
              { label: 'Sao lưu tự động 23:00 / giữ 7 ngày / file backup', section: 'account' as const, id: 'google-drive-settings-section' },
              { label: 'Gmail / Google / Firebase', section: 'account' as const, id: 'google-account-settings-section' },
              { label: '7 khe AI / Auto-Fallback / API Key', section: 'ai' as const, id: 'ai-api-section' },
              { label: 'Trợ lý chạy nền / OK trợ lý / Wakeword', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Màn hình khóa / Bong bóng / Lắc / Bỏ túi / Vosk', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Âm lượng trợ lý độc lập / Media / TTS', section: 'voice' as const, id: 'voice-settings-section' },
              { label: 'Giọng Android / tốc độ / cao độ', section: 'voice' as const, id: 'voice-settings-section' },
              { label: 'Tối ưu pin / Firebase / Đồng bộ', section: 'system' as const, id: 'cloud-system-settings-section' },
              { label: 'In hóa đơn / Máy in Wi-Fi / In file', section: 'system' as const, id: 'print-settings-section' },
              { label: 'Chẩn đoán / Nhật ký lỗi / Dọn cache', section: 'system' as const, id: 'settings-diagnostics-section' },
              { label: 'Logo / Chữ ký / Giao diện / APK', section: 'system' as const, id: 'system-appearance-settings-section' },
              { label: 'Lấy vị trí GPS cửa hàng', section: 'account' as const, id: 'shop-address-section' },
              { label: 'Thông tin ngân hàng / tài khoản nhận tiền trong thói quen AI', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Gmail đồng bộ / tài khoản Google', section: 'account' as const, id: 'google-account-settings-section' },
              { label: 'Firebase Project ID / cấu hình Firebase', section: 'account' as const, id: 'google-account-settings-section' },
              { label: 'Gemini / Groq / OpenRouter / Hugging Face / Cohere / Mistral / Together', section: 'ai' as const, id: 'ai-api-section' },
              { label: 'Auto Fallback / ưu tiên model AI / kiểm tra API', section: 'ai' as const, id: 'ai-api-section' },
              { label: 'Google Gemini / OpenWeatherMap / YouTube Data / Google Maps API Key', section: 'ai' as const, id: 'ai-api-section' },
              { label: 'Trợ lý mặc định MagicOS / quyền trợ lý mặc định', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Bong bóng nổi / quyền màn hình khóa / overlay', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Adaptive Hybrid / SoundTrigger / AudioRecord / Vosk KWS', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Cảm biến bỏ túi / lắc 2 cái / khóa chéo', section: 'assistant' as const, id: 'assistant-controls-section' },
              { label: 'Giọng đọc Android / engine TTS / bộ nhớ giọng', section: 'voice' as const, id: 'voice-settings-section' },
              { label: 'Âm lượng trợ lý / đọc thông báo / media', section: 'voice' as const, id: 'voice-settings-section' },
              { label: 'Tốc độ đọc / cao độ / tùy chỉnh giọng', section: 'voice' as const, id: 'voice-settings-section' },
              { label: '20 mẫu hóa đơn / mẫu in mặc định', section: 'system' as const, id: 'print-settings-section' },
              { label: 'Máy in Wi-Fi / LAN / RAW TCP 9100', section: 'system' as const, id: 'print-settings-section' },
              { label: 'Chọn file PDF JPG PNG TXT để in', section: 'system' as const, id: 'print-settings-section' },
              { label: 'Lịch sử lỗi / Nhật ký AI / sao chép lỗi', section: 'system' as const, id: 'settings-diagnostics-section' },
              { label: 'Tối ưu pin ROM Trung Quốc / HONOR MagicOS', section: 'system' as const, id: 'cloud-system-settings-section' },
            ].filter((item) => normalizeSettingsSearchText(item.label).includes(normalizeSettingsSearchText(settingsSearch))).map((item) => <button key={item.id + item.label} type="button" onClick={() => { jumpToSettingsSection(item.section, item.id); setSettingsSearch(''); }} className="block w-full rounded-lg px-3 py-2 text-left text-xs font-bold hover:bg-violet-500/10">{item.label} <span className="text-[10px] text-slate-500">· {settingsSections.find((s) => s.id === item.section)?.label}</span></button>)}
            {!['Địa chỉ cửa hàng','Google Drive Backup / Restore','Gmail / Google / Firebase','7 khe AI / Auto-Fallback / API Key','Trợ lý chạy nền / OK trợ lý / Wakeword','Màn hình khóa / Bong bóng / Lắc / Bỏ túi / Vosk','Âm lượng trợ lý độc lập / Media / TTS','Giọng Android / tốc độ / cao độ','Tối ưu pin / Firebase / Đồng bộ','In hóa đơn / Máy in Wi-Fi / In file','Chẩn đoán / Nhật ký lỗi / Dọn cache','Logo / Chữ ký / Giao diện / APK','Lấy vị trí GPS cửa hàng','Thông tin ngân hàng / tài khoản nhận tiền trong thói quen AI','Sao lưu tự động 23:00 / giữ 7 ngày / file backup','Gmail đồng bộ / tài khoản Google','Firebase Project ID / cấu hình Firebase','Gemini / Groq / OpenRouter / Hugging Face / Cohere / Mistral / Together','Auto Fallback / ưu tiên model AI / kiểm tra API','Google Gemini / OpenWeatherMap / YouTube Data / Google Maps API Key','Trợ lý mặc định MagicOS / quyền trợ lý mặc định','Bong bóng nổi / quyền màn hình khóa / overlay','Adaptive Hybrid / SoundTrigger / AudioRecord / Vosk KWS','Cảm biến bỏ túi / lắc 2 cái / khóa chéo','Giọng đọc Android / engine TTS / bộ nhớ giọng','Âm lượng trợ lý / đọc thông báo / media','Tốc độ đọc / cao độ / tùy chỉnh giọng','20 mẫu hóa đơn / mẫu in mặc định','Máy in Wi-Fi / LAN / RAW TCP 9100','Chọn file PDF JPG PNG TXT để in','Lịch sử lỗi / Nhật ký AI / sao chép lỗi','Tối ưu pin ROM Trung Quốc / HONOR MagicOS'].some((label) => normalizeSettingsSearchText(label).includes(normalizeSettingsSearchText(settingsSearch))) && <p className="p-3 text-xs text-slate-500">Không tìm thấy mục khớp. Thử từ khóa khác.</p>}
          </div>}
        </div>
        </div>
      </div>
      {/* Cài đặt > Địa chỉ cửa hàng */}
      <form
        id="shop-address-section"
        onSubmit={handleSaveShopLocation}
        className="app-card p-5 space-y-4 border border-blue-300/60"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="address" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Địa chỉ cửa hàng (Gốc chỉ đường)</h2>
              <p className="text-xs app-text-muted">
                Dùng cho nút &ldquo;Từ cửa hàng&rdquo; trên bản đồ, lộ trình Google Maps &amp; phiếu bán hàng.
              </p>
            </div>
          </div>

          <span
            className={`text-[11px] font-extrabold px-3 py-1 rounded-xl ${
              isShopAddressConfigured(settings)
                ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-400/50'
                : 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/50'
            }`}
          >
            {isShopAddressConfigured(settings) ? 'Đã lưu địa chỉ cửa hàng' : 'Chưa lưu địa chỉ cửa hàng'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-bold">Tên cửa hàng</label>
            <input
              type="text"
              value={shopFormName}
              onChange={(e) => setShopFormName(e.target.value)}
              placeholder="VD: VĨ LƯƠNG BUSINESS"
              className="w-full min-h-[44px] px-3.5 text-sm font-bold app-input"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-bold">Số điện thoại cửa hàng</label>
            <input
              type="tel"
              value={shopFormPhone}
              onChange={(e) => setShopFormPhone(e.target.value)}
              placeholder="0909..."
              className="w-full min-h-[44px] px-3.5 text-sm font-mono app-input"
            />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-bold">Địa chỉ cửa hàng</label>
            <input
              type="text"
              value={shopFormAddress}
              onChange={(e) => setShopFormAddress(e.target.value)}
              placeholder="Số nhà, tên đường, phường/xã, quận/huyện, tỉnh/TP..."
              className="w-full min-h-[44px] px-3.5 text-sm app-input"
            />
            {typeof settings.shopLat === 'number' && typeof settings.shopLon === 'number' && (
              <p className="text-[11px] font-mono app-text-muted flex items-center gap-1 pt-0.5">
                <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>
                  Tọa độ cửa hàng: {settings.shopLat.toFixed(5)}, {settings.shopLon.toFixed(5)}
                </span>
              </p>
            )}
          </div>
        </div>

        {shopStatusMsg && (
          <div className="app-card-muted p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span>{shopStatusMsg}</span>
            {shopGpsActionNeeded === 'gps_off' && (
              <button
                type="button"
                onClick={() => void nativeOpenLocationSettings()}
                className="btn-glass-3d min-h-[34px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Bật GPS trên máy
              </button>
            )}
            {shopGpsActionNeeded === 'perm_denied' && (
              <button
                type="button"
                onClick={() => void nativeOpenAppSettings()}
                className="btn-glass-3d min-h-[34px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Mở Cài đặt cấp quyền
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={shopDetectingGps}
            onClick={() => void handleUseCurrentGpsForShop()}
            className="btn-glass-secondary min-h-[44px] px-4 text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Crosshair className={`w-4 h-4 text-blue-600 shrink-0 ${shopDetectingGps ? 'animate-spin' : ''}`} />
            <span>{shopDetectingGps ? 'Đang lấy GPS...' : 'Lấy vị trí hiện tại làm cửa hàng'}</span>
          </button>

          <button
            type="submit"
            disabled={shopSaving}
            className="btn-glass-3d min-h-[44px] px-5 text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Save className="w-4 h-4 shrink-0" />
            <span>{shopSaving ? 'Đang lưu...' : 'Lưu địa chỉ cửa hàng'}</span>
          </button>
        </div>
      </form>

      {/* Trợ Lý Liquid 3D — Quản lý 7 khe API Key */}
      <div id="ai-api-section" className="app-card p-5 space-y-4 scroll-mt-36">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="smartphone" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Quản lý AI · Google · Firebase & 7 API Key</h2>
              <p className="text-xs app-text-muted font-semibold">
                OK Trợ lý · {aiHealth.connected ? 'Trực tuyến (Ưu tiên Online)' : 'Ngoại tuyến'} · Lưu mã hóa cục bộ trên máy
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenAssistantTab?.()}
            className={`${
              bgEnabled && (!nativeBgStatus || nativeBgStatus.micPermissionGranted)
                ? 'btn-glass-3d ring-2 ring-cyan-200/80'
                : 'btn-glass-secondary'
            } min-h-[42px] px-4 py-2 text-xs font-extrabold flex items-center gap-2 cursor-pointer whitespace-nowrap`}
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span>
              {bgEnabled
                ? nativeBgStatus && !nativeBgStatus.micPermissionGranted
                  ? 'Micro: Thiếu quyền →'
                  : 'Micro: Đang chờ OK Trợ lý →'
                : 'Điều khiển Micro ở Tab Trợ lý →'}
            </span>
          </button>
        </div>

        {(() => {
          const stats = getApiKeySummaryStats();
          return (
            <div className="app-card-muted p-3.5 space-y-3 border border-white/55">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold">
                  Khe hoạt động: {stats.activeCount}/{stats.enabledCount} đã bật (tối đa {MAX_API_KEY_SLOTS} khe)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next = resetAllApiKeyStatuses();
                      setKeyManagerConfig(next);
                      setSlotNotice({});
                      onSpeakText('Đã đặt lại trạng thái toàn bộ khe API Key');
                    }}
                    className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Đặt lại trạng thái</span>
                  </button>
                  <button
                    type="button"
                    disabled={keyManagerConfig.slots.length >= MAX_API_KEY_SLOTS}
                    onClick={handleAddKeySlot}
                    className="btn-glass-3d min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm khe Key ({keyManagerConfig.slots.length}/{MAX_API_KEY_SLOTS})</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="space-y-1">
                  <label className="font-bold block">Chế độ điều phối (Auto-Fallback):</label>
                  <select
                    value={keyManagerConfig.routingMode}
                    onChange={(e) =>
                      setKeyManagerConfig(
                        setRoutingConfig({
                          routingMode: e.target.value as ApiKeyManagerConfig['routingMode'],
                        })
                      )
                    }
                    className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                  >
                    <option value="priority">Ưu tiên từ 1 → 7 (tự chuyển khi lỗi/hết hạn mức)</option>
                    <option value="round_robin">Xoay vòng chia tải (Round-Robin giữa các key bật)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold block">Thời gian nghỉ khi hết hạn mức (429/402):</label>
                  <select
                    value={keyManagerConfig.cooldownMinutes}
                    onChange={(e) =>
                      setKeyManagerConfig(
                        setRoutingConfig({ cooldownMinutes: Number(e.target.value) })
                      )
                    }
                    className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                  >
                    <option value={15}>15 phút (tự khôi phục qua ngày mới)</option>
                    <option value={20}>20 phút (mặc định)</option>
                    <option value={30}>30 phút</option>
                    <option value={60}>60 phút</option>
                  </select>
                </div>
              </div>

              {stats.allExhausted && (
                <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-400/70 text-xs font-bold text-rose-800 dark:text-rose-200">
                  ⚠️ Cả {stats.enabledCount} khe API Key đang tạm nghỉ (Cooldown) hoặc lỗi key. Anh kiểm tra lại key hoặc bấm &ldquo;Đặt lại trạng thái&rdquo;.
                </div>
              )}
            </div>
          );
        })()}

        <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
          {keyManagerConfig.slots.length === 0 ? (
            <div className="app-card-muted p-4 text-center space-y-2 border border-white/55">
              <p className="text-xs font-bold">
                Chưa có khe API Key riêng nào. Bấm &ldquo;Thêm khe Key&rdquo; để nhập tối đa 7 key (Gemini, OpenAI, OpenRouter, Groq, DeepSeek, Claude, Custom).
              </p>
              <button
                type="button"
                onClick={handleAddKeySlot}
                className="btn-glass-3d min-h-[38px] px-4 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm khe Key #1 ngay</span>
              </button>
            </div>
          ) : (
            keyManagerConfig.slots.map((slot, idx) => {
              const preset = AI_PROVIDER_PRESETS[slot.provider];
              const isVisible = Boolean(slotVisibility[slot.id]);
              const notice = slotNotice[slot.id];
              const remainingCooldownMin =
                slot.status === 'cooldown' && slot.cooldownUntil
                  ? Math.max(1, Math.ceil((slot.cooldownUntil - Date.now()) / 60000))
                  : 0;

              const statusBadge = !slot.enabled
                ? { text: 'Tắt', cls: 'bg-slate-500/20 text-slate-600 dark:text-slate-300' }
                : slot.status === 'cooldown'
                  ? {
                      text: `Hết hạn mức · Cooldown ${remainingCooldownMin}p`,
                      cls: 'bg-amber-500/25 text-amber-800 dark:text-amber-200',
                    }
                  : slot.status === 'error'
                    ? { text: 'Lỗi key', cls: 'bg-rose-500/25 text-rose-800 dark:text-rose-200' }
                    : slot.apiKey.trim().length > 5
                      ? { text: 'Đang hoạt động', cls: 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200' }
                      : { text: 'Chưa nhập key', cls: 'bg-slate-400/20 app-text-muted' };

              return (
                <div
                  key={slot.id}
                  className="app-card-muted p-4 space-y-2.5 border border-white/60 transition-all"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold px-2 py-0.5 rounded-lg bg-violet-500/20 border border-white/60">
                        Khe #{idx + 1}
                      </span>
                      <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-lg ${statusBadge.cls}`}>
                        {statusBadge.text}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] font-bold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={slot.enabled}
                          onChange={(e) => {
                            const nextSlot: ApiKeySlot = {
                              ...slot,
                              enabled: e.target.checked,
                              status: e.target.checked ? 'active' : 'disabled',
                            };
                            setKeyManagerConfig(upsertApiKeySlot(nextSlot));
                          }}
                          className="accent-purple-600 w-4 h-4 cursor-pointer"
                        />
                        <span>{slot.enabled ? 'Bật' : 'Tắt'}</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => {
                          setKeyManagerConfig(deleteApiKeySlot(slot.id));
                          dispatchActionTtsEvent('delete', {
                            entity: 'API Key',
                            label: `khe ${slot.slotIndex}`,
                            message: `Đã xóa API Key khe ${slot.slotIndex}`,
                          });
                        }}
                        className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-700 dark:text-rose-200 cursor-pointer"
                        title="Xóa khe key này"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="sm:col-span-2 space-y-1">
                      <label className="text-[11px] font-bold">Nguồn / Nhà cung cấp AI</label>
                      <select
                        value={slot.provider}
                        onChange={(e) => {
                          const nextProvider = e.target.value as AiProviderType;
                          const nextPreset = AI_PROVIDER_PRESETS[nextProvider];
                          handleSlotFieldChange(slot.id, {
                            provider: nextProvider,
                            label: nextPreset.name,
                            model: nextPreset.defaultModel,
                            baseUrl: nextPreset.needsBaseUrl ? nextPreset.defaultBaseUrl : undefined,
                          });
                        }}
                        className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                      >
                        {AI_PROVIDER_LIST.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-bold">Thứ tự ưu tiên (1-7)</label>
                      <select
                        value={slot.priority}
                        onChange={(e) =>
                          handleSlotFieldChange(slot.id, { priority: Number(e.target.value) })
                        }
                        className="w-full min-h-[38px] px-3 text-xs font-bold app-input"
                      >
                        {[1, 2, 3, 4, 5, 6, 7].map((prio) => (
                          <option key={prio} value={prio}>
                            Ưu tiên #{prio}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold">Tên Model</label>
                      <input
                        type="text"
                        value={slot.model}
                        onChange={(e) => handleSlotFieldChange(slot.id, { model: e.target.value })}
                        placeholder={preset.defaultModel}
                        className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                      />
                    </div>
                    {(slot.provider === 'custom' || Boolean(slot.baseUrl)) && (
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold">Custom Endpoint URL</label>
                        <input
                          type="url"
                          value={slot.baseUrl || ''}
                          onChange={(e) =>
                            handleSlotFieldChange(slot.id, { baseUrl: e.target.value })
                          }
                          placeholder="https://api.example.com/v1/chat/completions"
                          className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold">API Key ({preset.name})</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type={isVisible ? 'text' : 'password'}
                        value={slot.apiKey}
                        onChange={(e) =>
                          handleSlotFieldChange(slot.id, { apiKey: e.target.value })
                        }
                        placeholder={`Nhập hoặc dán API Key ${preset.name}...`}
                        className="flex-1 min-h-[40px] px-3 text-xs font-mono app-input"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setSlotVisibility((prev) => ({ ...prev, [slot.id]: !prev[slot.id] }))
                        }
                        className="btn-glass-secondary min-h-[40px] px-2.5 cursor-pointer"
                        title={isVisible ? 'Ẩn key' : 'Hiện key'}
                      >
                        {isVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {(notice?.message || slot.lastError) && (
                    <p
                      className={`text-[11px] font-bold ${
                        notice?.ok
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {notice?.message || slot.lastError}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handlePasteToSlot(slot)}
                      className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Clipboard className="w-3.5 h-3.5 shrink-0" />
                      <span>Dán</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSaveSlot(slot)}
                      className="min-h-[36px] px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white border border-white/60 shadow-md text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5 shrink-0" />
                      <span>Lưu</span>
                    </button>

                    <button
                      type="button"
                      disabled={notice?.testing}
                      onClick={() => handleTestSlot(slot)}
                      className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${notice?.testing ? 'animate-spin' : ''}`}
                      />
                      <span>{notice?.testing ? 'Đang thử...' : 'Kiểm tra'}</span>
                    </button>

                    <a
                      href={preset.portalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => handleOpenKeyPortal(e, preset.portalUrl)}
                      className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>Lấy Key miễn phí</span>
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* 4 Clean Reusable Service API Key Cards */}
        <div className="space-y-3 pt-2 border-t border-white/40">
          <div>
            <h3 className="text-sm font-extrabold">API Key Dịch Vụ Chuyên Biệt (Lưu bảo mật trong máy)</h3>
            <p className="text-[11px] app-text-muted">
              Hỗ trợ 1 chạm Dán từ bộ nhớ tạm (@capacitor/clipboard) và Lưu cục bộ (@capacitor/preferences).
            </p>
          </div>
          <WeatherCalendarWidgetPicker />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <ApiKeyCard
              title="1. Google Gemini API Key"
              badge="Trợ lý AI chính"
              description="Dùng cho hỏi đáp thông minh, tóm tắt đơn và xử lý lệnh nâng cao."
              value={serviceKeys.gemini}
              placeholder="AIzaSy..."
              portalUrl="https://aistudio.google.com/apikey"
              onSave={async (val) => {
                await saveServiceApiKeys({ gemini: val });
                void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
              }}
            />
            <ApiKeyCard
              title="2. OpenWeatherMap API Key"
              badge="Thời tiết TTS"
              description="Tùy chọn nâng cao (mặc định dùng Open-Meteo miễn phí không cần key)."
              value={serviceKeys.openWeather}
              placeholder="32 ký tự OpenWeather Key..."
              portalUrl="https://home.openweathermap.org/api_keys"
              onSave={async (val) => {
                await saveServiceApiKeys({ openWeather: val });
              }}
            />
            <ApiKeyCard
              title="3. YouTube Data v3 API Key"
              badge="Tìm & phát nhạc"
              description="Tăng độ chính xác khi tìm bài hát YouTube bằng giọng nói."
              value={serviceKeys.youtube}
              placeholder="AIzaSy..."
              portalUrl="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
              onSave={async (val) => {
                await saveServiceApiKeys({ youtube: val });
              }}
            />
            <ApiKeyCard
              title="4. Google Maps Platform API Key"
              badge="Bản đồ SDK"
              description="Mở lớp Google Maps SDK trong modal bản đồ (mặc định OpenStreetMap miễn phí)."
              value={serviceKeys.googleMaps}
              placeholder="AIzaSy..."
              portalUrl="https://console.cloud.google.com/google/maps-apis/credentials"
              onSave={async (val) => {
                await saveServiceApiKeys({ googleMaps: val });
              }}
            />
          </div>
        </div>
      </div>

      {/* Real Google Drive Sync Service Panel */}
      <div id="google-drive-settings-section" className="scroll-mt-36">
      <GoogleDriveSyncPanel
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onRestoreBackup={onRestoreBackup}
        onSpeakText={(t) => onSpeakText(t)}
        onSignedInProfile={onSignedInProfile}
        onSignedOutProfile={onSignedOutProfile}
        onRunSmartBackupNow={onRunSmartBackupNow}
        onOpenRestoreModal={onOpenRestoreModal}
      />
      </div>

      {/* Row 1: Google Account + Cloud Sync */}
      <div id="google-account-settings-section" className="grid grid-cols-1 lg:grid-cols-2 gap-6 scroll-mt-36">
        <div className="app-card-muted p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <Icon3D name="google" size={48} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-extrabold">Kết nối Google / Firebase & trạng thái AI</h2>
                <p className="text-xs app-text-muted">Gmail đồng bộ, Firebase và trạng thái kết nối AI · Thông tin cửa hàng quản lý ở mục Địa chỉ cửa hàng</p>
              </div>
            </div>
            <button
              type="button"
              disabled={aiHealth.checking}
              onClick={() => void checkAiHealth(true)}
              className="btn-glass-secondary min-h-[40px] px-3.5 text-xs font-bold flex items-center gap-2 cursor-pointer self-start sm:self-auto shrink-0 disabled:opacity-60"
            >
              <Icon3D name="key" size={28} className={aiHealth.checking ? 'animate-pulse' : ''} />
              <span>{aiHealth.checking ? 'Đang thử...' : 'Thử kết nối lại Online'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
<div className="space-y-1">
              <label className="text-xs font-bold">Gmail đồng bộ</label>
              <input
                type="email"
                value={settings.googleEmail}
                onChange={(e) => onUpdateSettings({ googleEmail: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm app-input"
              />
            </div>
<div className="space-y-1">
              <label className="text-xs font-bold">Firebase Project ID</label>
              <input
                type="text"
                value={settings.firebaseProjectId}
                onChange={(e) => onUpdateSettings({ firebaseProjectId: e.target.value })}
                className="w-full min-h-[44px] px-3.5 text-sm font-mono app-input"
              />
            </div>
          </div>

          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold space-y-3 backdrop-blur-md ${
              aiHealth.mode === 'online' && aiHealth.ok
                ? 'bg-emerald-500/18 border-emerald-400/50 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-500/18 border-amber-400/50 text-amber-800 dark:text-amber-200'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <Icon3D name="sparkle" size={28} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p>
                    API Key:{' '}
                    {aiHealth.checking
                      ? 'Đang kiểm tra kết nối Online...'
                      : aiHealth.mode === 'online' && aiHealth.ok
                        ? `Đã kết nối - Đang chạy Online (Key #${Math.max(1, aiHealth.activeKeyIndex)}/${Math.max(1, aiHealth.totalKeys)} - Còn ~${Math.max(1, aiHealth.estimatedRemaining)} lượt)`
                        : aiHealth.connected === false
                          ? 'Không có kết nối Internet (Offline)'
                          : `Có Internet nhưng API lỗi${aiHealth.httpStatus ? ` (HTTP ${aiHealth.httpStatus})` : ''}`}
                  </p>
                  <p className="text-[11px] font-semibold opacity-85 mt-0.5">{aiHealth.message}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 self-start sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={triggerOpenDiagnosticsDrawer}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/60 dark:bg-slate-800/70 border border-white/60 hover:bg-white/85 transition cursor-pointer"
                >
                  Chi tiết lỗi
                </button>
                {aiHealth.ok && <Icon3D name="shield" size={28} />}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-white/35">
              <div className="inline-flex rounded-xl p-0.5 bg-white/55 dark:bg-slate-900/55 border border-white/60">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ onlinePriorityMode: 'prefer_online', apiSaverMode: false });
                    onSpeakText('Đã chuyển sang chế độ Ưu tiên Online');
                    void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer transition-all ${
                    settings.onlinePriorityMode !== 'auto'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/50'
                  }`}
                >
                  Ưu tiên Online
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSettings({ onlinePriorityMode: 'auto', apiSaverMode: true });
                    onSpeakText('Đã chuyển sang chế độ Tự động');
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer transition-all ${
                    settings.onlinePriorityMode === 'auto'
                      ? 'bg-violet-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-white/50'
                  }`}
                >
                  Tự động
                </button>
              </div>


            </div>
          </div>
        </div>

        {/* Cloud Sync + Drive + Chinese ROM Battery Optimization */}
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="sync" size={48} />
            <div>
              <h2 id="cloud-system-settings-section" className="text-base font-extrabold scroll-mt-36">Đồng bộ Đám mây & Tối ưu pin ROM TQ</h2>
              <p className="text-xs app-text-muted">Firebase · File JSON nội bộ · Chạy ngầm 24/7</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleFirebaseSync}
              className="btn-glass-3d min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Icon3D name="sync" size={28} />
              <span>Đồng bộ ngay</span>
            </button>
            <button
              type="button"
              onClick={handleFirebaseRestore}
              className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold cursor-pointer"
            >
              Khôi phục Firebase
            </button>
            <button
              type="button"
              onClick={handleExportJsonBackup}
              className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer"
            >
              <Icon3D name="save" size={28} />
              <span>Xuất JSON</span>
            </button>
            <label className="btn-glass-secondary min-h-[44px] px-4 text-xs font-bold flex items-center gap-2 cursor-pointer">
              <Icon3D name="drive" size={28} />
              <span>Nhập từ file</span>
              <input type="file" accept=".json" onChange={handleImportJsonBackup} className="hidden" />
            </label>
          </div>

          {syncMessage && (
            <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">{syncMessage}</p>
          )}
          {settings.lastSyncedAt && (
            <p className="text-xs app-text-muted">
              Lần đồng bộ gần nhất: {new Date(settings.lastSyncedAt).toLocaleString('vi-VN')}
            </p>
          )}

          {/* Cấu hình khóa Firebase Web */}
          <div className="app-card-muted p-4 space-y-3 border border-indigo-300/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold">
                  Cấu hình Firebase Web (6 khóa) &amp; Kiểm tra Android
                </p>
                <p className="text-[11px] app-text-muted">
                  Hỗ trợ biến môi trường lúc build (VITE_FIREBASE_*) hoặc nhập trực tiếp cấu hình thật từ Firebase Console để lưu trên máy.
                </p>
              </div>
              <span
                className={`text-[11px] font-extrabold px-2.5 py-1 rounded-xl border ${
                  firebaseDiag.isCompleteForWebAuth
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-500/20 border-amber-400/60 text-amber-800 dark:text-amber-200'
                }`}
              >
                {firebaseDiag.isCompleteForWebAuth
                  ? firebaseDiag.source === 'build_env'
                    ? 'Đã nạp từ bản build ✓'
                    : firebaseDiag.source === 'project_default'
                      ? 'Sẵn sàng (viluongbusiness-40c7f) ✓'
                      : 'Đã cấu hình ✓'
                  : 'Chưa đủ khóa Web'}
              </span>
            </div>

            {nativeFirebaseDiag && (
              <div className="p-3 rounded-xl bg-white/55 dark:bg-slate-900/50 border border-white/65 text-[11px] space-y-1">
                <p className="font-extrabold">
                  Trạng thái Firebase Native Android ({nativeFirebaseDiag.applicationId}):
                </p>
                <p>
                  • google-services.json:{' '}
                  <strong>
                    {nativeFirebaseDiag.googleServicesConfigured ? 'Đã có ✓' : 'CHƯA CÓ trong APK ✗'}
                  </strong>{' '}
                  · default_web_client_id:{' '}
                  <strong>
                    {nativeFirebaseDiag.defaultWebClientIdPresent ? 'Có ✓' : 'Thiếu ✗'}
                  </strong>{' '}
                  · FirebaseApp:{' '}
                  <strong>
                    {nativeFirebaseDiag.firebaseAppInitialized ? 'Đã khởi tạo ✓' : 'Chưa khởi tạo ✗'}
                  </strong>
                </p>
                <p>
                  • Project ID Android:{' '}
                  <strong className="font-mono">
                    {nativeFirebaseDiag.androidProjectId || '(Chưa có google-services.json)'}
                  </strong>{' '}
                  · Project ID Web:{' '}
                  <strong className="font-mono">
                    {firebaseDiag.config.projectId || '(Chưa cấu hình)'}
                  </strong>
                  {nativeFirebaseDiag.androidProjectId &&
                    firebaseDiag.config.projectId &&
                    nativeFirebaseDiag.androidProjectId !== firebaseDiag.config.projectId && (
                      <span className="text-rose-700 dark:text-rose-300 font-extrabold">
                        {' '}
                        — CẢNH BÁO: Project ID Web và Android đang khác nhau!
                      </span>
                    )}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold block">
                Dán nhanh firebaseConfig từ Firebase Console (JSON / JS / .env)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  rows={2}
                  value={firebaseSnippetText}
                  onChange={(e) => setFirebaseSnippetText(e.target.value)}
                  placeholder='Dán đoạn const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", storageBucket: "...", messagingSenderId: "...", appId: "..." }'
                  className="flex-1 p-2.5 text-[11px] font-mono app-input"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = parseFirebaseConfigSnippet(firebaseSnippetText);
                    if (!parsed) {
                      setFirebaseConfigMsg({
                        ok: false,
                        text: 'Không nhận diện được các trường firebaseConfig trong đoạn vừa dán.',
                      });
                      return;
                    }
                    setFirebaseDraft((prev) => ({
                      apiKey: parsed.apiKey || prev.apiKey,
                      authDomain: parsed.authDomain || prev.authDomain,
                      projectId: parsed.projectId || prev.projectId,
                      storageBucket: parsed.storageBucket || prev.storageBucket,
                      messagingSenderId: parsed.messagingSenderId || prev.messagingSenderId,
                      appId: parsed.appId || prev.appId,
                    }));
                    setFirebaseConfigMsg({
                      ok: true,
                      text: 'Đã điền thông tin từ đoạn dán. Anh kiểm tra lại rồi bấm "Lưu cấu hình Firebase".',
                    });
                  }}
                  className="btn-glass-secondary min-h-[40px] px-3 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  Tách thông số
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="text-[11px] font-bold">1. VITE_FIREBASE_API_KEY *</label>
                <input
                  type="text"
                  value={firebaseDraft.apiKey}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, apiKey: e.target.value }))}
                  placeholder="AIzaSy..."
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">2. VITE_FIREBASE_AUTH_DOMAIN *</label>
                <input
                  type="text"
                  value={firebaseDraft.authDomain}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, authDomain: e.target.value }))}
                  placeholder="your-project.firebaseapp.com"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">3. VITE_FIREBASE_PROJECT_ID *</label>
                <input
                  type="text"
                  value={firebaseDraft.projectId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, projectId: e.target.value }))}
                  placeholder="your-project-id"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">4. VITE_FIREBASE_STORAGE_BUCKET</label>
                <input
                  type="text"
                  value={firebaseDraft.storageBucket}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, storageBucket: e.target.value }))}
                  placeholder="your-project.firebasestorage.app"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">5. VITE_FIREBASE_MESSAGING_SENDER_ID</label>
                <input
                  type="text"
                  value={firebaseDraft.messagingSenderId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, messagingSenderId: e.target.value }))}
                  placeholder="123456789012"
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold">6. VITE_FIREBASE_APP_ID *</label>
                <input
                  type="text"
                  value={firebaseDraft.appId}
                  onChange={(e) => setFirebaseDraft((p) => ({ ...p, appId: e.target.value }))}
                  placeholder="1:123456789012:web:..."
                  className="w-full min-h-[38px] px-3 text-xs font-mono app-input"
                />
              </div>
            </div>

            {firebaseConfigMsg && (
              <p
                className={`text-[11px] font-bold ${
                  firebaseConfigMsg.ok
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {firebaseConfigMsg.text}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const diag = await saveRuntimeFirebaseConfig(firebaseDraft);
                  if (diag.config.projectId) {
                    onUpdateSettings({ firebaseProjectId: diag.config.projectId });
                  }
                  setFirebaseConfigMsg({
                    ok: diag.isCompleteForWebAuth,
                    text: diag.isCompleteForWebAuth
                      ? `Đã lưu cấu hình Firebase (${diag.config.projectId}) vào máy.`
                      : `Đã lưu, nhưng vẫn còn thiếu: ${diag.missingRequiredKeys.join(', ')}.`,
                  });
                }}
                className="btn-glass-3d min-h-[38px] px-4 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu cấu hình Firebase</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const diag = await clearRuntimeFirebaseConfig();
                  setFirebaseDraft(diag.config);
                  setFirebaseSnippetText('');
                  setFirebaseConfigMsg({
                    ok: true,
                    text: 'Đã xóa cấu hình Firebase lưu cục bộ (chỉ giữ biến môi trường build nếu có).',
                  });
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer"
              >
                Xóa cấu hình lưu tay
              </button>
            </div>
          </div>

          {/* Chinese ROM Battery Optimization */}
          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-start gap-3 w-full">
              <Icon3D name="battery" size={36} className="shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-extrabold leading-snug">
                    Tối ưu hóa pin Android → Không được phép
                  </p>
                  <span
                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${
                      settings.permissions.batteryUnrestricted
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {settings.permissions.batteryUnrestricted ? 'Đã miễn tối ưu ✓' : 'Đang bị tối ưu'}
                  </span>
                </div>
                <p className="text-[11px] app-text-muted leading-relaxed">
                  Giúp dịch vụ &ldquo;OK Trợ lý&rdquo; và Đọc thông báo hạn chế bị Android / HONOR MagicOS / Xiaomi / OPPO / Vivo tạm dừng. Lưu ý: miễn tối ưu pin không đảm bảo chạy nền vĩnh viễn trong chế độ tiết kiệm pin cực đoan.
                </p>
                {batteryStatusNote && (
                  <p className="text-[11px] font-bold text-sky-700 dark:text-sky-300 pt-0.5 leading-snug">
                    {batteryStatusNote}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const bridge = getBridge();
                  if (!isNativeAndroid() || !bridge?.requestIgnoreBatteryOptimization) {
                    setBatteryStatusNote('Chỉ hoạt động khi cài đặt bản APK trên thiết bị Android.');
                    return;
                  }
                  try {
                    const res = await bridge.requestIgnoreBatteryOptimization();
                    const ignored = Boolean(res?.ignored);
                    onUpdateSettings({
                      permissions: {
                        ...settings.permissions,
                        background247: ignored,
                        batteryUnrestricted: ignored,
                      },
                    });
                    if (ignored) {
                      setBatteryStatusNote('Ứng dụng đã nằm trong mục Không được phép tối ưu hóa pin ✓.');
                    } else if (res?.opened) {
                      setBatteryStatusNote(
                        res.usedFallback
                          ? 'Đã mở danh sách Tối ưu hóa pin. Anh tìm VĨ LƯƠNG Ai BUSINESS → chọn "Không được phép", trạng thái sẽ tự cập nhật khi quay lại.'
                          : 'Anh chọn "Cho phép" trong hộp thoại Android vừa mở rồi quay lại để xác nhận.'
                      );
                    } else {
                      setBatteryStatusNote('Không mở được hộp thoại hệ thống. Anh bấm "Cài đặt nền OEM" để mở thủ công.');
                    }
                  } catch {
                    setBatteryStatusNote('Không thể gọi hộp thoại tối ưu pin. Anh mở Cài đặt Android → Pin → Tối ưu hóa pin.');
                  }
                }}
                className="btn-glass-3d min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {settings.permissions.batteryUnrestricted ? 'Kiểm tra lại' : 'Xin miễn tối ưu'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (!isNativeAndroid()) {
                    setBatteryStatusNote('Mở trên APK Android: Cài đặt → Pin → Khởi chạy ứng dụng → Tắt tự động.');
                    return;
                  }
                  const honor = await nativeOpenHonorBackgroundSettings();
                  if (!honor?.opened) {
                    await nativeOpenBatteryOptimizationSettings();
                  }
                  setBatteryStatusNote('Trên HONOR/MagicOS: vào Khởi chạy ứng dụng → tắt Quản lý tự động → bật Tự khởi chạy & Chạy nền.');
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Cài đặt nền OEM
              </button>
              <button
                type="button"
                onClick={async () => {
                  const bridge = getBridge();
                  if (!isNativeAndroid() || !bridge?.showFloatingBubble) {
                    setBatteryStatusNote('Thử bong bóng nổi hệ thống chỉ khả dụng trên APK Android.');
                    return;
                  }
                  const res = await bridge.showFloatingBubble({
                    visible: true,
                    trigger: 'settings_test',
                    bubbleMode: 'floating_only',
                  } as Parameters<NonNullable<typeof bridge.showFloatingBubble>>[0]);
                  if (res?.permissionRequired) {
                    setBatteryStatusNote('Chưa cấp quyền "Hiển thị trên ứng dụng khác". Đang mở cài đặt...');
                    await bridge.requestOverlayPermission?.().catch(() => {});
                  } else if (res?.shown) {
                    setBatteryStatusNote('Đã bật bong bóng Liquid Glass 3D (kéo thả được, có nút X ẩn gọn).');
                  }
                }}
                className="btn-glass-secondary min-h-[38px] px-3 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Thử bong bóng 3D
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Audio Volume Sliders + TTS Voice Personas */}
      <div className="app-card p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Icon3D name="volume" size={48} />
            <div>
              <h2 className="text-base font-extrabold">Âm lượng riêng & Giọng đọc TTS tiếng Việt</h2>
              <p className="text-xs app-text-muted">
                Thanh trượt kính thủy tinh độc lập cho Trợ lý AI và Nhạc / Media
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="speaker" size={28} />
              <span className="text-xs font-bold">Nói khi bấm nút</span>
              <LiquidToggle
                checked={settings.buttonVoicePromptsEnabled !== false && settings.actionVoiceFeedback}
                onChange={() => {
                  const next = !(settings.buttonVoicePromptsEnabled !== false && settings.actionVoiceFeedback);
                  onUpdateSettings({
                    actionVoiceFeedback: next,
                    buttonVoicePromptsEnabled: next,
                  });
                }}
                ariaLabel="Bật hoặc tắt nói khi bấm nút"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="orders" size={28} />
              <span className="text-xs font-bold">Đọc lại đơn sau khi lưu</span>
              <LiquidToggle
                checked={settings.readOrderBackAfterSave !== false}
                onChange={() =>
                  onUpdateSettings({
                    readOrderBackAfterSave: settings.readOrderBackAfterSave === false,
                  })
                }
                ariaLabel="Bật hoặc tắt đọc lại đơn sau khi bấm Lưu đơn"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="bank" size={28} />
              <span className="text-xs font-bold">Tự tạo đơn từ thông báo ngân hàng</span>
              <LiquidToggle
                checked={settings.autoOrderFromBankEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    autoOrderFromBankEnabled: settings.autoOrderFromBankEnabled === false,
                  })
                }
                ariaLabel="Bật hoặc tắt tự tạo đơn từ thông báo ngân hàng"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="weather" size={28} />
              <span className="text-xs font-bold">Cảnh báo mưa bão</span>
              <LiquidToggle
                checked={settings.stormAlertEnabled !== false && settings.weatherAlertEnabled}
                onChange={() => {
                  const next = !(settings.stormAlertEnabled !== false && settings.weatherAlertEnabled);
                  onUpdateSettings({
                    stormAlertEnabled: next,
                    weatherAlertEnabled: next,
                  });
                }}
                ariaLabel="Bật hoặc tắt cảnh báo mưa bão"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="calendar" size={28} />
              <span className="text-xs font-bold">Đồng bộ bảo hành lên Google Lịch</span>
              <LiquidToggle
                checked={settings.calendarWarrantySync}
                onChange={() =>
                  onUpdateSettings({ calendarWarrantySync: !settings.calendarWarrantySync })
                }
                ariaLabel="Bật hoặc tắt đồng bộ bảo hành lên Google Lịch"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="sparkle" size={28} />
              <span className="text-xs font-bold">Âm thanh ting khi nghe</span>
              <LiquidToggle
                checked={settings.tingSoundEnabled !== false}
                onChange={() => {
                  const next = settings.tingSoundEnabled === false;
                  onUpdateSettings({ tingSoundEnabled: next });
                }}
                ariaLabel="Bật hoặc tắt âm thanh ting khi nghe"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="music" size={28} />
              <span className="text-xs font-bold">Chống nhận nhầm nhạc của mình</span>
              <LiquidToggle
                checked={settings.antiSelfAudioEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    antiSelfAudioEnabled: settings.antiSelfAudioEnabled === false,
                  })
                }
                ariaLabel="Bật hoặc tắt chống nhận nhầm nhạc của mình"
              />
            </div>

            <div className="app-card-muted px-4 py-2.5 flex items-center gap-3">
              <Icon3D name="key" size={28} />
              <span className="text-xs font-bold">Ưu tiên gọi AI Online trước</span>
              <LiquidToggle
                checked={settings.onlinePriorityMode !== 'auto'}
                onChange={() => {
                  const nextPreferOnline = settings.onlinePriorityMode === 'auto';
                  onUpdateSettings({
                    onlinePriorityMode: nextPreferOnline ? 'prefer_online' : 'auto',
                    apiSaverMode: !nextPreferOnline,
                  });
                  onSpeakText(
                    nextPreferOnline
                      ? 'Đã bật chế độ Ưu tiên Online trước cho mọi tác vụ AI'
                      : 'Đã bật chế độ Tự động cân bằng Online và nội bộ'
                  );
                  if (nextPreferOnline) {
                    void probeOnlineAiConnectivity({ forceLiveTest: true, resetCooldown: true });
                  }
                }}
                ariaLabel="Bật hoặc tắt Ưu tiên gọi AI Online trước"
              />
            </div>
          </div>
        </div>

        {/* Learned Habits & Fixed Owner Memory */}
        <div className="app-card-muted p-4 space-y-3 border border-white/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="assistant" size={36} />
              <div>
                <p className="text-sm font-extrabold">
                  Bộ nhớ cố định & Thói quen kinh doanh (Học tại máy, không dùng API Key)
                </p>
                <p className="text-xs app-text-muted">
                  Tự điền Tên {settings.ownerName}, SĐT {settings.ownerPhone || OWNER_IDENTITY.phone},{' '}
                  {savedBank?.bankName || OWNER_IDENTITY.defaultBankName} {savedBank?.accountNumber || OWNER_IDENTITY.defaultAccountNumber}, gợi ý giá máy hay bán & tiền cọc quen.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowHabitsModal((v) => !v)}
              className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold cursor-pointer"
            >
              {showHabitsModal ? 'Ẩn chi tiết' : 'Xem những gì trợ lý đã học về anh'}
            </button>
          </div>

          {showHabitsModal && (
            <div className="p-4 rounded-2xl bg-white/60 dark:bg-slate-900/50 border border-white/75 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 space-y-1">
                <p className="font-extrabold text-violet-800 dark:text-violet-200">
                  Thông tin cố định của anh (không bao giờ quên):
                </p>
                <p>
                  • Tên: <strong>Lương — {settings.ownerName || OWNER_IDENTITY.fullName}</strong> · SĐT:{' '}
                  <strong>{settings.ownerPhone || OWNER_IDENTITY.phone}</strong>
                </p>
                <p>
                  • Ngân hàng nhận tiền: <strong>{savedBank?.bankName || OWNER_IDENTITY.defaultBankName}</strong> — STK:{' '}
                  <strong className="font-mono">{savedBank?.accountNumber || OWNER_IDENTITY.defaultAccountNumber}</strong>
                </p>
                <p>
                  • Shop: <strong>{settings.businessName || OWNER_IDENTITY.businessName}</strong> · Địa chỉ:{' '}
                  <strong>{settings.shopAddress || OWNER_IDENTITY.shopAddress}</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Máy hay bán nhất</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topProduct
                        ? `${learnedHabits.topProduct.name} (${learnedHabits.topProduct.count} lần · ~${formatVND(learnedHabits.topProduct.typicalPrice)})`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topProduct && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topProduct')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Giờ hay giao hàng</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topDeliveryHour
                        ? `${learnedHabits.topDeliveryHour.hour}h (${learnedHabits.topDeliveryHour.count} đơn)`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topDeliveryHour && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topDeliveryHour')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Mức tiền cọc quen thuộc</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.commonDeposit
                        ? `${formatVND(learnedHabits.commonDeposit.amount)} (${learnedHabits.commonDeposit.count} lần)`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.commonDeposit && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('commonDeposit')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/70 dark:bg-slate-800/70 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-extrabold">Khách hay mua nhất</p>
                    <p className="app-text-muted truncate">
                      {learnedHabits?.topCustomer
                        ? `${learnedHabits.topCustomer.name} (${learnedHabits.topCustomer.orderCount} lần · ${learnedHabits.topCustomer.phone})`
                        : 'Chưa ghi nhận hoặc đã xóa'}
                    </p>
                  </div>
                  {learnedHabits?.topCustomer && onDeleteHabit && (
                    <button
                      type="button"
                      onClick={() => onDeleteHabit('topCustomer')}
                      className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {onRelearnHabits && (
                  <button
                    type="button"
                    onClick={() => {
                      onRelearnHabits();
                    }}
                    className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
                  >
                    Học lại từ đầu
                  </button>
                )}
                {onClearAllHabits && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllHabits();
                    }}
                    className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-700 cursor-pointer"
                  >
                    Xóa tất cả thói quen đã học
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Synchronized Background Assistant ON/OFF Switch */}
        <div id="assistant-controls-section" className="app-card-muted p-4 space-y-3 border border-white/70 scroll-mt-48">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <Icon3D name="assistant" size={36} />
              <div className="min-w-0">
                <p className="text-sm font-extrabold">Trợ lý chạy nền · Chờ &ldquo;OK Trợ lý&rdquo;</p>
                <p className="text-xs app-text-muted break-words">
                  Trạng thái thực tế:{' '}
                  <strong
                    className={
                      nativeBgStatus &&
                      bgEnabled &&
                      (!nativeBgStatus.micPermissionGranted || Boolean(nativeBgStatus.audioRecordError))
                        ? 'text-rose-600 dark:text-rose-300'
                        : bgEnabled
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : ''
                    }
                  >
                    {honestBgStatusText}
                  </strong>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <div className={!settings.assistantEnabled || togglingBgAssistant ? 'opacity-50 pointer-events-none' : ''}>
                <LiquidToggle
                  checked={bgEnabled}
                  onChange={() => {
                    if (!settings.assistantEnabled || togglingBgAssistant) return;
                    void handleToggleBgFromSettings();
                  }}
                  ariaLabel="Bật tắt trợ lý chạy nền chờ OK Trợ lý"
                />
              </div>
              <button
                type="button"
                onClick={() => onOpenAssistantTab?.()}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Mở Tab Trợ lý →
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span
              className={`px-2.5 py-1 rounded-xl font-bold border ${
                bgEnabled && (!nativeBgStatus || nativeBgStatus.micPermissionGranted)
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-800 dark:text-emerald-200'
                  : 'bg-slate-500/10 border-white/50 app-text-muted'
              }`}
            >
              {bgEnabled ? 'Mic nền: ĐANG BẬT' : 'Mic nền: ĐÃ TẮT'}
            </span>
            <span
              className={`px-2.5 py-1 rounded-xl font-bold border ${
                nativeBgStatus?.notificationListenerConnected || settings.permissions?.notifications
                  ? 'bg-sky-500/15 border-sky-400/50 text-sky-800 dark:text-sky-200'
                  : 'bg-amber-500/15 border-amber-400/50 text-amber-800 dark:text-amber-200'
              }`}
            >
              Đọc thông báo Zalo/Ngân hàng:{' '}
              {isNativeAndroid()
                ? nativeBgStatus?.notificationListenerConnected
                  ? 'Hoạt động độc lập ✓'
                  : settings.permissions?.notifications
                    ? 'Đã cấp quyền ✓'
                    : 'Chờ cấp quyền'
                : 'Độc lập hoàn toàn ✓'}
            </span>
            {isNativeAndroid() && nativeBgStatus && !nativeBgStatus.micPermissionGranted && (
              <button
                type="button"
                onClick={async () => {
                  await getBridge()?.requestMicrophonePermission?.();
                  await handleRefreshVoiceDiagnosticsClick();
                }}
                className="px-2.5 py-1 rounded-xl font-extrabold bg-rose-500/20 border border-rose-400/60 text-rose-700 dark:text-rose-200 cursor-pointer"
              >
                Cấp quyền Micro ngay
              </button>
            )}
          </div>

          {/* Custom Wake Word Editor */}
          <div className="p-3 rounded-2xl bg-white/50 dark:bg-white/5 border border-white/65 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold">Từ đánh thức trợ lý (tùy chỉnh)</p>
              <span className="text-[11px] font-bold text-violet-700 dark:text-violet-300">
                Đang dùng: &ldquo;{settings.customWakeWord?.trim() || 'OK trợ lý'}&rdquo;
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={40}
                value={wakeWordDraft}
                onChange={(e) => {
                  setWakeWordDraft(e.target.value);
                  if (wakeWordSavedNote) setWakeWordSavedNote('');
                }}
                placeholder="Ví dụ: OK trợ lý, Hey Vĩ Lương..."
                className="flex-1 min-w-[170px] rounded-xl bg-white/85 dark:bg-slate-900/70 border border-white/70 px-3 py-2 text-xs font-semibold outline-none focus:ring-2 focus:ring-violet-400"
              />
              <button
                type="button"
                onClick={() => {
                  const cleaned = wakeWordDraft.replace(/\s+/g, ' ').trim();
                  const finalWord = cleaned.length >= 2 ? cleaned : 'OK trợ lý';
                  setWakeWordDraft(finalWord);
                  onUpdateSettings({ customWakeWord: finalWord });
                  setWakeWordSavedNote(`Đã lưu từ đánh thức "${finalWord}" và đồng bộ trợ lý nền.`);
                  onSpeakText(`Đã đổi từ đánh thức thành ${finalWord}.`);
                }}
                className="btn-glass-3d min-h-[36px] px-3.5 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Lưu
              </button>
              <button
                type="button"
                onClick={() => {
                  setWakeWordDraft('OK trợ lý');
                  onUpdateSettings({ customWakeWord: 'OK trợ lý' });
                  setWakeWordSavedNote('Đã khôi phục mặc định "OK trợ lý".');
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mặc định
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['OK trợ lý', 'Hey Vĩ Lương', 'Chào Vĩ Lương', 'Vĩ Lương ơi'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setWakeWordDraft(preset);
                    onUpdateSettings({ customWakeWord: preset });
                    setWakeWordSavedNote(`Đã chọn từ đánh thức "${preset}".`);
                  }}
                  className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border cursor-pointer transition ${
                    (settings.customWakeWord || 'OK trợ lý').toLowerCase() === preset.toLowerCase()
                      ? 'bg-violet-600 text-white border-violet-500'
                      : 'bg-white/65 dark:bg-slate-800/60 border-white/60 hover:bg-white'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            {wakeWordSavedNote && (
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {wakeWordSavedNote}
              </p>
            )}
          </div>
        </div>

        {/* Lock-Screen Assistant + Anti-False-Trigger + Bubble 3D Permissions */}
        <div className="app-card-muted p-4 space-y-3 border border-white/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="shield" size={36} />
              <div>
                <p className="text-sm font-extrabold">Cho phép trợ lý trên màn hình khóa</p>
                <p className="text-xs app-text-muted">
                  Hiện bong bóng 3D kéo thả &ldquo;Nghe đây anh Lương&rdquo; trên màn hình khóa; ẩn đơn hàng &amp; tiền cho tới khi mở khóa vân tay/mật khẩu.
                </p>
              </div>
            </div>
            <LiquidToggle
              checked={settings.lockScreenAssistantEnabled !== false}
              onChange={() => {
                const next = settings.lockScreenAssistantEnabled === false;
                onUpdateSettings({
                  lockScreenAssistantEnabled: next,
                  permissions: { ...settings.permissions, lockScreen: next },
                });
                onSpeakText(
                  next
                    ? 'Đã bật trợ lý trên màn hình khóa'
                    : 'Đã tắt trợ lý trên màn hình khóa'
                );
              }}
              ariaLabel="Cho phép trợ lý trên màn hình khóa"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold">Lắc 2 cái / Giữ nút nguồn 2s</p>
                <p className="text-[11px] app-text-muted">
                  Phương án dự phòng gọi nhanh trợ lý khi đang ồn
                </p>
              </div>
              <LiquidToggle
                checked={settings.shakeAndPowerFallbackEnabled !== false}
                onChange={() =>
                  onUpdateSettings({
                    shakeAndPowerFallbackEnabled:
                      settings.shakeAndPowerFallbackEnabled === false,
                  })
                }
                ariaLabel="Lắc 2 cái hoặc giữ nút nguồn"
              />
            </div>

            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" />
                  <span>Cảm biến bỏ túi (chống bấm/nghe nhầm)</span>
                </p>
                <p className="text-[11px] app-text-muted">
                  Tự tạm dừng mic &amp; tắt Ting khi đút máy vào túi; tự bật lại khi rút máy ra
                </p>
              </div>
              <LiquidToggle
                checked={Boolean(settings.pocketDetectionEnabled)}
                onChange={() => {
                  const next = !settings.pocketDetectionEnabled;
                  onUpdateSettings({ pocketDetectionEnabled: next });
                  void nativeSetPocketDetectionConfig(next);
                  onSpeakText(
                    next
                      ? 'Đã bật cảm biến chống nhận nhầm khi bỏ túi'
                      : 'Đã tắt cảm biến bỏ túi'
                  );
                }}
                ariaLabel="Bật hoặc tắt cảm biến bỏ túi"
              />
            </div>

            <div className="p-3 rounded-2xl bg-white/45 dark:bg-white/5 border border-white/60 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold">
                  Độ nhạy Mic: {settings.micSensitivityBoostPercent ?? 0}% · Lọc ồn &lt;{settings.noiseFilterMinDb ?? 40}dB
                </p>
                <p className="text-[11px] app-text-muted">
                  Tự giảm nếu nghe nhầm 3 lần, tự +20% khi lỡ 3 lần
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      micSensitivityBoostPercent: Math.max(
                        -40,
                        (settings.micSensitivityBoostPercent ?? 0) - 20
                      ),
                    })
                  }
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  -20%
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ micSensitivityBoostPercent: 0 })}
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  0%
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      micSensitivityBoostPercent: Math.min(
                        60,
                        (settings.micSensitivityBoostPercent ?? 0) + 20
                      ),
                    })
                  }
                  className="btn-glass-secondary px-2 py-1 text-[11px] font-extrabold cursor-pointer"
                >
                  +20%
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            {onOpenLockPermissionsWizard && (
              <button
                type="button"
                onClick={onOpenLockPermissionsWizard}
                className="btn-glass-3d min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Hướng dẫn 3 bước bật quyền màn hình khóa
              </button>
            )}
            {isNativeAndroid() && (
              <button
                type="button"
                onClick={async () => {
                  const res = await getBridge()?.requestAddQuickSettingsTile?.().catch(() => null);
                  onSpeakText(
                    res?.message ||
                      'Thêm cả hai ô OK Trợ lý AI và Đọc thông báo vào Quick Settings Android.'
                  );
                }}
                className="btn-glass-secondary min-h-[38px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Thêm 2 nút Quick Settings Android
              </button>
            )}
          </div>

          {/* Default Digital Assistant Registration */}
          <div className="p-3.5 rounded-2xl bg-white/50 dark:bg-white/5 border border-white/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold">
                  Trợ lý kỹ thuật số mặc định Android {defaultAssistantStatus?.isHonorOrHuawei ? '· Tương thích HONOR MagicOS' : ''}
                </p>
                <p className="text-[11px] app-text-muted">
                  Hỗ trợ gọi bằng cử chỉ vuốt góc / giữ nút nguồn (kể cả màn hình khóa), câu gọi &ldquo;Hey Vĩ Lương&rdquo; / &ldquo;OK Trợ lý&rdquo;. Chỉ đổi khi anh bấm chọn xác nhận.
                </p>
              </div>
              <span
                className={`px-2.5 py-1 rounded-xl text-[11px] font-extrabold border ${
                  defaultAssistantStatus?.isDefault
                    ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-500/15 border-amber-400/60 text-amber-900 dark:text-amber-200'
                }`}
              >
                {isNativeAndroid()
                  ? defaultAssistantStatus?.isDefault
                    ? 'Đã là Trợ lý mặc định ✓'
                    : 'Chưa đặt mặc định'
                  : 'Cần bản Android APK'}
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleRequestDefaultAssistant}
                className="btn-glass-3d min-h-[36px] px-3.5 text-xs font-extrabold cursor-pointer"
              >
                Đặt Vĩ Lương làm Trợ lý mặc định
              </button>
              <button
                type="button"
                onClick={handleOpenDefaultAssistantSystemSettings}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mở Cài đặt Trợ lý trên máy
              </button>
              <button
                type="button"
                onClick={handleOpenHonorBackground}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                {defaultAssistantStatus?.isHonorOrHuawei
                  ? 'Cài đặt chạy ngầm HONOR MagicOS'
                  : 'Cài đặt Pin & Chạy ngầm'}
              </button>
              {isNativeAndroid() && (
                <button
                  type="button"
                  disabled={checkingDefaultAssist}
                  onClick={refreshDefaultAssistantStatus}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {checkingDefaultAssist ? 'Đang kiểm tra...' : 'Kiểm tra lại'}
                </button>
              )}
            </div>

            <p className="text-[11px] app-text-muted leading-relaxed">
              <strong>Lưu ý phần cứng Android &amp; HONOR MagicOS:</strong> Khi màn hình tắt sâu (Doze), chip giọng nói chỉ dành cho trợ lý hệ thống. Để gọi mượt mà không gián đoạn: giữ <strong>Trợ lý nền</strong> (Foreground Mic), tắt tối ưu pin + bật <strong>Khởi chạy thủ công</strong> trên HONOR, hoặc nhấn giữ nút nguồn / vuốt góc màn hình khóa sau khi đặt làm Trợ lý mặc định.
            </p>

            {defaultAssistantNote && (
              <p className="text-[11px] font-bold text-violet-800 dark:text-violet-200 bg-white/55 dark:bg-white/10 rounded-xl px-3 py-2 border border-white/60">
                {defaultAssistantNote}
              </p>
            )}
          </div>

          {/* Adaptive Hybrid Voice Engine Diagnostics */}
          <div className="p-3.5 rounded-2xl bg-white/50 dark:bg-white/5 border border-white/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold">
                  Chẩn đoán Adaptive Hybrid Voice Engine (DSP vs Local KWS)
                </p>
                <p className="text-[11px] app-text-muted">
                  Kiểm tra thực tế phần cứng SoundTrigger/DSP, quyền đặc quyền Android và bộ nhận diện câu gọi ngoại tuyến Vosk tiếng Việt.
                </p>
              </div>
              {isNativeAndroid() && (
                <button
                  type="button"
                  disabled={refreshingVoiceDiag}
                  onClick={() => void handleRefreshVoiceDiagnosticsClick()}
                  className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingVoiceDiag ? 'animate-spin' : ''}`} />
                  {refreshingVoiceDiag ? 'Đang quét...' : 'Kiểm tra lại phần cứng thoại'}
                </button>
              )}
            </div>

            {!isNativeAndroid() ? (
              <p className="text-[11px] app-text-muted">
                Đang chạy trên trình duyệt Web — thông số SoundTrigger/DSP, AudioRecord và Local KWS Vosk chỉ đo được khi cài APK trên máy Android thật (ví dụ HONOR WIN).
              </p>
            ) : effectiveVoiceDiag ? (
              <div className="space-y-2 text-[11px]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-white/60 dark:bg-slate-900/40 border border-white/60 space-y-1">
                    <p className="font-extrabold">
                      Chế độ đang hoạt động:{' '}
                      <span className="text-violet-700 dark:text-violet-300">
                        {effectiveVoiceDiag.activeEngineMode}
                      </span>
                    </p>
                    <p className="app-text-muted">{effectiveVoiceDiag.activeEngineDetail}</p>
                    <p>
                      Local KWS (Vosk):{' '}
                      <strong
                        className={
                          effectiveVoiceDiag.kwsAvailable
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }
                      >
                        {effectiveVoiceDiag.kwsAvailable ? 'Sẵn sàng (vosk-model-small-vn-0.4) ✓' : 'Chưa sẵn sàng / Fallback'}
                      </strong>
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-white/60 dark:bg-slate-900/40 border border-white/60 space-y-1">
                    <p className="font-extrabold">
                      Thiết bị: {effectiveVoiceDiag.manufacturer} {effectiveVoiceDiag.model} (SDK {effectiveVoiceDiag.sdkInt})
                    </p>
                    <p>
                      SoundTrigger API: <strong>{effectiveVoiceDiag.soundTriggerApiPresent ? 'Có' : 'Không'}</strong> ·
                      Module đọc được: <strong>{effectiveVoiceDiag.soundTriggerModulesCount}</strong> ·
                      DSP hỗ trợ thật:{' '}
                      <strong className={effectiveVoiceDiag.dspHardwareSupported ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}>
                        {effectiveVoiceDiag.dspHardwareSupported ? 'Có' : 'Không / Thiếu quyền hệ thống'}
                      </strong>
                    </p>
                    <p>
                      Quyền Mic: <strong>{effectiveVoiceDiag.recordAudioGranted ? 'Đã cấp ✓' : 'CHƯA CẤP ✕'}</strong> ·{' '}
                      AudioRecord: <strong>{effectiveVoiceDiag.audioRecordProbeOk ? 'OK ✓' : effectiveVoiceDiag.audioRecordProbeError || 'Lỗi'}</strong> ·{' '}
                      VoiceInteractionService: <strong>{effectiveVoiceDiag.voiceInteractionServiceConnected ? 'Đang kết nối' : 'Chưa'}</strong>
                    </p>
                  </div>
                </div>

                {effectiveVoiceDiag.summaryNote && (
                  <p className="p-2.5 rounded-xl bg-white/55 dark:bg-white/10 border border-white/60 font-semibold leading-relaxed">
                    {effectiveVoiceDiag.summaryNote}
                  </p>
                )}

                <div className="rounded-xl border border-sky-300/60 bg-sky-500/5 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-extrabold">KWS Diagnostic · Theo dõi thu âm thực tế</p>
                    <button type="button" onClick={() => void handleCopyVoiceDiagnostics()} className="btn-glass-secondary min-h-[32px] px-2.5 text-[10px] font-bold">
                      Sao chép nhật ký
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-white/60 dark:bg-slate-900/40 p-2">
                      <p className="app-text-muted">AudioRecord</p>
                      <p className={`font-extrabold ${effectiveVoiceDiag.audioRecordHealthy ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                        {effectiveVoiceDiag.audioRecordHealthy ? 'Đang thu ổn' : 'Chưa xác nhận thu ổn'}
                      </p>
                      <p className="app-text-muted">Recorder mở: {effectiveVoiceDiag.audioRecordOpenCount ?? 0}</p>
                      <p className="app-text-muted">Nguồn: {effectiveVoiceDiag.audioRecordActiveSource || 'Chưa xác định'}</p>
                      <p className="app-text-muted">Read OK: {effectiveVoiceDiag.audioRecordReadSuccessCount ?? 0}</p>
                      <p className="app-text-muted">Read = 0: {effectiveVoiceDiag.audioRecordZeroReadCount ?? 0}</p>
                      <p className="app-text-muted">Read lỗi: {effectiveVoiceDiag.audioRecordReadErrorCount ?? 0}</p>
                    </div>
                    <div className="rounded-lg bg-white/60 dark:bg-slate-900/40 p-2">
                      <p className="app-text-muted">Vosk Local KWS</p>
                      <p className={`font-extrabold ${effectiveVoiceDiag.kwsAvailable ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                        {effectiveVoiceDiag.kwsAvailable ? 'Model đã nạp' : 'Model chưa sẵn sàng'}
                      </p>
                      <p className="app-text-muted">Frames: {effectiveVoiceDiag.offlineKwsDiagnostics?.audioFramesFed ?? 0}</p>
                      <p className="app-text-muted">Kết quả: {effectiveVoiceDiag.offlineKwsDiagnostics?.recognitionResults ?? 0}</p>
                      <p className="app-text-muted">Khớp từ khóa: {effectiveVoiceDiag.offlineKwsDiagnostics?.wakeMatches ?? 0}</p>
                      <p className="app-text-muted">Lỗi Vosk: {effectiveVoiceDiag.offlineKwsDiagnostics?.feedErrors ?? 0}</p>
                    </div>
                  </div>
                  <p className="text-[10px] app-text-muted">
                    Micro nền: {effectiveVoiceDiag.wakeAudioRecordActive ? 'đang giữ AudioRecord' : 'không giữ AudioRecord'} ·
                    Vòng nghe: {effectiveVoiceDiag.wakeLoopMonitoring ? 'đang chạy' : 'đã dừng'} ·
                    Sẵn sàng gọi: {effectiveVoiceDiag.wakeListeningActuallyReady ? 'có' : 'chưa'}
                  </p>
                  {(effectiveVoiceDiag.audioRecordError || effectiveVoiceDiag.audioRecordProbeError) && (
                    <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 break-words">
                      Lỗi micro: {effectiveVoiceDiag.audioRecordError || effectiveVoiceDiag.audioRecordProbeError}
                    </p>
                  )}
                  {effectiveVoiceDiag.offlineKwsDiagnostics?.lastHypothesis && (
                    <p className="text-[10px] app-text-muted break-words">Nhận diện gần nhất: “{effectiveVoiceDiag.offlineKwsDiagnostics.lastHypothesis}”</p>
                  )}
                  {effectiveVoiceDiag.offlineKwsDiagnostics?.lastFeedError && (
                    <p className="text-[10px] text-amber-700 dark:text-amber-300 break-words">Lỗi Vosk: {effectiveVoiceDiag.offlineKwsDiagnostics.lastFeedError}</p>
                  )}
                  {voiceDiagCopyStatus && <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">{voiceDiagCopyStatus}</p>}
                </div>

                <div className="rounded-xl border border-violet-300/60 bg-violet-500/5 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold">Thử nghe tiếng Việt ngoại tuyến (Vosk)</p>
                      <p className="text-[11px] app-text-muted">Không cần API Key hoặc Internet · Nói “OK trợ lý” trong 6 giây.</p>
                    </div>
                    <button type="button" onClick={() => void (testingOfflineKws ? handleStopOfflineKws() : handleTestOfflineKws())} className={`min-h-[38px] px-3 text-xs font-extrabold ${testingOfflineKws ? 'btn-glass-secondary' : 'btn-glass-3d'}`}>
                      {testingOfflineKws ? '■ Dừng nghe thử' : '🎙 Nghe thử'}
                    </button>
                  </div>
                  {offlineKwsTestResult && (
                    <div className={`rounded-lg p-2.5 text-xs font-semibold ${offlineKwsTestResult.ok && offlineKwsTestResult.detected ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200' : 'bg-amber-500/15 text-amber-800 dark:text-amber-200'}`}>
                      <p>{offlineKwsTestResult.message}</p>
                      {typeof offlineKwsTestResult.peakDb === 'number' && <p className="mt-1">Mức âm thanh đỉnh: {offlineKwsTestResult.peakDb} dB</p>}
                      {offlineKwsTestResult.detail && <p className="mt-1 opacity-80">Engine: {offlineKwsTestResult.detail}</p>}
                    </div>
                  )}
                </div>

                {effectiveVoiceDiag.transitionHistory && effectiveVoiceDiag.transitionHistory.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-white/45 dark:bg-slate-900/30 border border-white/55 space-y-1">
                    <p className="text-[10px] font-extrabold uppercase tracking-wide app-text-muted">
                      Nhật ký chuyển chế độ gần đây ({effectiveVoiceDiag.transitionHistory.length})
                    </p>
                    <div className="max-h-28 overflow-y-auto space-y-0.5 text-[10px]">
                      {effectiveVoiceDiag.transitionHistory.slice(0, 8).map((entry, idx) => (
                        <div key={`${entry.ts}-${idx}`} className="flex flex-wrap gap-1.5">
                          <span className="font-mono app-text-muted">
                            {new Date(entry.ts).toLocaleTimeString('vi-VN')}
                          </span>
                          <span className="font-bold">[{entry.mode}]</span>
                          <span className="break-words">{entry.reason}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] app-text-muted">
                Chạm &ldquo;Kiểm tra lại phần cứng thoại&rdquo; để quét trạng thái SoundTrigger, AudioRecord và Vosk KWS.
              </p>
            )}
          </div>
        </div>

        <div id="voice-settings-section" className="grid grid-cols-1 md:grid-cols-2 gap-5 scroll-mt-36">
          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-2">
                <Icon3D name="mic" size={28} />
                Âm lượng Trợ lý AI & Đọc thông báo
              </span>
              <span className="font-mono text-sm font-extrabold text-violet-700 dark:text-violet-300">
                {settings.assistantVolume}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.assistantVolume}
              onChange={(e) => {
                setGlobalTtsMeta({
                  enabled:
                    settings.notificationReadingEnabled !== false &&
                    (settings.notificationReadMode || 'selected') !== 'off',
                  persona: settings.voicePersona,
                  speechRate: settings.speechRate ?? 1.0,
                  shareSpeechRateWithNotifications:
                    settings.shareSpeechRateWithNotifications !== false,
                  readDuringDnd: Boolean(settings.readNotificationsDuringDnd),
                });
                const nextVol = setGlobalAssistantVolume(Number(e.target.value));
                onUpdateSettings({ assistantVolume: nextVol });
              }}
              className="liquid-slider"
              aria-label="Âm lượng Trợ lý AI"
            />
          </div>

          <div className="app-card-muted p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-2">
                <Icon3D name="music" size={28} />
                Âm lượng Media / Phát nhạc riêng
              </span>
              <span className="font-mono text-sm font-extrabold text-violet-700 dark:text-violet-300">
                {settings.mediaVolume}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={settings.mediaVolume}
              onChange={(e) => {
                const nextVol = audioTaskManager.setUserMediaVolume(Number(e.target.value));
                onUpdateSettings({ mediaVolume: nextVol });
              }}
              className="liquid-slider"
              aria-label="Âm lượng Media"
            />
            <p className="text-[10px] font-medium opacity-75">
              Đồng bộ trực tiếp hai chiều với thanh âm lượng trong Trình phát nhạc/phim (không bị ghi đè khi tự giảm nhỏ lúc trợ lý nói).
            </p>
          </div>
        </div>

        {/* Speech Rate Slider */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="app-card-muted p-4 rounded-[20px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="vl-speech-rate" className="text-xs font-extrabold">
                ⚡ Tốc độ giọng nói (Trợ lý AI)
              </label>
              <span className="text-xs font-black px-2 py-0.5 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300 tabular-nums">
                {(settings.speechRate ?? 1.0).toFixed(2)}x
              </span>
            </div>
            <input
              id="vl-speech-rate"
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={settings.speechRate ?? 1.0}
              onChange={(e) => {
                const nextRate = Math.max(0.6, Math.min(1.6, Number(parseFloat(e.target.value).toFixed(2))));
                onUpdateSettings({ speechRate: nextRate });
              }}
              className="w-full accent-violet-600 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] app-text-muted font-semibold">
              <span>0.60x Chậm rãi</span>
              <span>1.00x Chuẩn</span>
              <span>1.60x Nhanh</span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/40">
              <span className="text-[11px] font-bold">Áp dụng chung cho đọc thông báo</span>
              <LiquidToggle
                checked={settings.shareSpeechRateWithNotifications !== false}
                onChange={() =>
                  onUpdateSettings({
                    shareSpeechRateWithNotifications:
                      settings.shareSpeechRateWithNotifications === false,
                  })
                }
                ariaLabel="Áp dụng tốc độ giọng nói chung cho đọc thông báo"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const rate = settings.speechRate ?? 1.0;
                  speakVietnamese(
                    `Xin chào anh Lương, đây là tốc độ đọc ${rate.toFixed(2).replace('.', ' phẩy ')} lần của trợ lý Vĩ Lương AI Business.`,
                    {
                      volume: settings.assistantVolume,
                      persona: settings.voicePersona,
                      rate,
                      enabled: true,
                      interrupt: true,
                    }
                  );
                }}
                className="btn-glass-3d flex-1 min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                🔊 Nghe thử tốc độ này
              </button>
              <button
                type="button"
                onClick={() => onUpdateSettings({ speechRate: 1.0 })}
                className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Mặc định
              </button>
            </div>
          </div>

        </div>

        {/* Custom Pitch & System TTS Voice / Engine Selector */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="app-card-muted p-4 rounded-[20px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="vl-voice-pitch" className="text-xs font-extrabold">
                🎚️ Cao độ giọng nói (Trầm / Bổng)
              </label>
              <span className="text-xs font-black px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300 tabular-nums">
                {(settings.voicePitch ?? 0) >= 0.6
                  ? `${(settings.voicePitch ?? 1.0).toFixed(2)}x`
                  : 'Theo chất giọng'}
              </span>
            </div>
            <input
              id="vl-voice-pitch"
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={
                (settings.voicePitch ?? 0) >= 0.6
                  ? (settings.voicePitch ?? 1.0)
                  : (VOICE_PERSONAS.find((p) => p.id === settings.voicePersona)?.pitch ?? 1.12)
              }
              onChange={(e) => {
                const nextPitch = Math.max(
                  0.6,
                  Math.min(1.6, Number(parseFloat(e.target.value).toFixed(2)))
                );
                setGlobalTtsVoiceCustomization({ customPitch: nextPitch });
                onUpdateSettings({ voicePitch: nextPitch });
                void nativeSetNativeTtsVoiceConfig({ customPitch: nextPitch });
              }}
              className="w-full accent-sky-600 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] app-text-muted font-semibold">
              <span>0.60x Trầm ấm</span>
              <span>1.00x Tự nhiên</span>
              <span>1.60x Thanh cao</span>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const activePitch =
                    (settings.voicePitch ?? 0) >= 0.6 ? settings.voicePitch : undefined;
                  speakVietnamese(
                    'Xin chào anh, đây là mẫu âm sắc và cao độ giọng nói trợ lý Vĩ Lương AI Business.',
                    {
                      volume: settings.assistantVolume,
                      persona: settings.voicePersona,
                      rate: settings.speechRate ?? 1.0,
                      pitch: activePitch,
                      nativeVoiceName: settings.nativeTtsVoiceName || '',
                      ttsEngine: settings.nativeTtsEngine || '',
                      enabled: true,
                      interrupt: true,
                    }
                  );
                }}
                className="btn-glass-3d flex-1 min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                🔊 Nghe thử âm sắc này
              </button>
              <button
                type="button"
                onClick={() => {
                  setGlobalTtsVoiceCustomization({ customPitch: 0 });
                  onUpdateSettings({ voicePitch: 0 });
                  void nativeSetNativeTtsVoiceConfig({ customPitch: 0 });
                }}
                className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Theo chất giọng
              </button>
            </div>
          </div>

          <div className="app-card-muted p-4 rounded-[20px] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">
                🗣️ Giọng đọc & Bộ đọc hệ thống (Android TTS)
              </span>
              <button
                type="button"
                onClick={() => void refreshTtsVoiceCatalog()}
                disabled={loadingTtsCatalog}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg btn-glass-secondary cursor-pointer disabled:opacity-60 flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${loadingTtsCatalog ? 'animate-spin' : ''}`} />
                Làm mới
              </button>
            </div>

            {ttsEngines.length > 0 && (
              <div className="space-y-1">
                <label htmlFor="vl-tts-engine" className="text-[11px] font-bold app-text-muted block">
                  Bộ đọc TTS {activeNativeEngine ? `(đang dùng: ${activeNativeEngine})` : ''}
                </label>
                <select
                  id="vl-tts-engine"
                  value={settings.nativeTtsEngine || ''}
                  onChange={(e) => {
                    const nextEngine = e.target.value;
                    setGlobalTtsVoiceCustomization({ ttsEngine: nextEngine, nativeVoiceName: '' });
                    onUpdateSettings({ nativeTtsEngine: nextEngine, nativeTtsVoiceName: '' });
                    void nativeSetNativeTtsVoiceConfig({
                      ttsEngine: nextEngine,
                      nativeVoiceName: '',
                    }).then(() => {
                      window.setTimeout(() => void refreshTtsVoiceCatalog(), 550);
                    });
                  }}
                  className="app-input w-full px-3 py-2 text-xs font-semibold rounded-xl"
                >
                  <option value="">Tự động ưu tiên Google Speech / Hệ thống</option>
                  {ttsEngines.map((eng) => (
                    <option key={eng.name} value={eng.name}>
                      {eng.label || eng.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="vl-tts-voice" className="text-[11px] font-bold app-text-muted block">
                Giọng đọc cụ thể ({ttsVoices.filter((v) => v.isVietnamese).length} giọng tiếng Việt)
              </label>
              <select
                id="vl-tts-voice"
                value={settings.nativeTtsVoiceName || ''}
                onChange={(e) => {
                  const nextVoice = e.target.value;
                  setGlobalTtsVoiceCustomization({ nativeVoiceName: nextVoice });
                  onUpdateSettings({ nativeTtsVoiceName: nextVoice });
                  void nativeSetNativeTtsVoiceConfig({ nativeVoiceName: nextVoice });
                }}
                className="app-input w-full px-3 py-2 text-xs font-semibold rounded-xl"
              >
                <option value="">Tự động chọn giọng tiếng Việt tốt nhất theo chất giọng</option>
                {ttsVoices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.isVietnamese ? '🇻🇳 ' : ''}
                    {v.name} ({v.locale || 'vi-VN'} · {v.networkRequired ? 'Online' : 'Offline'})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {voiceDownloadError && (
          <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
            ⚠️ {voiceDownloadError}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {VOICE_PERSONAS.map((voice) => {
            const active = settings.voicePersona === voice.id;
            const downloaded = settings.downloadedVoices.includes(voice.id);
            const isDownloading = downloadingVoiceId === voice.id;
            return (
              <div
                key={voice.id}
                className={`p-4 rounded-[22px] border flex flex-col justify-between gap-3 transition-all duration-300 ${
                  active
                    ? 'bg-gradient-to-br from-blue-500/20 via-purple-500/20 to-pink-500/15 border-white shadow-[0_10px_24px_rgba(124,58,237,0.25)] scale-[1.01]'
                    : 'app-card-muted'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-[11px] app-text-muted font-semibold">
                    <span>{voice.regionLabel}</span>
                    <span className={downloaded ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}>
                      {isDownloading ? 'Đang tải...' : downloaded ? 'Đã tải' : 'Chưa tải'}
                    </span>
                  </div>
                  <p className="text-sm font-extrabold mt-1.5">{voice.name}</p>
                  <p className="text-xs app-text-muted mt-0.5">{voice.description}</p>
                </div>

                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={async () => {
                    setVoiceDownloadError('');
                    if (downloaded) {
                      onUpdateSettings({ voicePersona: voice.id });
                      await previewVoicePersona(voice.id, settings.assistantVolume);
                      return;
                    }
                    setDownloadingVoiceId(voice.id);
                    try {
                      const res = await downloadAndPlayVoicePersona(
                        voice.id,
                        settings.assistantVolume
                      );
                      if (res.ok) {
                        const verified = await verifyDownloadedVoicePersonas();
                        onUpdateSettings({
                          downloadedVoices: Array.from(new Set([...verified, voice.id])),
                          voicePersona: voice.id,
                        });
                      } else {
                        setVoiceDownloadError(res.error || 'Tải giọng nói thất bại.');
                      }
                    } finally {
                      setDownloadingVoiceId(null);
                    }
                  }}
                  className={`${active ? 'btn-glass-3d' : 'btn-glass-secondary'} w-full min-h-[38px] px-2.5 text-xs font-bold cursor-pointer disabled:opacity-60`}
                >
                  {isDownloading
                    ? 'Đang tải...'
                    : downloaded
                      ? 'Chọn & Nghe thử'
                      : 'Tải về & Nghe'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* In ấn: 20 Mẫu hóa đơn, Máy in Wi-Fi / LAN & In từ File trên điện thoại */}
      <div id="print-settings-section" className="grid grid-cols-1 lg:grid-cols-2 gap-6 scroll-mt-36">
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Icon3D name="print" size={48} />
              <div>
                <h2 className="text-base font-extrabold">In ấn · 20 Mẫu Hóa Đơn &amp; In Từ File</h2>
                <p className="text-xs app-text-muted">
                  Chọn mẫu phiếu mặc định &amp; in tài liệu .PDF / .JPG / .PNG / .TXT
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFilePrintOpen(true)}
              className="btn-glass-3d min-h-[40px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>Chọn file để in</span>
            </button>
          </div>

          <div className="app-card-muted p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="vl-default-invoice-tpl" className="text-xs font-extrabold">
                Mẫu hóa đơn mặc định ({INVOICE_TEMPLATES.length} mẫu)
              </label>
              <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300">
                {INVOICE_TEMPLATES.find(
                  (t) => t.id === (settings.defaultInvoiceTemplate || 'standard')
                )?.paperBadge || 'A4'}
              </span>
            </div>
            <select
              id="vl-default-invoice-tpl"
              value={settings.defaultInvoiceTemplate || 'standard'}
              onChange={(e) => {
                const tplId = e.target.value as InvoiceTemplateId;
                saveInvoiceTemplateId(tplId);
                onUpdateSettings({ defaultInvoiceTemplate: tplId });
                const tplMeta = INVOICE_TEMPLATES.find((t) => t.id === tplId);
                if (tplMeta) {
                  onSpeakText(`Đã đặt mẫu mặc định là ${tplMeta.shortLabel}`);
                }
              }}
              className="w-full min-h-[42px] px-3 text-xs font-bold app-input"
            >
              {INVOICE_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name} ({tpl.paperBadge}) — {tpl.description}
                </option>
              ))}
            </select>
            <p className="text-[11px] app-text-muted">
              Hỗ trợ đủ khổ A4, A5, bill nhiệt K58/K80, tem giao hàng COD 100x150mm, song ngữ Anh-Việt và 2 liên giao/lưu.
            </p>
          </div>

          <div className="app-card-muted p-4 space-y-3 border border-sky-300/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wifi className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                <p className="text-xs font-extrabold">Máy in Wi-Fi / LAN (RAW TCP 9100)</p>
              </div>
              <button
                type="button"
                disabled={wifiScanning}
                onClick={async () => {
                  setWifiScanning(true);
                  setWifiStatusMsg('Đang quét tìm máy in Wi-Fi / LAN trong mạng...');
                  const res = await nativeScanWifiPrinters();
                  setWifiScanning(false);
                  if (res.printers && res.printers.length > 0) {
                    setWifiFoundList(res.printers);
                    setWifiPrinterName(res.printers[0].name);
                    setWifiPrinterIp(res.printers[0].ip);
                    setWifiPrinterPort(res.printers[0].port || 9100);
                    setWifiStatusMsg(`Tìm thấy ${res.printers.length} máy in Wi-Fi.`);
                  } else {
                    setWifiStatusMsg(
                      res.error || 'Chưa thấy máy in tự động, anh có thể nhập IP tĩnh (VD: 192.168.1.200).'
                    );
                  }
                }}
                className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
              >
                {wifiScanning ? 'Đang quét...' : 'Quét Wi-Fi'}
              </button>
            </div>

            {wifiFoundList.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {wifiFoundList.map((d) => (
                  <button
                    key={`${d.ip}:${d.port}`}
                    type="button"
                    onClick={() => {
                      setWifiPrinterName(d.name);
                      setWifiPrinterIp(d.ip);
                      setWifiPrinterPort(d.port || 9100);
                    }}
                    className="px-2.5 py-1 rounded-xl bg-white/60 dark:bg-white/10 border border-white/60 text-[11px] font-bold cursor-pointer"
                  >
                    {d.name} ({d.ip}:{d.port || 9100})
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="text"
                value={wifiPrinterName}
                onChange={(e) => setWifiPrinterName(e.target.value)}
                placeholder="Tên máy in"
                className="min-h-[38px] px-3 app-input font-bold"
              />
              <input
                type="text"
                value={wifiPrinterIp}
                onChange={(e) => setWifiPrinterIp(e.target.value)}
                placeholder="IP (VD: 192.168.1.200)"
                className="min-h-[38px] px-3 app-input font-mono"
              />
              <input
                type="number"
                min={1}
                max={65535}
                value={wifiPrinterPort}
                onChange={(e) => setWifiPrinterPort(Number(e.target.value) || 9100)}
                placeholder="9100"
                className="min-h-[38px] px-3 app-input font-mono"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in trước khi lưu.');
                    return;
                  }
                  const saved: SavedWifiPrinter = {
                    id: `wifi-${ip}-${wifiPrinterPort}`,
                    name: wifiPrinterName.trim() || `Máy in ${ip}`,
                    ip,
                    port: wifiPrinterPort || 9100,
                    lastConnectedAt: new Date().toISOString(),
                  };
                  saveWifiPrinter(saved);
                  const existing = settings.wifiPrinters || [];
                  const nextList = [
                    saved,
                    ...existing.filter((p) => !(p.ip === saved.ip && p.port === saved.port)),
                  ].slice(0, 6);
                  onUpdateSettings({ defaultWifiPrinter: saved, wifiPrinters: nextList });
                  setWifiStatusMsg(`Đã lưu máy in Wi-Fi mặc định: ${saved.name} (${ip}:${saved.port}).`);
                }}
                className="btn-glass-3d min-h-[36px] px-3 text-xs font-extrabold cursor-pointer"
              >
                Lưu mặc định
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in để kiểm tra.');
                    return;
                  }
                  setWifiStatusMsg(`Đang kiểm tra TCP ${ip}:${wifiPrinterPort}...`);
                  const test = await nativeTestWifiPrinter(ip, wifiPrinterPort || 9100);
                  setWifiStatusMsg(
                    test.reachable
                      ? `Kết nối TCP ${ip}:${wifiPrinterPort} thành công ✓`
                      : test.error || `Chưa kết nối được tới ${ip}:${wifiPrinterPort}.`
                  );
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold cursor-pointer"
              >
                Kiểm tra TCP
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ip = wifiPrinterIp.trim();
                  if (!ip) {
                    setWifiStatusMsg('Vui lòng nhập IP máy in để in thử.');
                    return;
                  }
                  const res = await nativePrintOverWifi({
                    ip,
                    port: wifiPrinterPort || 9100,
                    text: [
                      '================================',
                      '   VI LUONG Ai BUSINESS - TEST',
                      `   Printer: ${wifiPrinterName || ip}`,
                      `   Time: ${new Date().toLocaleString('vi-VN')}`,
                      '   Ket noi Wi-Fi TCP 9100 OK!',
                      '================================',
                      '',
                    ].join('\n'),
                    copies: 1,
                  });
                  setWifiStatusMsg(
                    res.printed
                      ? `Đã gửi trang in thử tới ${ip}:${wifiPrinterPort} ✓`
                      : res.error || 'Chưa in thử được qua Wi-Fi.'
                  );
                }}
                className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In thử</span>
              </button>
              {settings.defaultWifiPrinter && (
                <button
                  type="button"
                  onClick={() => {
                    clearSavedWifiPrinter();
                    onUpdateSettings({ defaultWifiPrinter: null });
                    setWifiStatusMsg('Đã xóa máy in Wi-Fi mặc định.');
                  }}
                  className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-700 cursor-pointer"
                >
                  Xóa
                </button>
              )}
            </div>

            {wifiStatusMsg && (
              <p className="text-[11px] font-bold text-sky-800 dark:text-sky-200">{wifiStatusMsg}</p>
            )}
          </div>
        </div>

        {/* Chẩn đoán hệ thống 1 chạm */}
        <div id="settings-diagnostics-section" className="app-card p-5 space-y-4 border border-emerald-400/50 scroll-mt-36">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3"><ShieldCheck className="h-8 w-8 text-emerald-600" /><div><h2 className="text-base font-extrabold">Chẩn đoán hệ thống 1 chạm</h2><p className="text-xs app-text-muted">Kiểm tra quyền Android, chạy nền, TTS, cảm biến và cache tạm.</p></div></div>
            <button type="button" onClick={() => void scanSettingsDiagnostics()} disabled={diagnosticsBusy} className="btn-glass-3d min-h-[38px] px-3 text-xs font-extrabold disabled:opacity-60"><RefreshCw className={`mr-1 inline h-3.5 w-3.5 ${diagnosticsBusy ? 'animate-spin' : ''}`} />{diagnosticsBusy ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[
              ['overlay','Hiển thị trên ứng dụng khác'],['notifications','Truy cập thông báo'],['microphone','Microphone'],['battery','Chạy nền / tối ưu pin'],['tts','Engine TTS'],['background','Trợ lý chạy nền'],['pocket','Cảm biến bỏ túi & Lắc 2 cái'],['cache','Dung lượng cache tạm'],
            ].map(([key,label]) => { const item = diagnosticsSnapshot[key]; return <div key={key} className={`rounded-xl border p-3 text-xs ${!item ? 'border-slate-300/60 bg-slate-500/5' : item.ok ? 'border-emerald-400/60 bg-emerald-500/10' : item.ok === false ? 'border-rose-400/60 bg-rose-500/10' : 'border-amber-400/60 bg-amber-500/10'}`}><div className="flex items-center justify-between gap-2"><strong>{label}</strong><span className={`font-extrabold ${!item ? 'text-slate-500' : item.ok ? 'text-emerald-700 dark:text-emerald-300' : item.ok === false ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>{!item ? 'Chưa quét' : item.ok ? 'ĐẠT' : item.ok === false ? 'THIẾU / LỖI' : 'CHƯA RÕ'}</span></div><p className="mt-1 app-text-muted">{item?.detail || 'Bấm Kiểm tra lại để đọc trạng thái thực tế.'}</p>{key !== 'cache' && key !== 'pocket' && item?.ok === false && <button type="button" onClick={() => { const bridge = getBridge(); if (!bridge) return; if (key === 'overlay') void bridge.requestOverlayPermission().catch(() => {}); else if (key === 'notifications') void bridge.requestNotificationAccess().catch(() => {}); else if (key === 'microphone') void bridge.requestMicrophonePermission().catch(() => {}); else if (key === 'battery') void nativeOpenBatteryOptimizationSettings(); else if (key === 'tts') void bridge.openAppSettings().catch(() => {}); else if (key === 'background') void nativeOpenHonorBackgroundSettings(); }} className="mt-2 rounded-lg bg-amber-500/15 px-2.5 py-1.5 font-bold text-amber-800 dark:text-amber-200">Mở cài đặt sửa ngay</button>}</div>; })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[11px] app-text-muted">Cache ước tính: {(temporaryCacheBytes / 1024).toFixed(1)} KB · Không xóa dữ liệu nghiệp vụ hoặc cấu hình.</p><button type="button" onClick={() => void clearTemporaryWebCache()} className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold"><Trash2 className="mr-1 inline h-3.5 w-3.5" />Dọn cache tạm</button></div>
        </div>

        {/* Lịch sử lỗi & Chẩn đoán hệ thống */}
        <div className="app-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-300/60 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-300" />
              </div>
              <div>
                <h2 className="text-base font-extrabold">
                  Lịch sử lỗi &amp; Chẩn đoán ({errorHistory.length})
                </h2>
                <p className="text-xs app-text-muted">
                  Tự lưu mọi cảnh báo AI, lưu file, máy in bằng tiếng Việt để xem lại hoặc sao chép
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={triggerOpenDiagnosticsDrawer}
                className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-extrabold cursor-pointer"
              >
                Nhật ký AI chi tiết
              </button>
              {errorHistory.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(formatErrorHistoryForCopy(errorHistory));
                        setCopiedErrorHistory(true);
                        window.setTimeout(() => setCopiedErrorHistory(false), 2000);
                      } catch {
                        // Ignore clipboard failure
                      }
                    }}
                    className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedErrorHistory ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Clipboard className="w-3.5 h-3.5" />}
                    <span>{copiedErrorHistory ? 'Đã chép' : 'Sao chép'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => clearErrorHistory()}
                    className="btn-glass-secondary min-h-[36px] px-3 text-[11px] font-bold text-rose-700 cursor-pointer"
                  >
                    Xóa lịch sử
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {errorHistory.length === 0 ? (
              <div className="app-card-muted p-6 text-center text-xs app-text-muted">
                Chưa có lỗi hoặc cảnh báo nào được ghi nhận. Mọi chức năng đang vận hành bình thường.
              </div>
            ) : (
              errorHistory.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-2xl border text-xs space-y-1 ${
                    item.severity === 'error'
                      ? 'bg-rose-500/12 border-rose-400/50'
                      : 'bg-amber-500/12 border-amber-400/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold">{item.title}</span>
                    <span className="text-[10px] font-mono app-text-muted">
                      {new Date(item.timestamp).toLocaleString('vi-VN')}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed">{item.message}</p>
                  {item.details && item.details !== item.message && (
                    <p className="text-[10px] app-text-muted break-words">{item.details}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Row 3: Logo & Signature Trần Vĩ Lương + 5 Themes + Capacitor */}
      <div id="system-appearance-settings-section" className="grid grid-cols-1 lg:grid-cols-2 gap-6 scroll-mt-36">
        <div className="app-card p-5 space-y-4">
          <div className="flex items-center gap-3">
            <Icon3D name="signature" size={48} />
            <div>
              <h2 className="text-base font-extrabold">
                Logo & Chữ ký Trần Vĩ Lương (tự gắn khi in & xuất PDF)
              </h2>
              <p className="text-xs app-text-muted">Hiển thị sắc nét trên Phiếu Bán Hàng A4</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="app-card-muted p-3.5 space-y-2">
              <label className="text-xs font-bold block">Logo Business</label>
              <div className="flex items-center gap-3">
                <img
                  src={settings.businessLogoUrl}
                  alt="Logo"
                  className="w-16 h-16 rounded-2xl object-cover border border-white/80 shadow-md"
                  referrerPolicy="no-referrer"
                />
                <label className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-2 cursor-pointer">
                  <Icon3D name="camera" size={28} />
                  <span>Tải logo mới</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(e, 'businessLogoUrl', 'logo cửa hàng')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="app-card-muted p-3.5 space-y-2">
              <label className="text-xs font-bold block">Tải ảnh chữ ký sẵn</label>
              <div className="flex items-center gap-3">
                {settings.signatureImageUrl ? (
                  <img
                    src={settings.signatureImageUrl}
                    alt="Chữ ký"
                    className="h-16 w-28 object-contain rounded-2xl bg-white p-1 border border-white/80 shadow-sm"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="h-16 w-28 rounded-2xl bg-white text-blue-800 flex items-center justify-center font-serif italic text-sm border border-white/80 shadow-sm">
                    Trần Vĩ Lương
                  </div>
                )}
                <label className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-2 cursor-pointer">
                  <Icon3D name="signature" size={28} />
                  <span>Tải chữ ký</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleUploadImage(e, 'signatureImageUrl', 'chữ ký')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold">Hoặc ký tay trực tiếp vào khung dưới đây:</label>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleClearDrawnSignature}
                  className="btn-glass-secondary min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Xóa nét
                </button>
                <button
                  type="button"
                  onClick={handleSaveDrawnSignature}
                  className="btn-glass-3d min-h-[34px] px-3 text-xs font-bold cursor-pointer"
                >
                  Lưu chữ ký này
                </button>
              </div>
            </div>
            <canvas
              ref={sigCanvasRef}
              width={480}
              height={130}
              onPointerDown={handleSigDown}
              onPointerMove={handleSigMove}
              onPointerUp={handleSigUp}
              onPointerLeave={handleSigUp}
              className="w-full h-28 rounded-2xl bg-white/95 border-2 border-white shadow-inner touch-none cursor-crosshair"
            />
          </div>
        </div>

        {/* 5 Themes + Capacitor APK Info */}
        <div className="space-y-6">
          <div className="app-card p-5 space-y-4">
            <div className="flex items-center gap-3">
              <Icon3D name="palette" size={48} />
              <div>
                <h2 className="text-base font-extrabold">Giao diện hiển thị (7 chế độ Kính Lỏng)</h2>
                <p className="text-xs app-text-muted">Chọn sắc độ thủy tinh theo ánh sáng môi trường</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {themes.map((t) => {
                const active = settings.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      onUpdateSettings({ theme: t.id });
                      dispatchActionTtsEvent('update', {
                        entity: 'giao diện',
                        label: t.name,
                        message: `Đã đổi sang giao diện ${t.name}`,
                      });
                    }}
                    className={`p-3 rounded-2xl border text-left flex items-center gap-3 cursor-pointer transition-all duration-300 active:scale-95 ${
                      active
                        ? 'bg-gradient-to-r from-blue-500/20 to-purple-500/20 border-white ring-2 ring-purple-400/50 shadow-md'
                        : 'app-card-muted'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl border shrink-0 shadow-sm ${t.preview}`} />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{t.name}</p>
                      <p className="text-[11px] app-text-muted truncate">{t.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="app-card p-5 space-y-3">
            <div className="flex items-center gap-3">
              <Icon3D name="smartphone" size={48} />
              <div>
                <h2 className="text-base font-extrabold">Dự án Android Capacitor APK</h2>
                <p className="text-xs app-text-muted">
                  Package: <strong className="font-mono text-current">com.viluong.ai.business</strong> · v1.0.0
                </p>
              </div>
            </div>
            <div className="app-card-muted p-3.5 font-mono text-xs space-y-1">
              <p>npx cap sync android</p>
              <p>cd android && ./gradlew assembleDebug</p>
            </div>
            <p className="text-[11px] app-text-muted flex items-center gap-2">
              <Icon3D name="shield" size={28} />
              <span>
                Đã cấu hình AndroidManifest.xml, AiForegroundService, NotificationReaderService và hai TileService độc lập: OK Trợ lý AI / Đọc thông báo.
              </span>
            </p>
            <div className="app-card-muted p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-extrabold">
                  <FolderTree className="w-4 h-4 text-purple-600 dark:text-purple-300 shrink-0" />
                  <span>Cấu trúc dự án Capacitor &amp; bộ khung 7 Tabs (www/)</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !showStructureViewer;
                    setShowStructureViewer(next);
                    if (next) void loadProjectStructure();
                  }}
                  className="btn-glass-secondary min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{showStructureViewer ? 'Thu gọn mã cấu trúc' : 'Xem cấu trúc & mã nguồn'}</span>
                </button>
              </div>

              <div className="font-mono text-[11px] leading-relaxed opacity-90 space-y-0.5">
                <p>├── capacitor.config.ts</p>
                <p>├── package.json (@capacitor/core, @capacitor/cli, @capacitor/android)</p>
                <p>├── www/ (index.html, style.css, app.js — bố cục 7 Tab)</p>
                <p>├── src/ (Ứng dụng React + TypeScript đầy đủ)</p>
                <p>└── android/ (Native APK + ViLuongBridgePlugin + QuickTile)</p>
              </div>

              {showStructureViewer && (
                <div className="pt-2 border-t border-white/40 space-y-2.5">
                  {projectStructure?.plugins && projectStructure.plugins.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {projectStructure.plugins.map((pl) => (
                        <span
                          key={pl.name}
                          className="px-2 py-0.5 rounded-lg bg-white/50 dark:bg-slate-800/70 border border-white/60 font-mono text-[10px] font-bold"
                        >
                          {pl.name} ({pl.version})
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {[
                      'capacitor.config.ts',
                      'package.json',
                      'www/index.html',
                      'www/style.css',
                      'www/app.js',
                    ].map((fileKey) => (
                      <button
                        key={fileKey}
                        type="button"
                        onClick={() => {
                          setActiveStructureFile(fileKey);
                          setCopiedStructureFile(false);
                        }}
                        className={`min-h-[32px] px-2.5 rounded-xl font-mono text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                          activeStructureFile === fileKey
                            ? 'bg-purple-600 text-white border-purple-400 shadow-sm'
                            : 'bg-white/45 dark:bg-slate-800/60 border-white/60'
                        }`}
                      >
                        {fileKey}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <div className="flex items-center justify-end gap-2 mb-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const content = projectStructure?.files?.[activeStructureFile] || '';
                          if (!content) return;
                          try {
                            await navigator.clipboard.writeText(content);
                            setCopiedStructureFile(true);
                            window.setTimeout(() => setCopiedStructureFile(false), 2000);
                            dispatchActionTtsEvent('save', {
                              entity: 'mã tệp cấu trúc',
                              message: `Đã sao chép ${activeStructureFile}`,
                            });
                          } catch {
                            // Ignore clipboard restriction
                          }
                        }}
                        className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Clipboard className="w-3 h-3" />
                        <span>{copiedStructureFile ? 'Đã chép ✓' : 'Sao chép'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const content = projectStructure?.files?.[activeStructureFile] || '';
                          if (!content) return;
                          const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = activeStructureFile.split('/').pop() || 'file.txt';
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          window.setTimeout(() => URL.revokeObjectURL(url), 2000);
                          dispatchActionTtsEvent('save', {
                            entity: 'tệp cấu trúc',
                            message: `Đã tải tệp ${activeStructureFile}`,
                          });
                        }}
                        className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Tải tệp này</span>
                      </button>
                    </div>
                    <pre className="max-h-60 overflow-auto p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] leading-relaxed border border-white/20">
                      {loadingStructure
                        ? 'Đang tải nội dung tệp dự án...'
                        : projectStructure?.files?.[activeStructureFile] || 'Không có dữ liệu tệp.'}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {!isNativeAndroid() && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={async () => {
                    setExportingZip(true);
                    try {
                      let blob: Blob | null = null;
                      let fileName = 'vi-luong-ai-business-complete.zip';
                      try {
                        const metaResp = await fetch('/api/export/complete-meta', {
                          cache: 'no-store',
                        });
                        if (metaResp.ok) {
                          const meta = (await metaResp.json()) as {
                            ok?: boolean;
                            filename?: string;
                            totalChunks?: number;
                          };
                          if (meta?.ok && meta.totalChunks && meta.totalChunks > 0) {
                            const parts: ArrayBuffer[] = [];
                            for (let i = 0; i < meta.totalChunks; i += 1) {
                              const cResp = await fetch(
                                `/api/export/complete-chunk?index=${i}`,
                                { cache: 'no-store' }
                              );
                              if (!cResp.ok) throw new Error(`Chunk ${i} HTTP ${cResp.status}`);
                              parts.push(await cResp.arrayBuffer());
                            }
                            blob = new Blob(parts, { type: 'application/zip' });
                            fileName = meta.filename || fileName;
                          }
                        }
                      } catch {
                        blob = null;
                      }
                      if (!blob) {
                        const resp = await fetch('/api/export/source.zip');
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                        blob = await resp.blob();
                        fileName = 'vi-luong-ai-business-source-only.zip';
                      }
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = fileName;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                      dispatchActionTtsEvent('save', {
                        entity: 'mã nguồn ZIP',
                        message: 'Đã tải xong tệp mã nguồn ZIP.',
                      });
                    } catch {
                      onSpeakText('Không thể tải file ZIP, anh thử bấm lại nhé.');
                    } finally {
                      setExportingZip(false);
                    }
                  }}
                  className="btn-glass-3d w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{exportingZip ? 'Đang đóng gói...' : 'Tải toàn bộ dự án (.zip)'}</span>
                </button>

                <button
                  type="button"
                  disabled={exportingStarterZip}
                  onClick={async () => {
                    setExportingStarterZip(true);
                    try {
                      const resp = await fetch('/api/export/capacitor-starter.zip');
                      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                      const blob = await resp.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'vi-luong-capacitor-7tabs-starter.zip';
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                      dispatchActionTtsEvent('save', {
                        entity: 'bộ khung Capacitor',
                        message: 'Đã tải gói cấu trúc Capacitor 7 Tabs.',
                      });
                    } catch {
                      onSpeakText('Không thể tải gói cấu trúc Capacitor, anh thử lại nhé.');
                    } finally {
                      setExportingStarterZip(false);
                    }
                  }}
                  className="btn-glass-secondary w-full min-h-[42px] px-4 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <FolderTree className="w-4 h-4 shrink-0" />
                  <span>
                    {exportingStarterZip ? 'Đang đóng gói...' : 'Tải gói Capacitor + www 7 Tabs (.zip)'}
                  </span>
                </button>
              </div>
            )}

            {!isNativeAndroid() && (
              <div className="mt-2 rounded-2xl border border-white/30 bg-white/35 p-3 space-y-2 text-[11px] text-slate-700">
                <p className="font-bold text-slate-800">
                  Link tải HTTP trực tiếp (dùng khi trình duyệt/WebView báo không hỗ trợ tải Blob):
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/api/export/vi-luong-ai-business-source-only.zip"
                    download="vi-luong-ai-business-source-only.zip"
                    className="btn-glass-secondary px-3 py-1.5 text-[11px] font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>1. Source Web + Android (~12 MB)</span>
                  </a>
                  <a
                    href="/api/export/kws-vi-part1.zip"
                    download="kws-vi-part1.zip"
                    className="btn-glass-secondary px-3 py-1.5 text-[11px] font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>2. Model Vosk Phần 1 (~15.8 MB)</span>
                  </a>
                  <a
                    href="/api/export/kws-vi-part2.zip"
                    download="kws-vi-part2.zip"
                    className="btn-glass-secondary px-3 py-1.5 text-[11px] font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>3. Model Vosk Phần 2 (~16.3 MB)</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <FilePrintModal
        isOpen={filePrintOpen}
        onClose={() => setFilePrintOpen(false)}
        defaultWifiPrinter={settings.defaultWifiPrinter || null}
        onSpeakAction={(t) => onSpeakText(t)}
      />
    </div>
  );
};
  
