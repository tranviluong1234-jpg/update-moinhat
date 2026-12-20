import { App as CapacitorApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Clipboard } from '@capacitor/clipboard';
import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { normalizeVNPhone } from './format';
import {
  audioTaskManager,
  classifySpeechError,
  VoiceMicStage,
} from '../services/audioTaskManager';

export interface InstalledAppInfo {
  profileId?: string;
  packageName: string;
  name: string;
  isSystem: boolean;
  installed: boolean;
  selected: boolean;
  category: 'social' | 'bank' | 'system' | 'business' | 'delivery' | 'weather' | 'calendar' | 'alarm';
  iconBase64?: string;
}

export interface NativeNotificationEvent {
  uniqueKey?: string;
  notifId?: number;
  postTime?: number;
  packageName: string;
  appName: string;
  sender: string;
  message: string;
  logLine?: string;
  spokenByNative?: boolean;
}

export interface PermissionStatusesResult {
  notifications: boolean;
  notificationListener: boolean;
  postNotifications: boolean;
  microphone: boolean;
  background247: boolean;
  batteryUnrestricted: boolean;
  lockScreen: boolean;
  overlay: boolean;
  gps: boolean;
  gpsPermanentlyDenied?: boolean;
  installedApps: boolean;
  contactsAndSms: boolean;
}

export interface DefaultAssistantStatus {
  isDefault: boolean;
  roleAvailable: boolean;
  roleHeld: boolean;
  assistantSetting: string;
  voiceInteractionSetting: string;
  manufacturer: string;
  brand: string;
  model: string;
  androidVersion: string;
  sdkInt: number;
  isHonorOrHuawei: boolean;
  micGranted: boolean;
  batteryIgnored: boolean;
  overlayGranted: boolean;
  notificationListenerEnabled: boolean;
}

export interface BackgroundAssistantStatusSnapshot {
  enabled: boolean;
  assistantEnabled: boolean;
  wakeMicEnabled: boolean;
  lockScreenEnabled: boolean;
  micPaused: boolean;
  inPocketPaused: boolean;
  micPermissionGranted: boolean;
  serviceRunning: boolean;
  assistantOverlayVisible?: boolean;
  assistantBubbleSessionActive?: boolean;
  micFgsActive: boolean;
  audioRecordHealthy: boolean;
  audioRecordError: string;
  wakeLoopMonitoring: boolean;
  waitingForWakeWord: boolean;
  notificationPermissionGranted: boolean;
  notificationListenerConnected: boolean;
  customWakeWord: string;
  activeEngineMode: string;
  activeEngineDetail: string;
  kwsAvailable: boolean;
  kwsStatusReason: string;
  dspHardwareSupported: boolean;
  lastWakeTriggerAtMs: number;
  lastWakeTranscript: string;
  reason?: string;
  timestamp?: number;
  ok?: boolean;
}

export interface OfflineKwsTestResult {
  ok: boolean;
  detected?: boolean;
  audioReceived?: boolean;
  peakDb?: number;
  transcript?: string;
  code?: string;
  message: string;
  detail?: string;
}

export interface AdaptiveVoiceTransitionEntry {
  ts: number;
  mode: string;
  reason: string;
}

export interface AdaptiveVoiceDiagnosticsSnapshot {
  sdkInt: number;
  manufacturer: string;
  model: string;
  device: string;
  isHonorOrHuawei: boolean;
  recordAudioGranted: boolean;
  isDefaultAssistant: boolean;
  voiceInteractionServiceConnected: boolean;
  soundTriggerApiPresent: boolean;
  soundTriggerManagerAvailable: boolean;
  soundTriggerModulesCount: number;
  soundTriggerProbeError: string;
  captureAudioHotwordGranted: boolean;
  manageSoundTriggerGranted: boolean;
  bindHotwordDetectionServiceGranted: boolean;
  dspHardwareSupported: boolean;
  audioRecordMinBufferBytes: number;
  audioRecordProbeOk: boolean;
  audioRecordProbeError: string;
  kwsAvailable: boolean;
  kwsStatusReason: string;
  kwsEngineDetail: string;
  activeEngineMode: string;
  activeEngineDetail: string;
  backgroundToggleEnabled: boolean;
  serviceRunning: boolean;
  micFgsActive: boolean;
  inPocketPaused: boolean;
  notificationListenerConnected: boolean;
  transitionHistory: AdaptiveVoiceTransitionEntry[];
  audioRecordHealthy?: boolean;
  audioRecordError?: string;
  audioRecordReadSuccessCount?: number;
  audioRecordZeroReadCount?: number;
  audioRecordReadErrorCount?: number;
  audioRecordOpenCount?: number;
  audioRecordActiveSource?: string;
  wakeAudioRecordActive?: boolean;
  wakeLoopMonitoring?: boolean;
  wakeListeningActuallyReady?: boolean;
  offlineKwsDiagnostics?: {
    available?: boolean;
    engineDetail?: string;
    statusReason?: string;
    audioFramesFed?: number;
    recognitionResults?: number;
    wakeMatches?: number;
    feedErrors?: number;
    lastHypothesis?: string;
    lastFeedError?: string;
  };
  summaryNote: string;
  error?: string;
}

export interface ViLuongBridgePlugin {
  syncWeatherWidgetApiKey?: (options: { apiKey: string }) => Promise<{ ok: boolean }>;
  getWeatherWidgetStyle?: () => Promise<{ ok: boolean; style?: number }>;
  setWeatherWidgetStyle?: (options: { style: number }) => Promise<{ ok: boolean; style?: number; widgetCount?: number }>;
  syncWeatherWidgetReminder?: (options: { text: string }) => Promise<{ ok: boolean }>;
  requestNotificationAccess: () => Promise<{ granted: boolean; opened?: boolean }>;
  isNotificationAccessEnabled: () => Promise<{ enabled: boolean }>;
  requestPostNotificationsPermission: () => Promise<{ granted: boolean }>;
  requestLocationPermission: () => Promise<{ granted: boolean; permanentlyDenied?: boolean }>;
  openAppSettings: () => Promise<{ opened: boolean }>;
  requestContactsAndSmsPermissions: () => Promise<{ granted: boolean }>;
  upsertBusinessContact?: (options: { name: string; phone: string; address: string; androidContactId?: string }) => Promise<{ ok: boolean; action?: 'created' | 'updated'; permissionDenied?: boolean; error?: string; rawContactId?: number }>;
  pickContactPhone?: () => Promise<{
    picked: boolean;
    name?: string;
    phone?: string;
    cancelled?: boolean;
    permissionDenied?: boolean;
    error?: string;
  }>;
  getPermissionStatuses: () => Promise<PermissionStatusesResult>;
  requestOverlayPermission: () => Promise<{ granted: boolean; opened?: boolean; usedFallback?: boolean }>;
  isOverlayPermissionGranted: () => Promise<{ granted: boolean }>;
  isBatteryOptimizationIgnored: () => Promise<{ ignored: boolean }>;
  isMicrophoneGranted: () => Promise<{ granted: boolean }>;
  requestMicrophonePermission: () => Promise<{ granted: boolean }>;
  setMonitoredPackages: (options: { packages: string[] }) => Promise<{ ok: boolean; count: number }>;
  getInstalledApps: () => Promise<{ apps: InstalledAppInfo[]; profileCount?: number; profileScanNote?: string }>;
  requestIgnoreBatteryOptimization: () => Promise<{
    requested: boolean;
    opened?: boolean;
    ignored?: boolean;
    usedFallback?: boolean;
  }>;
  openBatteryOptimizationSettings: () => Promise<{
    opened: boolean;
    target?: string;
    ignored?: boolean;
  }>;
  isDeviceLocked: () => Promise<{ locked: boolean }>;
  requestBiometricUnlockForOrders: () => Promise<{ unlocked: boolean }>;
  setLockScreenAssistantConfig: (options: {
    enabled: boolean;
    assistantEnabled?: boolean;
    lockScreenEnabled?: boolean;
    wakeMicEnabled?: boolean;
    micPaused?: boolean;
    tingSoundEnabled?: boolean;
    pocketDetectionEnabled?: boolean;
    sensitivityBoost?: number;
    minNoiseDb?: number;
    silenceTimeoutMs?: number;
    customWakeWord?: string;
  }) => Promise<{
    ok: boolean;
    assistantEnabled?: boolean;
    lockScreenEnabled?: boolean;
    wakeMicEnabled?: boolean;
    micPaused?: boolean;
    tingSoundEnabled?: boolean;
    pocketDetectionEnabled?: boolean;
    inPocketPaused?: boolean;
    silenceTimeoutMs?: number;
    customWakeWord?: string;
  }>;
  getAssistantRuntimeConfig: () => Promise<{
    assistantEnabled: boolean;
    lockScreenEnabled: boolean;
    wakeMicEnabled: boolean;
    micPaused: boolean;
    tingSoundEnabled: boolean;
    pocketDetectionEnabled: boolean;
    inPocketPaused: boolean;
    proximitySupported: boolean;
    sensitivityBoost: number;
    minNoiseDb: number;
    silenceTimeoutMs: number;
    customWakeWord: string;
    serviceRunning: boolean;
  }>;
  isProximitySensorSupported: () => Promise<{
    supported: boolean;
    enabled: boolean;
    inPocket: boolean;
  }>;
  setPocketDetectionConfig: (options: { enabled: boolean }) => Promise<{
    supported: boolean;
    enabled: boolean;
    inPocket: boolean;
    message?: string;
  }>;
  getPocketDetectionState: () => Promise<{
    supported: boolean;
    enabled: boolean;
    inPocket: boolean;
  }>;
  startNativeMusicPlayback?: (options: {
    tracksJson: string;
    startIndex: number;
    volume: number;
  }) => Promise<{ ok: boolean; service?: string; error?: string }>;
  controlNativeMusicPlayback?: (options: {
    action: 'play' | 'pause' | 'next' | 'previous' | 'stop' | 'seek' | 'volume';
    positionMs?: number;
    volume?: number;
    byUser?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  getNativeMusicPlaybackState?: () => Promise<{
    active?: boolean;
    trackId?: string;
    title?: string;
    artist?: string;
    audioPreviewUrl?: string;
    playing?: boolean;
    positionMs?: number;
    index?: number;
    queueJson?: string;
    error?: string;
  }>;
  updateMediaSession: (options: {
    title: string;
    artist?: string;
    playing: boolean;
    positionMs?: number;
    durationMs?: number;
  }) => Promise<{ ok: boolean }>;
  clearMediaSession: () => Promise<{ cleared: boolean }>;
  showLockScreenOverlay: (options: { visible: boolean }) => Promise<{ shown: boolean }>;
  showFloatingBubble: (options: {
    visible?: boolean;
    label?: string;
    trigger?: string;
    remainder?: string;
  }) => Promise<{
    shown: boolean;
    sessionId?: number;
    overlayGranted?: boolean;
    permissionRequired?: boolean;
  }>;
  acknowledgeNativeVoiceCommand: (options: { sessionId: number }) => Promise<{ ok: boolean }>;
  updateFloatingBubbleState: (options: {
    sessionId?: number;
    state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
    text?: string;
  }) => Promise<{ ok: boolean }>;
  dismissFloatingBubble: (options?: { sessionId?: number }) => Promise<{ dismissed: boolean }>;
  getFloatingBubbleState: () => Promise<{
    visible: boolean;
    active: boolean;
    sessionId: number;
    state: string;
    text: string;
    overlayGranted: boolean;
    serviceRunning: boolean;
    micFgsActive: boolean;
  }>;
  openAppByPackage: (options: { packageName: string }) => Promise<{ opened: boolean; error?: string }>;
  openAppByName: (options: { appName: string }) => Promise<{ opened: boolean; error?: string; packageName?: string }>;
  setFlashlight: (options: { enabled: boolean }) => Promise<{ ok: boolean; enabled: boolean; error?: string }>;
  setRingerMode: (options: { mode: 'normal' | 'vibrate' | 'silent' }) => Promise<{ ok: boolean; mode?: string; permissionRequired?: boolean; error?: string }>;
  requestRingerPolicyAccess: () => Promise<{ opened: boolean }>;
  openWifiPanel: () => Promise<{ opened: boolean }>;
  openBluetoothSettings: () => Promise<{ opened: boolean }>;
  openSystemSettings: (options: { screen: string }) => Promise<{ opened: boolean; error?: string }>;
  getSystemVolume: (options: { stream: 'media' | 'ring' | 'notification' | 'alarm' | 'call' }) => Promise<{ ok: boolean; value?: number; index?: number; max?: number; error?: string }>;
  setSystemVolume: (options: { stream: 'media' | 'ring' | 'notification' | 'alarm' | 'call'; value: number }) => Promise<{ ok: boolean; value?: number; index?: number; max?: number; error?: string }>;
  setImmersiveVideoMode: (options: { enabled: boolean }) => Promise<{ ok: boolean; enabled?: boolean; error?: string }>;
  setVideoOrientation: (options: { mode: 'landscape' | 'auto' }) => Promise<{ ok: boolean; mode?: string; error?: string }> ;
  setMediaFullscreenActive: (options: { active: boolean }) => Promise<{ ok: boolean; active?: boolean }>;
  getVideoScreenBrightness: () => Promise<{ ok: boolean; value?: number }>;
  setVideoScreenBrightness: (options: { value: number }) => Promise<{ ok: boolean; error?: string }>;
  setDeviceAlarm: (options: { hour: number; minute: number; message?: string; dayOffset?: number; weekday?: number }) => Promise<{ ok: boolean; requested?: boolean; dayOffset?: number; dateSpecificSupported?: boolean; fallbackOpened?: boolean; error?: string }>;
  setDeviceTimer: (options: { seconds: number; message?: string }) => Promise<{ ok: boolean; requested?: boolean; fallbackOpened?: boolean; error?: string }>;
  openClockScreen: (options: { screen: 'alarms' | 'timers' | 'stopwatch' }) => Promise<{ opened: boolean }>;
  getWifiStatus: () => Promise<{ supported: boolean; enabled: boolean; state?: number; error?: string }>;
  openHomeScreen: () => Promise<{ opened: boolean; error?: string }>;
  openSmsComposer: (options: { phone: string; message: string }) => Promise<{ opened: boolean; error?: string }>;
  openZaloChat: (options: { phone: string }) => Promise<{ opened: boolean }>;
  findAndCallContact: (options: {
    query: string;
    fallbackPhone?: string;
  }) => Promise<{
    called: boolean;
    found?: boolean;
    name?: string;
    phone?: string;
    hasPermission?: boolean;
  }>;
  lookupContactPhone: (options: {
    query: string;
    fallbackPhone?: string;
  }) => Promise<{
    found: boolean;
    name: string;
    phone: string;
    hasPermission: boolean;
  }>;
  sendSms: (options: { phone: string; message: string }) => Promise<{ sent: boolean }>;
  startWakeWordService: () => Promise<{ active: boolean }>;
  stopWakeWordService: () => Promise<{ active: boolean }>;
  getBackgroundAssistantStatus: () => Promise<BackgroundAssistantStatusSnapshot>;
  setBackgroundAssistantEnabled: (options: {
    enabled: boolean;
    reason?: string;
  }) => Promise<BackgroundAssistantStatusSnapshot>;
  setNotificationReaderEnabled?: (options: { enabled: boolean }) => Promise<{ ok: boolean; enabled: boolean; assistantEnabled?: boolean }>;
  getQuickSettingsFeatureStates?: () => Promise<{ assistantEnabled: boolean; notificationReaderEnabled: boolean; notificationAccessGranted: boolean }>;
  getAdaptiveVoiceDiagnostics: () => Promise<AdaptiveVoiceDiagnosticsSnapshot>;
  testOfflineKws: () => Promise<OfflineKwsTestResult>;
  stopOfflineKwsTest: () => Promise<{ ok: boolean; stopping: boolean }>;
  setProactiveNotificationConfig: (options: { enabled: boolean; voiceEnabled: boolean; quietHoursEnabled: boolean; quietStartHour: number; quietEndHour: number }) => Promise<{ ok: boolean; enabled: boolean; voiceEnabled: boolean; quietHoursEnabled: boolean }>;
  getBluetoothStatus: () => Promise<{
    supported: boolean;
    enabled: boolean;
    permissionGranted: boolean;
    requiresConnectPermission?: boolean;
    error?: string;
  }>;
  requestEnableBluetooth: () => Promise<{
    supported: boolean;
    enabled: boolean;
    requested: boolean;
    cancelled?: boolean;
    permissionRequired?: boolean;
    error?: string;
  }>;
  getFirebaseAuthDiagnostics: () => Promise<{
    applicationId: string;
    pluginClassPresent: boolean;
    pluginRegisteredInBridge?: boolean;
    googleServicesConfigured: boolean;
    defaultWebClientIdPresent: boolean;
    firebaseAppInitialized: boolean;
    androidProjectId?: string;
  }>;
  scanBluetoothPrinters: () => Promise<{ devices: Array<{ name: string; address: string }> }>;
  printEscPos: (options: { address: string; text: string }) => Promise<{ printed: boolean }>;
  scanWifiPrinters: () => Promise<{
    supported: boolean;
    printers: Array<{ name: string; ip: string; port: number; serviceType?: string }>;
    error?: string;
  }>;
  testWifiPrinter: (options: { ip: string; port?: number }) => Promise<{
    reachable: boolean;
    latencyMs?: number;
    error?: string;
  }>;
  printOverWifi: (options: {
    ip: string;
    port?: number;
    escPosBase64?: string;
    text?: string;
    copies?: number;
  }) => Promise<{ printed: boolean; error?: string }>;
  printWithAndroidPrintManager: (options: {
    title?: string;
    html?: string;
    imageBase64?: string;
    paperSize?: string;
    orientation?: 'portrait' | 'landscape';
  }) => Promise<{ started: boolean; error?: string }>;
  saveBinaryFileToDevice: (options: {
    fileName: string;
    base64: string;
    mimeType?: string;
  }) => Promise<{ saved: boolean; path?: string; error?: string }>;
  downloadDirectMediaUrl: (options: { url: string; fileName: string }) => Promise<{ started: boolean; downloadId?: number; fileName?: string; error?: string }>;
  openAppNotificationDetails: () => Promise<{ opened: boolean }>;
  isGpsEnabled: () => Promise<{ enabled: boolean }>;
  openLocationSettings: () => Promise<{ opened: boolean }>;
  getCurrentGpsLocation: () => Promise<{
    ok: boolean;
    lat?: number;
    lon?: number;
    accuracy?: number;
    permissionDenied?: boolean;
    message?: string;
  }>;
  openGoogleMapsDirections: (options: {
    originLat?: number;
    originLon?: number;
    originQuery?: string;
    destLat?: number;
    destLon?: number;
    destQuery?: string;
    travelMode?: 'driving' | 'bike' | 'foot' | 'bicycling' | 'walking';
    url?: string;
  }) => Promise<{ opened: boolean; url?: string }>;
  openExternalUrl: (options: { url: string }) => Promise<{ opened: boolean }>;
  startNativeSpeechRecognition: () => Promise<{
    started: boolean;
    unavailable?: boolean;
    permissionDenied?: boolean;
    sessionId?: number;
    errorMessage?: string;
  }>;
  stopNativeSpeechRecognition: (options?: { sessionId?: number }) => Promise<{ stopped: boolean; staleSession?: boolean }>;
  saveSecureApiKeys: (options: { payload: string }) => Promise<{ saved: boolean; encrypted: boolean }>;
  loadSecureApiKeys: () => Promise<{ payload: string; encrypted: boolean }>;
  clearSecureApiKeys: () => Promise<{ cleared: boolean }>;
  requestAddQuickSettingsTile: () => Promise<{ requested: boolean; message?: string }>;
  replayLastNotificationTenTimes: (options?: {
    fallbackText?: string;
  }) => Promise<{ started: boolean }>;
  syncNotificationTtsConfig: (options: {
    enabled: boolean;
    volume: number;
    persona: string;
    speechRate?: number;
    shareSpeechRateWithNotifications?: boolean;
    readDuringDnd?: boolean;
    readMode?: string;
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
  }) => Promise<{ ok: boolean; volume?: number; dndActive?: boolean }>;
  getNotificationTtsConfig: () => Promise<{
    hasSavedConfig: boolean;
    volume: number;
    enabled: boolean;
    persona: string;
    speechRate: number;
    shareSpeechRateWithNotifications: boolean;
    readDuringDnd: boolean;
    readMode?: string;
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
  }>;
  getNativeTtsVoices: () => Promise<{
    ready: boolean;
    currentEngine: string;
    preferredEngine: string;
    activeVoiceName: string;
    selectedVoiceName: string;
    customPitch: number;
    effectivePitch: number;
    effectiveRate: number;
    engines: Array<{ name: string; label: string }>;
    voices: Array<{
      name: string;
      locale: string;
      quality: number;
      networkRequired: boolean;
      isVietnamese: boolean;
    }>;
  }>;
  setNativeTtsVoiceConfig: (options: {
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
  }) => Promise<{
    ok: boolean;
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
  }>;
  getRecentNativeNotifications: () => Promise<{
    items: Array<{
      uniqueKey: string;
      notifId: number;
      postTime: number;
      packageName: string;
      appName: string;
      sender: string;
      message: string;
      logLine: string;
      timestamp: number;
    }>;
  }>;
  speakNativeTts: (options: {
    text: string;
    interrupt?: boolean;
    volume?: number;
    persona?: string;
    speechRate?: number;
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
    token?: string;
  }) => Promise<{ spoken: boolean }>;
  stopNativeSpeech: () => Promise<{ stopped: boolean }>;
  stopNotificationSpeechOnly: () => Promise<{ stopped: boolean }>;
  stopAssistantSpeechOnly: () => Promise<{ stopped: boolean }>;
  setNotificationPlaybackPaused: (options: { paused: boolean }) => Promise<{ paused: boolean }>;
  setJsTtsSpeaking: (options: { speaking: boolean }) => Promise<{ ok: boolean }>;
  getAudioCoordinatorState: () => Promise<{
    audioState?: string;
    micMode: string;
    commandMicBusy: boolean;
    nativeTtsSpeaking: boolean;
    jsTtsSpeaking: boolean;
    ttsReady?: boolean;
    lastTtsError?: string;
    notificationQueueSize: number;
    assistantQueueSize: number;
    notificationListenerConnected: boolean;
  }>;
  resolveYouTubeTrack: (options: { query: string; limit?: number }) => Promise<{
    ok: boolean;
    items: Array<{
      videoId: string;
      title: string;
      artist: string;
      thumbnailUrl?: string;
      externalUrl?: string;
    }>;
    error?: string;
  }>;
  fetchPublicWebUrl?: (options: { url: string; timeoutMs?: number }) => Promise<{
    ok: boolean;
    status: number;
    finalUrl: string;
    contentType: string;
    body: string;
    error?: string;
  }>;
  openYouTubeMedia: (options: {
    videoId?: string;
    query?: string;
    url?: string;
  }) => Promise<{ opened: boolean; method?: string }>;
  isDefaultAssistant: () => Promise<DefaultAssistantStatus>;
  requestDefaultAssistantRole: () => Promise<{
    isDefault: boolean;
    opened: boolean;
    alreadyDefault?: boolean;
    cancelled?: boolean;
    usedSettingsScreen?: boolean;
  }>;
  openDefaultAssistantSettings: () => Promise<{ opened: boolean; isDefault: boolean }>;
  openHonorBackgroundSettings: () => Promise<{ opened: boolean; target?: string }>;
  openEmbeddedBrowser?: (options: {
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }) => Promise<{ opened: boolean }>;
  setEmbeddedBrowserBounds?: (options: {
    x: number;
    y: number;
    width: number;
    height: number;
    visible: boolean;
  }) => Promise<{ ok: boolean }>;
  goBackEmbeddedBrowser?: () => Promise<{ navigated: boolean }>;
  goForwardEmbeddedBrowser?: () => Promise<{ ok: boolean }>;
  reloadEmbeddedBrowser?: () => Promise<{ ok: boolean }>;
  closeEmbeddedBrowser?: () => Promise<{ closed: boolean }>;
  pauseEmbeddedBrowserMedia?: () => Promise<{ paused: boolean }>;
  openOfficialAppOrWeb?: (options: {
    packageName?: string;
    url: string;
  }) => Promise<{ opened: boolean }>;
  setSystemBarAppearance?: (options: {
    statusBarColor: string;
    navigationBarColor: string;
    darkIcons: boolean;
  }) => Promise<{ ok: boolean }>;
  addListener: (
    eventName:
      | 'nativeNotification'
      | 'nativeVoiceCommand'
      | 'floatingBubbleState'
      | 'nativeTtsState'
      | 'permissionsMayHaveChanged'
      | 'embeddedBrowserEvent'
      | 'lockScreenWake'
      | 'deviceLockState'
      | 'ambientNoiseDb'
      | 'pocketStateChanged'
      | 'mediaSessionAction'
      | 'nativeMusicState'
      | 'nativeSpeechResult'
      | 'nativeSpeechError'
      | 'nativeSpeechEnd'
      | 'nativeSpeechState'
      | 'assistantBackgroundStateChanged'
      | 'quickSettingsFeatureStateChanged',
    listenerFunc: (data: any) => void
  ) => Promise<PluginListenerHandle>;
}

const ViLuongBridge = Capacitor.isNativePlatform()
  ? registerPlugin<ViLuongBridgePlugin>('ViLuongBridge')
  : null;

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function getBridge(): ViLuongBridgePlugin | null {
  return ViLuongBridge;
}

export interface BrowserSpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
  onerror: (ev?: { error?: string; message?: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

export type SpeechRecConstructor = new () => BrowserSpeechRecLike;

export function getBrowserSpeechRecCtor(): SpeechRecConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecConstructor;
    webkitSpeechRecognition?: SpeechRecConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function mapAndroidSpeechErrorCode(code: number): string {
  switch (code) {
    case 9: // ERROR_INSUFFICIENT_PERMISSIONS
      return 'not-allowed';
    case 6: // ERROR_SPEECH_TIMEOUT
    case 7: // ERROR_NO_MATCH
      return 'no-speech';
    case 3: // ERROR_AUDIO
      return 'audio-capture';
    case 5: // ERROR_CLIENT
    case 8: // ERROR_RECOGNIZER_BUSY
      return 'aborted';
    case 12: // ERROR_LANGUAGE_NOT_SUPPORTED
    case 13: // ERROR_LANGUAGE_UNAVAILABLE
      return 'language-not-supported';
    case 1: // ERROR_NETWORK_TIMEOUT
    case 2: // ERROR_NETWORK
    case 4: // ERROR_SERVER
    case 10: // ERROR_TOO_MANY_REQUESTS
    case 11: // ERROR_SERVER_DISCONNECTED
    default:
      return 'network';
  }
}

export function createUnifiedSpeechRecCtor(): SpeechRecConstructor | null {
  if (isNativeAndroid() && ViLuongBridge?.startNativeSpeechRecognition) {
    return class NativeSpeechRecognizerWrapper implements BrowserSpeechRecLike {
      lang = 'vi-VN';
      continuous = false;
      interimResults = true;
      onresult: BrowserSpeechRecLike['onresult'] = () => {};
      onerror: BrowserSpeechRecLike['onerror'] = () => {};
      onend: BrowserSpeechRecLike['onend'] = () => {};

      private handles: PluginListenerHandle[] = [];
      private stopped = false;
      private startInFlight = false;
      private activeSessionId: number | null = null;

      async start() {
        this.stopped = false;
        this.startInFlight = true;
        this.activeSessionId = null;
        this.cleanupHandles();
        audioTaskManager.setVoiceMicStage('MIC_STARTED');
        if (!ViLuongBridge) {
          this.startInFlight = false;
          const classified = classifySpeechError({ webError: 'service-not-allowed' });
          audioTaskManager.recordSpeechError(classified);
          this.onerror({ error: classified.webError, message: classified.message });
          this.onend();
          return;
        }
        try {
          const h1 = await ViLuongBridge.addListener(
            'nativeSpeechResult',
            (data: { sessionId?: number; text?: string; isFinal?: boolean }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              const transcript = data?.text || '';
              if (!transcript) return;
              audioTaskManager.setVoiceMicStage('SPEECH_RECOGNIZED');
              this.onresult({
                resultIndex: 0,
                results: {
                  length: 1,
                  0: {
                    isFinal: Boolean(data?.isFinal),
                    0: { transcript },
                  },
                },
              });
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          const h2 = await ViLuongBridge.addListener(
            'nativeSpeechError',
            (data: { sessionId?: number; code?: number; message?: string; unavailable?: boolean }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              this.cleanupHandles();
              this.activeSessionId = null;
              const code = Number(data?.code ?? 0);
              const classified = classifySpeechError({
                androidCode: code,
                unavailable: Boolean(data?.unavailable),
                message: data?.message,
              });
              audioTaskManager.recordSpeechError(classified);
              this.onerror({
                error: classified.webError,
                message: data?.message || classified.message,
              });
              this.onend();
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            void h2.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          const h3 = await ViLuongBridge.addListener(
            'nativeSpeechEnd',
            (data: { sessionId?: number }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              this.cleanupHandles();
              this.activeSessionId = null;
              if (audioTaskManager.getVoiceMicStage() !== 'ERROR') {
                audioTaskManager.setVoiceMicStage('IDLE');
              }
              this.onend();
            }
          );
          const h4 = await ViLuongBridge.addListener(
            'nativeSpeechState',
            (data: {
              stage?: string;
              sessionId?: number;
              code?: number;
              text?: string;
              message?: string;
              unavailable?: boolean;
            }) => {
              if (this.stopped) return;
              if (
                this.activeSessionId !== null &&
                data?.sessionId != null &&
                data.sessionId !== this.activeSessionId
              ) {
                return;
              }
              const st = String(data?.stage || '').toLowerCase();
              if (st === 'mic_started' && this.activeSessionId === null && data?.sessionId != null) {
                this.activeSessionId = data.sessionId;
              }
              const stageMap: Record<string, VoiceMicStage> = {
                mic_started: 'MIC_STARTED',
                started: 'MIC_LISTENING',
                audio_received: 'MIC_AUDIO_RECEIVED',
                partial: 'SPEECH_RECOGNIZED',
                final: 'SPEECH_RECOGNIZED',
                stopped: 'IDLE',
              };
              if (st === 'error') {
                // The dedicated nativeSpeechError event (or the start() result) owns
                // error delivery. Do not record the same failure twice from diagnostics.
                return;
              }
              if (stageMap[st]) {
                audioTaskManager.setVoiceMicStage(stageMap[st]);
              }
            }
          );
          if (this.stopped) {
            void h1.remove().catch(() => {});
            void h2.remove().catch(() => {});
            void h3.remove().catch(() => {});
            void h4.remove().catch(() => {});
            this.startInFlight = false;
            return;
          }
          this.handles = [h1, h2, h3, h4];

          const res = await ViLuongBridge.startNativeSpeechRecognition();
          this.startInFlight = false;
          if (res?.sessionId != null) {
            this.activeSessionId = res.sessionId;
          }
          if (this.stopped) {
            this.cleanupHandles();
            audioTaskManager.setVoiceMicStage('IDLE');
            if (res?.started) {
              void ViLuongBridge.stopNativeSpeechRecognition?.(
                res.sessionId != null ? { sessionId: res.sessionId } : undefined
              ).catch(() => {});
            }
            return;
          }
          if (!res?.started) {
            this.cleanupHandles();
            const classified = classifySpeechError({
              unavailable: Boolean(res?.unavailable),
              webError: res?.permissionDenied
                ? 'not-allowed'
                : res?.unavailable
                  ? 'unavailable'
                  : 'service-not-allowed',
              message: res?.errorMessage,
            });
            audioTaskManager.recordSpeechError(classified);
            this.onerror({
              error: classified.webError,
              message: res?.errorMessage || classified.message,
            });
            this.onend();
          }
        } catch {
          this.startInFlight = false;
          this.cleanupHandles();
          if (!this.stopped) {
            const classified = classifySpeechError({ webError: 'service-not-allowed' });
            audioTaskManager.recordSpeechError(classified);
            this.onerror({ error: classified.webError, message: classified.message });
            this.onend();
          }
        }
      }

      stop() {
        const sessionId = this.activeSessionId;
        const shouldStopNative = this.startInFlight || sessionId !== null;
        this.stopped = true;
        this.activeSessionId = null;
        this.cleanupHandles();
        audioTaskManager.setVoiceMicStage('IDLE');
        if (shouldStopNative) {
          ViLuongBridge?.stopNativeSpeechRecognition?.(
            sessionId !== null ? { sessionId } : undefined
          ).catch(() => {});
        }
      }

      private cleanupHandles() {
        this.handles.forEach((h) => {
          void h.remove().catch(() => {});
        });
        this.handles = [];
      }
    };
  }

  return getBrowserSpeechRecCtor();
}

export async function nativeLookupContactPhone(
  query: string,
  fallbackPhone = ''
): Promise<{
  found: boolean;
  name: string;
  phone: string;
  hasPermission: boolean;
} | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.lookupContactPhone) return null;
  try {
    return await ViLuongBridge.lookupContactPhone({ query, fallbackPhone });
  } catch {
    return null;
  }
}

export async function nativePickContactPhone(): Promise<{
  picked: boolean;
  name: string;
  phone: string;
  cancelled?: boolean;
  permissionDenied?: boolean;
  error?: string;
} | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.pickContactPhone) return null;
  try {
    const result = await ViLuongBridge.pickContactPhone();
    return {
      picked: Boolean(result.picked),
      name: (result.name || '').trim(),
      phone: (result.phone || '').replace(/[^\d+]/g, ''),
      cancelled: Boolean(result.cancelled),
      permissionDenied: Boolean(result.permissionDenied),
      error: result.error || '',
    };
  } catch (error) {
    return {
      picked: false,
      name: '',
      phone: '',
      error: error instanceof Error ? error.message : 'Không mở được danh bạ thiết bị.',
    };
  }
}

export async function nativeCallPhone(phone: string, contactName = ''): Promise<boolean> {
  const cleanPhone = (phone || '').trim();
  const normalizedPhone = normalizeVNPhone(cleanPhone);
  const candidateDigits = normalizedPhone.replace(/[^\d]/g, '') || cleanPhone.replace(/[^\d]/g, '');
  const hasValidPhoneDigits = candidateDigits.length >= 8;
  const safeDialNumber = normalizedPhone || (hasValidPhoneDigits ? cleanPhone.replace(/[^\d+]/g, '') : '');

  if (isNativeAndroid() && ViLuongBridge?.findAndCallContact) {
    try {
      const lookupQuery = (contactName || '').trim() || safeDialNumber;
      if (!lookupQuery && !safeDialNumber) return false;
      const res = await ViLuongBridge.findAndCallContact({
        query: lookupQuery,
        fallbackPhone: safeDialNumber,
      });
      if (res?.called) return true;
    } catch {
      // Fallback below
    }
  }
  if (!safeDialNumber || safeDialNumber.replace(/[^\d]/g, '').length < 8) {
    return false;
  }
  const a = document.createElement('a');
  a.href = `tel:${safeDialNumber}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

export async function nativeOpenZalo(phone: string): Promise<boolean> {
  const clean = normalizeVNPhone(phone).replace(/[^\d]/g, '');
  if (!clean || clean.length < 10) return false;

  // Native Android thử mở thẳng package Zalo trước; không điều hướng WebView.
  if (isNativeAndroid() && ViLuongBridge?.openZaloChat) {
    try {
      const res = await ViLuongBridge.openZaloChat({ phone: clean });
      if (res?.opened) return true;
    } catch {
      // Tiếp tục fallback sang trình duyệt hệ thống.
    }
  }

  // Copy số để người dùng có thể dán nhanh nếu Zalo chưa cài/không nhận deep link.
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
    }
  } catch {
    // Clipboard có thể bị hệ điều hành từ chối; vẫn mở link ngoài.
  }

  const url = `https://zalo.me/${clean}`;
  return await nativeOpenExternalUrl(url);
}

export async function nativeSetFlashlight(enabled: boolean): Promise<{ ok: boolean; enabled?: boolean; permissionRequired?: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.setFlashlight) return { ok: false, error: 'Chức năng chỉ hỗ trợ trên Android.' };
  try { return await ViLuongBridge.setFlashlight({ enabled }); }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Không điều khiển được đèn pin.' }; }
}

export async function nativeSetRingerMode(mode: 'normal' | 'vibrate' | 'silent'): Promise<{ ok: boolean; mode?: string; permissionRequired?: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.setRingerMode) return { ok: false, error: 'Chức năng chỉ hỗ trợ trên Android.' };
  try { return await ViLuongBridge.setRingerMode({ mode }); }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Không đổi được chế độ chuông.' }; }
}

export async function nativeRequestRingerPolicyAccess() {
  if (!isNativeAndroid() || !ViLuongBridge?.requestRingerPolicyAccess) return false;
  try { return (await ViLuongBridge.requestRingerPolicyAccess()).opened; } catch { return false; }
}

export async function nativeOpenWifiPanel() {
  if (!isNativeAndroid() || !ViLuongBridge?.openWifiPanel) return false;
  try { return (await ViLuongBridge.openWifiPanel()).opened; } catch { return false; }
}

export async function nativeGetWifiStatus() {
  if (!isNativeAndroid() || !ViLuongBridge?.getWifiStatus) return null;
  try { return await ViLuongBridge.getWifiStatus(); } catch { return null; }
}

export async function nativeOpenHomeScreen() {
  if (!isNativeAndroid() || !ViLuongBridge?.openHomeScreen) return false;
  try { return Boolean((await ViLuongBridge.openHomeScreen()).opened); } catch { return false; }
}

export async function nativeOpenBluetoothSettings() {
  if (!isNativeAndroid() || !ViLuongBridge?.openBluetoothSettings) return false;
  try { return (await ViLuongBridge.openBluetoothSettings()).opened; } catch { return false; }
}

export async function nativeOpenSystemSettings(screen: string): Promise<{ opened: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.openSystemSettings) {
    return { opened: false, error: 'Chức năng cài đặt hệ thống chỉ hỗ trợ trên Android.' };
  }
  try { return await ViLuongBridge.openSystemSettings({ screen }); }
  catch (e) { return { opened: false, error: e instanceof Error ? e.message : 'Không mở được trang Cài đặt.' }; }
}

export async function nativeGetSystemVolume(stream: 'media' | 'ring' | 'notification' | 'alarm' | 'call') {
  if (!isNativeAndroid() || !ViLuongBridge?.getSystemVolume) return null;
  try { return await ViLuongBridge.getSystemVolume({ stream }); } catch { return null; }
}

export async function nativeSetSystemVolume(
  stream: 'media' | 'ring' | 'notification' | 'alarm' | 'call', value: number
): Promise<{ ok: boolean; value?: number; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.setSystemVolume) {
    return { ok: false, error: 'Điều khiển âm lượng hệ thống chỉ hỗ trợ trên Android.' };
  }
  try { return await ViLuongBridge.setSystemVolume({ stream, value: Math.max(0, Math.min(100, Math.round(value))) }); }
  catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Không điều chỉnh được âm lượng hệ thống.' }; }
}

export async function nativeSetDeviceAlarm(options: {
  hour: number; minute: number; message?: string; dayOffset?: number; weekday?: number;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.setDeviceAlarm) {
    return { ok: false, requested: false, error: 'Đặt báo thức cần ứng dụng Android.' };
  }
  try { return await ViLuongBridge.setDeviceAlarm(options); }
  catch (e) { return { ok: false, requested: false, error: e instanceof Error ? e.message : 'Không gửi được lệnh đặt báo thức.' }; }
}

export async function nativeSetDeviceTimer(options: { seconds: number; message?: string }) {
  if (!isNativeAndroid() || !ViLuongBridge?.setDeviceTimer) {
    return { ok: false, requested: false, error: 'Hẹn giờ cần ứng dụng Android.' };
  }
  try { return await ViLuongBridge.setDeviceTimer(options); }
  catch (e) { return { ok: false, requested: false, error: e instanceof Error ? e.message : 'Không gửi được lệnh hẹn giờ.' }; }
}

export async function nativeOpenClockScreen(screen: 'alarms' | 'timers' | 'stopwatch') {
  if (!isNativeAndroid() || !ViLuongBridge?.openClockScreen) return false;
  try { return Boolean((await ViLuongBridge.openClockScreen({ screen })).opened); } catch { return false; }
}

export async function nativeOpenSmsComposer(phone: string, message: string) {
  if (!isNativeAndroid() || !ViLuongBridge?.openSmsComposer) return { opened: false, error: 'Chức năng chỉ hỗ trợ trên Android.' };
  try { return await ViLuongBridge.openSmsComposer({ phone, message }); }
  catch (e) { return { opened: false, error: e instanceof Error ? e.message : 'Không mở được trình soạn SMS.' }; }
}

export async function nativeOpenApp(
  appName: string
): Promise<{ opened: boolean; note: string }> {
  const clean = (appName || '').trim();
  const lower = clean.toLowerCase();
  const pkgMap: Array<{ keywords: string[]; pkg: string; label: string; web: string }> = [
    { keywords: ['zalo'], pkg: 'com.zing.zalo', label: 'Zalo', web: 'https://chat.zalo.me' },
    { keywords: ['messenger'], pkg: 'com.facebook.orca', label: 'Messenger', web: 'https://www.messenger.com' },
    { keywords: ['facebook', 'fb'], pkg: 'com.facebook.katana', label: 'Facebook', web: 'https://www.facebook.com' },
    { keywords: ['youtube'], pkg: 'com.google.android.youtube', label: 'YouTube', web: 'https://www.youtube.com' },
    { keywords: ['tiktok'], pkg: 'com.ss.android.ugc.trill', label: 'TikTok', web: 'https://www.tiktok.com' },
    { keywords: ['google maps', 'maps', 'bản đồ', 'ban do'], pkg: 'com.google.android.apps.maps', label: 'Google Maps', web: 'https://maps.google.com' },
    { keywords: ['vietcombank', 'vcb'], pkg: 'com.VCB', label: 'VCB Digibank', web: 'https://vcbdigibank.vietcombank.com.vn' },
    { keywords: ['mbbank', 'mb bank'], pkg: 'com.mbmobile', label: 'MB Bank', web: 'https://mbbank.com.vn' },
    { keywords: ['techcombank', 'tcb'], pkg: 'vn.com.techcombank.bb.app', label: 'Techcombank', web: 'https://techcombank.com' },
    { keywords: ['momo'], pkg: 'com.mservice.momotransfer', label: 'MoMo', web: 'https://momo.vn' },
  ];

  const matched = pkgMap.find((m) => m.keywords.some((k) => lower.includes(k)));
  if (isNativeAndroid() && ViLuongBridge?.openAppByPackage && matched) {
    try {
      const res = await ViLuongBridge.openAppByPackage({ packageName: matched.pkg });
      if (res?.opened) {
        return { opened: true, note: `Đã mở ứng dụng ${matched.label}` };
      }
    } catch {
      // Fallback below
    }
  }

  if (isNativeAndroid() && ViLuongBridge?.openAppByName && clean) {
    try {
      const result = await ViLuongBridge.openAppByName({ appName: clean });
      if (result?.opened) return { opened: true, note: `Đã mở ứng dụng ${clean}.` };
      if (result?.error) return { opened: false, note: `Không mở được ${clean}: ${result.error}` };
    } catch (e) {
      return { opened: false, note: `Không mở được ${clean}: ${e instanceof Error ? e.message : 'Android từ chối thao tác.'}` };
    }
  }
  if (matched) {
    await nativeOpenExternalUrl(matched.web);
    return { opened: true, note: `Đang mở ${matched.label}` };
  }
  return { opened: false, note: `Chưa tìm thấy ứng dụng "${clean}" trên thiết bị.` };
}

export async function nativeGetCurrentGpsLocation(): Promise<{
  ok: boolean;
  lat?: number;
  lon?: number;
  accuracy?: number;
  permissionDenied?: boolean;
  message?: string;
} | null> {
  if (!ViLuongBridge?.getCurrentGpsLocation) return null;
  try {
    return await ViLuongBridge.getCurrentGpsLocation();
  } catch {
    return null;
  }
}

export async function nativeGetCurrentGps(): Promise<{
  ok: boolean;
  lat?: number;
  lon?: number;
  accuracy?: number;
  permissionDenied?: boolean;
  gpsDisabled?: boolean;
  message?: string;
}> {
  if (isNativeAndroid()) {
    const enabled = await nativeIsGpsEnabled();
    if (enabled === false) {
      return {
        ok: false,
        gpsDisabled: true,
        message: 'GPS / Vị trí trên điện thoại đang tắt. Anh vui lòng bật Vị trí để định vị.',
      };
    }

    try {
      const perms = await Geolocation.checkPermissions();
      if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
        const req = await Geolocation.requestPermissions();
        if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
          return {
            ok: false,
            permissionDenied: true,
            message: 'Chưa cấp quyền Vị trí (GPS) cho ứng dụng.',
          };
        }
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 15000,
      });
      if (pos?.coords) {
        return {
          ok: true,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
      }
    } catch {
      // Fallback to native Android LocationManager plugin
    }

    const nativeLoc = await nativeGetCurrentGpsLocation();
    if (nativeLoc) return nativeLoc;
  }

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            ok: true,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          });
        },
        (err) => {
          resolve({
            ok: false,
            permissionDenied: err.code === 1,
            message:
              err.code === 1
                ? 'Trình duyệt hoặc máy chưa cấp quyền Vị trí (GPS).'
                : 'Không bắt được tín hiệu GPS lúc này.',
          });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
      );
    });
  }

  return { ok: false, message: 'Thiết bị không hỗ trợ định vị GPS.' };
}

export async function nativeIsGpsEnabled(): Promise<boolean | null> {
  if (!ViLuongBridge?.isGpsEnabled) return null;
  try {
    const res = await ViLuongBridge.isGpsEnabled();
    return Boolean(res?.enabled);
  } catch {
    return null;
  }
}

export async function nativeOpenLocationSettings(): Promise<boolean> {
  if (!ViLuongBridge?.openLocationSettings) return false;
  try {
    const res = await ViLuongBridge.openLocationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function nativeOpenAppSettings(): Promise<boolean> {
  if (!ViLuongBridge?.openAppSettings) return false;
  try {
    const res = await ViLuongBridge.openAppSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export interface OpenGoogleMapsOptions {
  origin?: string;
  originLat?: number;
  originLon?: number;
  destination?: string;
  destLat?: number;
  destLon?: number;
  destQuery?: string;
  travelMode?: 'driving' | 'bike' | 'foot' | 'bicycling' | 'walking';
}

export function buildGoogleMapsDirectionsUrl(options: OpenGoogleMapsOptions): string {
  const rawDestText = (options.destination || options.destQuery || '').trim();
  const dest =
    options.destLat != null && options.destLon != null
      ? `${options.destLat},${options.destLon}`
      : encodeURIComponent(rawDestText);
  const rawOriginText = (options.origin || '').trim();
  const origin =
    options.originLat != null && options.originLon != null
      ? `&origin=${options.originLat},${options.originLon}`
      : rawOriginText
        ? `&origin=${encodeURIComponent(rawOriginText)}`
        : '';
  const mode =
    options.travelMode === 'bike' || options.travelMode === 'bicycling'
      ? 'bicycling'
      : options.travelMode === 'foot' || options.travelMode === 'walking'
        ? 'walking'
        : 'driving';
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${dest}&travelmode=${mode}`;
}

export interface OpenGoogleMapsResult {
  opened: boolean;
  copied: boolean;
  url: string;
  method?: 'app' | 'browser' | 'location' | 'clipboard';
  message: string;
}

export async function openGoogleMaps(
  options: OpenGoogleMapsOptions
): Promise<OpenGoogleMapsResult> {
  const url = buildGoogleMapsDirectionsUrl(options);
  const destMissing =
    options.destLat == null &&
    options.destLon == null &&
    !(options.destination || options.destQuery || '').trim();

  if (destMissing) {
    return {
      opened: false,
      copied: false,
      url,
      message: 'Chưa có địa chỉ khách hàng để chỉ đường.',
    };
  }

  // 1. Try @capacitor/app openUrl if available at runtime, plus native Google Maps Android Intent
  try {
    const capAppAny = CapacitorApp as unknown as {
      openUrl?: (opts: { url: string }) => Promise<{ completed?: boolean } | void>;
    };
    if (typeof capAppAny?.openUrl === 'function') {
      await capAppAny.openUrl({ url });
      return {
        opened: true,
        copied: false,
        url,
        method: 'app',
        message: 'Đang mở chỉ đường trong Google Maps...',
      };
    }
  } catch {
    // Continue to native Intent / Browser
  }

  if (isNativeAndroid() && ViLuongBridge?.openGoogleMapsDirections) {
    try {
      const res = await ViLuongBridge.openGoogleMapsDirections({
        originLat: options.originLat,
        originLon: options.originLon,
        originQuery: options.origin,
        destLat: options.destLat,
        destLon: options.destLon,
        destQuery: options.destination || options.destQuery,
        travelMode: options.travelMode || 'driving',
        url,
      });
      if (res?.opened) {
        return {
          opened: true,
          copied: false,
          url,
          method: 'app',
          message: 'Đang mở chỉ đường trong Google Maps...',
        };
      }
    } catch {
      // Continue to Browser.open
    }
  }

  // 2. Try @capacitor/browser
  try {
    await Browser.open({ url });
    return {
      opened: true,
      copied: false,
      url,
      method: 'browser',
      message: 'Đang mở chỉ đường Google Maps trong trình duyệt...',
    };
  } catch {
    // Continue to location.href
  }

  // 3. Fallback location.href (no window.open)
  try {
    if (typeof window !== 'undefined' && window.location) {
      window.location.href = url;
      return {
        opened: true,
        copied: false,
        url,
        method: 'location',
        message: 'Đang chuyển tới Google Maps...',
      };
    }
  } catch {
    // Continue to Clipboard fallback
  }

  // 4. All open attempts failed -> copy URL to clipboard + notify
  let copied = false;
  try {
    await Clipboard.write({ string: url });
    copied = true;
  } catch {
    try {
      await navigator.clipboard?.writeText(url);
      copied = true;
    } catch {
      copied = false;
    }
  }

  return {
    opened: false,
    copied,
    url,
    method: 'clipboard',
    message: copied
      ? 'Không mở được Google Maps trực tiếp — đã sao chép link chỉ đường vào bộ nhớ tạm để anh dán mở.'
      : 'Không thể mở Google Maps lúc này. Anh kiểm tra trình duyệt hoặc cài đặt ứng dụng Google Maps.',
  };
}

export async function nativeOpenGoogleMapsDirections(options: {
  originLat?: number;
  originLon?: number;
  originQuery?: string;
  destLat?: number;
  destLon?: number;
  destQuery?: string;
  travelMode?: 'driving' | 'bike' | 'foot';
}): Promise<boolean> {
  const res = await openGoogleMaps(options);
  return res.opened;
}

export async function nativeOpenExternalUrl(url: string): Promise<boolean> {
  const safe = (url || '').trim();
  if (!safe.startsWith('https://') && !safe.startsWith('http://')) return false;
  if (isNativeAndroid() && ViLuongBridge?.openExternalUrl) {
    try {
      const res = await ViLuongBridge.openExternalUrl({ url: safe });
      if (res?.opened) return true;
    } catch {
      // Fallback below
    }
  }
  try {
    await Browser.open({ url: safe });
    return true;
  } catch {
    if (typeof window !== 'undefined') {
      window.location.href = safe;
      return true;
    }
    return false;
  }
}

export async function nativeSetMonitoredPackages(packages: string[]): Promise<void> {
  if (!ViLuongBridge?.setMonitoredPackages) return;
  try {
    await ViLuongBridge.setMonitoredPackages({ packages });
  } catch {
    // Ignore on preview/older native shells
  }
}

export async function nativeReplayLastNotificationTenTimes(
  fallbackText?: string
): Promise<boolean> {
  if (!ViLuongBridge?.replayLastNotificationTenTimes) return false;
  try {
    const res = await ViLuongBridge.replayLastNotificationTenTimes({ fallbackText });
    return Boolean(res?.started);
  } catch {
    return false;
  }
}

export async function nativeSyncNotificationTtsConfig(options: {
  enabled: boolean;
  volume: number;
  persona: string;
  speechRate?: number;
  shareSpeechRateWithNotifications?: boolean;
  readDuringDnd?: boolean;
  readMode?: string;
  customPitch?: number;
  nativeVoiceName?: string;
  ttsEngine?: string;
}): Promise<{ ok: boolean; volume?: number; dndActive?: boolean } | null> {
  if (!ViLuongBridge?.syncNotificationTtsConfig) return null;
  try {
    return await ViLuongBridge.syncNotificationTtsConfig(options);
  } catch {
    return null;
  }
}

export async function nativeGetNotificationTtsConfig(): Promise<{
  hasSavedConfig: boolean;
  volume: number;
  enabled: boolean;
  persona: string;
  speechRate: number;
  shareSpeechRateWithNotifications: boolean;
  readDuringDnd: boolean;
  readMode?: string;
  customPitch?: number;
  nativeVoiceName?: string;
  ttsEngine?: string;
} | null> {
  if (!ViLuongBridge?.getNotificationTtsConfig) return null;
  try {
    return await ViLuongBridge.getNotificationTtsConfig();
  } catch {
    return null;
  }
}

export async function nativeGetNativeTtsVoices() {
  if (!isNativeAndroid() || !ViLuongBridge?.getNativeTtsVoices) return null;
  try {
    return await ViLuongBridge.getNativeTtsVoices();
  } catch {
    return null;
  }
}

export async function nativeSetNativeTtsVoiceConfig(options: {
  customPitch?: number;
  nativeVoiceName?: string;
  ttsEngine?: string;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.setNativeTtsVoiceConfig) return null;
  try {
    return await ViLuongBridge.setNativeTtsVoiceConfig(options);
  } catch {
    return null;
  }
}

export async function nativeGetBluetoothStatus(): Promise<{
  supported: boolean;
  enabled: boolean;
  permissionGranted: boolean;
  requiresConnectPermission?: boolean;
  error?: string;
} | null> {
  if (!ViLuongBridge?.getBluetoothStatus) return null;
  try {
    return await ViLuongBridge.getBluetoothStatus();
  } catch {
    return null;
  }
}

export async function nativeRequestEnableBluetooth(): Promise<{
  supported: boolean;
  enabled: boolean;
  requested: boolean;
  cancelled?: boolean;
  permissionRequired?: boolean;
  error?: string;
} | null> {
  if (!ViLuongBridge?.requestEnableBluetooth) return null;
  try {
    return await ViLuongBridge.requestEnableBluetooth();
  } catch (err) {
    return {
      supported: true,
      enabled: false,
      requested: false,
      error: err instanceof Error ? err.message : 'Không yêu cầu được bật Bluetooth',
    };
  }
}

export async function nativeGetFirebaseAuthDiagnostics() {
  if (!ViLuongBridge?.getFirebaseAuthDiagnostics) return null;
  try {
    return await ViLuongBridge.getFirebaseAuthDiagnostics();
  } catch {
    return null;
  }
}

export async function nativeGetRecentNativeNotifications() {
  if (!ViLuongBridge?.getRecentNativeNotifications) return [];
  try {
    const res = await ViLuongBridge.getRecentNativeNotifications();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export async function nativeSpeakNativeTts(
  text: string,
  interrupt = true,
  options?: {
    volume?: number;
    persona?: string;
    speechRate?: number;
    customPitch?: number;
    nativeVoiceName?: string;
    ttsEngine?: string;
    token?: string;
  }
): Promise<boolean> {
  if (!ViLuongBridge?.speakNativeTts) return false;
  try {
    const res = await ViLuongBridge.speakNativeTts({
      text,
      interrupt,
      volume: options?.volume,
      persona: options?.persona,
      speechRate: options?.speechRate,
      customPitch: options?.customPitch,
      nativeVoiceName: options?.nativeVoiceName,
      ttsEngine: options?.ttsEngine,
      token: options?.token,
    });
    return Boolean(res?.spoken);
  } catch {
    return false;
  }
}

export async function nativeStopNativeSpeech(): Promise<void> {
  if (!ViLuongBridge?.stopNativeSpeech) return;
  try {
    await ViLuongBridge.stopNativeSpeech();
  } catch {
    // Ignore on web preview
  }
}

export function nativeSetJsTtsSpeaking(speaking: boolean): void {
  if (!ViLuongBridge?.setJsTtsSpeaking) return;
  void ViLuongBridge.setJsTtsSpeaking({ speaking }).catch(() => {});
}

export async function nativeGetAudioCoordinatorState() {
  if (!ViLuongBridge?.getAudioCoordinatorState) return null;
  try {
    return await ViLuongBridge.getAudioCoordinatorState();
  } catch {
    return null;
  }
}

export async function nativeGetDefaultAssistantStatus(): Promise<DefaultAssistantStatus | null> {
  if (!ViLuongBridge?.isDefaultAssistant) return null;
  try {
    return await ViLuongBridge.isDefaultAssistant();
  } catch {
    return null;
  }
}

export async function nativeRequestDefaultAssistantRole(): Promise<{
  isDefault: boolean;
  opened: boolean;
  alreadyDefault?: boolean;
  cancelled?: boolean;
  usedSettingsScreen?: boolean;
} | null> {
  if (!ViLuongBridge?.requestDefaultAssistantRole) return null;
  try {
    return await ViLuongBridge.requestDefaultAssistantRole();
  } catch {
    return null;
  }
}

export async function nativeOpenDefaultAssistantSettings(): Promise<{
  opened: boolean;
  isDefault: boolean;
} | null> {
  if (!ViLuongBridge?.openDefaultAssistantSettings) return null;
  try {
    return await ViLuongBridge.openDefaultAssistantSettings();
  } catch {
    return null;
  }
}

export async function nativeOpenHonorBackgroundSettings(): Promise<{
  opened: boolean;
  target?: string;
} | null> {
  if (!ViLuongBridge?.openHonorBackgroundSettings) return null;
  try {
    return await ViLuongBridge.openHonorBackgroundSettings();
  } catch {
    return null;
  }
}

export async function nativeOpenBatteryOptimizationSettings(): Promise<{
  opened: boolean;
  target?: string;
  ignored?: boolean;
} | null> {
  if (!ViLuongBridge?.openBatteryOptimizationSettings) return null;
  try {
    return await ViLuongBridge.openBatteryOptimizationSettings();
  } catch {
    return null;
  }
}

export function nativeUpdateFloatingBubbleState(
  state: 'idle' | 'listening' | 'thinking' | 'speaking' | 'error',
  text = '',
  sessionId?: number
): void {
  if (!isNativeAndroid() || !ViLuongBridge?.updateFloatingBubbleState) return;
  void ViLuongBridge.updateFloatingBubbleState({ state, text, sessionId }).catch(() => {});
}

export function nativeAcknowledgeVoiceCommand(sessionId: number): void {
  if (!isNativeAndroid() || !ViLuongBridge?.acknowledgeNativeVoiceCommand) return;
  void ViLuongBridge.acknowledgeNativeVoiceCommand({ sessionId }).catch(() => {});
}

export function nativeDismissFloatingBubble(sessionId?: number): void {
  if (!isNativeAndroid() || !ViLuongBridge?.dismissFloatingBubble) return;
  void ViLuongBridge.dismissFloatingBubble(sessionId != null ? { sessionId } : {}).catch(() => {});
}

export async function nativeStopNotificationSpeechOnly(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.stopNotificationSpeechOnly) return;
  try {
    await ViLuongBridge.stopNotificationSpeechOnly();
  } catch {
    // Ignore
  }
}

export async function nativeStopAssistantSpeechOnly(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.stopAssistantSpeechOnly) return;
  try {
    await ViLuongBridge.stopAssistantSpeechOnly();
  } catch {
    // Ignore
  }
}

export async function nativeSetNotificationPlaybackPaused(paused: boolean): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setNotificationPlaybackPaused) return;
  try {
    await ViLuongBridge.setNotificationPlaybackPaused({ paused });
  } catch {
    // Ignore
  }
}

export interface EmbeddedBrowserEventPayload {
  event:
    | 'started'
    | 'finished'
    | 'progress'
    | 'title'
    | 'shown'
    | 'error'
    | 'ssl_error'
    | 'blocked_or_captcha'
    | 'login_required'
    | 'app_link'
    | 'fullscreen_enter'
    | 'fullscreen_exit'
    | 'scroll'
    | 'tab_swipe';
  url?: string;
  title?: string;
  progress?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  visible?: boolean;
  errorCode?: number;
  description?: string;
  packageHint?: string;
  direction?: 'next' | 'previous';
}

export function supportsNativeEmbeddedBrowser(): boolean {
  return isNativeAndroid() && Boolean(ViLuongBridge?.openEmbeddedBrowser);
}

export async function nativeOpenEmbeddedBrowser(options: {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}): Promise<boolean> {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.openEmbeddedBrowser) return false;
  try {
    const res = await ViLuongBridge.openEmbeddedBrowser(options);
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function nativeSetEmbeddedBrowserBounds(options: {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.setEmbeddedBrowserBounds) return;
  void ViLuongBridge.setEmbeddedBrowserBounds(options).catch(() => {});
}

export async function nativeGoBackEmbeddedBrowser(): Promise<boolean> {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.goBackEmbeddedBrowser) return false;
  try {
    const res = await ViLuongBridge.goBackEmbeddedBrowser();
    return Boolean(res?.navigated);
  } catch {
    return false;
  }
}

export function nativeGoForwardEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.goForwardEmbeddedBrowser) return;
  void ViLuongBridge.goForwardEmbeddedBrowser().catch(() => {});
}

export function nativeReloadEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.reloadEmbeddedBrowser) return;
  void ViLuongBridge.reloadEmbeddedBrowser().catch(() => {});
}

export function nativeCloseEmbeddedBrowser(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.closeEmbeddedBrowser) return;
  void ViLuongBridge.closeEmbeddedBrowser().catch(() => {});
}

export function nativePauseEmbeddedBrowserMedia(): void {
  if (!supportsNativeEmbeddedBrowser() || !ViLuongBridge?.pauseEmbeddedBrowserMedia) return;
  void ViLuongBridge.pauseEmbeddedBrowserMedia().catch(() => {});
}

export async function nativeOpenOfficialAppOrWeb(
  url: string,
  packageName?: string
): Promise<boolean> {
  const safe = (url || '').trim();
  if (!safe.startsWith('https://') && !safe.startsWith('http://')) return false;
  if (isNativeAndroid() && ViLuongBridge?.openOfficialAppOrWeb) {
    try {
      const res = await ViLuongBridge.openOfficialAppOrWeb({ packageName, url: safe });
      if (res?.opened) return true;
    } catch {
      // Fallback below
    }
  }
  return nativeOpenExternalUrl(safe);
}

export async function nativeResolveYouTubeTrack(
  query: string,
  limit = 5
): Promise<{
  ok: boolean;
  items: Array<{
    videoId: string;
    title: string;
    artist: string;
    thumbnailUrl?: string;
    externalUrl?: string;
  }>;
  error?: string;
}> {
  const clean = (query || '').trim();
  if (!clean || !isNativeAndroid() || !ViLuongBridge?.resolveYouTubeTrack) {
    return { ok: false, items: [] };
  }
  try {
    const res = await ViLuongBridge.resolveYouTubeTrack({ query: clean, limit });
    return {
      ok: Boolean(res?.ok),
      items: Array.isArray(res?.items) ? res.items : [],
      error: res?.error,
    };
  } catch {
    return { ok: false, items: [] };
  }
}

export async function nativeFetchPublicWebUrl(
  url: string,
  timeoutMs = 8000
): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  error?: string;
}> {
  const safe = (url || '').trim();
  if (!safe.startsWith('https://') && !safe.startsWith('http://')) {
    return {
      ok: false,
      status: 0,
      finalUrl: safe,
      contentType: '',
      body: '',
      error: 'URL không hợp lệ.',
    };
  }
  if (!isNativeAndroid() || !ViLuongBridge?.fetchPublicWebUrl) {
    return {
      ok: false,
      status: 0,
      finalUrl: safe,
      contentType: '',
      body: '',
      error: 'Cầu nối mạng native chưa sẵn sàng.',
    };
  }
  try {
    const res = await ViLuongBridge.fetchPublicWebUrl({ url: safe, timeoutMs });
    return {
      ok: Boolean(res?.ok),
      status: Number(res?.status || 0),
      finalUrl: String(res?.finalUrl || safe),
      contentType: String(res?.contentType || ''),
      body: String(res?.body || ''),
      error: res?.error,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: safe,
      contentType: '',
      body: '',
      error: err instanceof Error ? err.message : 'Lỗi gọi cầu nối mạng native.',
    };
  }
}

export async function nativeOpenYouTubeMedia(options: {
  videoId?: string;
  query?: string;
  url?: string;
}): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.openYouTubeMedia) {
    return false;
  }
  try {
    const res = await ViLuongBridge.openYouTubeMedia(options);
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function getSystemBarPaletteForTheme(theme?: string): {
  statusBarColor: string;
  navigationBarColor: string;
  darkIcons: boolean;
} {
  switch (theme) {
    case 'cobalt':
    case 'frosted':
    case 'metallic-cobalt':
      return {
        statusBarColor: theme === 'metallic-cobalt' ? '#071A4A' : '#1E1B4B',
        navigationBarColor: theme === 'metallic-cobalt' ? '#031337' : '#0F172A',
        darkIcons: false,
      };
    case 'white':
      return {
        statusBarColor: '#F3E8FF',
        navigationBarColor: '#FFFFFF',
        darkIcons: true,
      };
    case 'slate-glass':
      return {
        statusBarColor: '#6F859B',
        navigationBarColor: '#7B92A8',
        darkIcons: false,
      };
    case 'sky':
      return {
        statusBarColor: '#DDD6FE',
        navigationBarColor: '#F8FAFC',
        darkIcons: true,
      };
    case 'liquid':
    default:
      return {
        statusBarColor: '#EDE9FE',
        navigationBarColor: '#F0F9FF',
        darkIcons: true,
      };
  }
}

export function nativeSyncSystemBarTheme(theme?: string): void {
  const palette = getSystemBarPaletteForTheme(theme);
  if (typeof document !== 'undefined') {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', palette.statusBarColor);
  }
  if (!isNativeAndroid() || !ViLuongBridge?.setSystemBarAppearance) {
    return;
  }
  void ViLuongBridge.setSystemBarAppearance(palette).catch(() => {});
}

export async function nativeGetAssistantRuntimeConfig() {
  if (!isNativeAndroid() || !ViLuongBridge?.getAssistantRuntimeConfig) return null;
  try {
    return await ViLuongBridge.getAssistantRuntimeConfig();
  } catch {
    return null;
  }
}

export async function nativeSetAssistantSwitchConfig(options: {
  assistantEnabled: boolean;
  lockScreenEnabled: boolean;
  wakeMicEnabled: boolean;
  micPaused: boolean;
  tingSoundEnabled: boolean;
  pocketDetectionEnabled: boolean;
  sensitivityBoost?: number;
  minNoiseDb?: number;
  silenceTimeoutMs?: number;
  customWakeWord?: string;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.setLockScreenAssistantConfig) return null;
  try {
    return await ViLuongBridge.setLockScreenAssistantConfig({
      enabled: options.lockScreenEnabled,
      ...options,
    });
  } catch {
    return null;
  }
}

export async function nativeGetPocketDetectionState() {
  if (!isNativeAndroid() || !ViLuongBridge?.getPocketDetectionState) {
    return { supported: false, enabled: false, inPocket: false };
  }
  try {
    return await ViLuongBridge.getPocketDetectionState();
  } catch {
    return { supported: false, enabled: false, inPocket: false };
  }
}

export async function nativeSetPocketDetectionConfig(enabled: boolean) {
  if (!isNativeAndroid() || !ViLuongBridge?.setPocketDetectionConfig) {
    return {
      supported: false,
      enabled: false,
      inPocket: false,
      message: 'Cảm biến tiệm cận chỉ hoạt động trên thiết bị Android thật có cài APK.',
    };
  }
  try {
    return await ViLuongBridge.setPocketDetectionConfig({ enabled });
  } catch {
    return { supported: false, enabled: false, inPocket: false };
  }
}

export interface NativeMusicPlaybackSnapshot {
  active?: boolean;
  trackId?: string;
  title?: string;
  artist?: string;
  audioPreviewUrl?: string;
  playing?: boolean;
  loading?: boolean;
  positionMs?: number;
  durationMs?: number;
  index?: number;
  queueJson?: string;
  byUser?: boolean;
  error?: string;
}

export async function nativeStartMusicPlayback(options: {
  tracks: Array<{ id: string; title: string; artist: string; audioPreviewUrl: string; durationSec?: number }>;
  startIndex: number;
  volume: number;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isNativeAndroid() || !ViLuongBridge?.startNativeMusicPlayback) return { ok: false, error: 'Native player chỉ có trên Android.' };
  try {
    const res = await ViLuongBridge.startNativeMusicPlayback({
      tracksJson: JSON.stringify(options.tracks),
      startIndex: options.startIndex,
      volume: options.volume,
    });
    return { ok: Boolean(res?.ok), error: res?.error };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Không khởi chạy được Native Music Player.' };
  }
}

export async function nativeControlMusicPlayback(
  action: 'play' | 'pause' | 'next' | 'previous' | 'stop' | 'seek' | 'volume',
  options: { positionMs?: number; volume?: number; byUser?: boolean } = {}
): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.controlNativeMusicPlayback) return false;
  try {
    const result = await ViLuongBridge.controlNativeMusicPlayback({ action, ...options });
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}

export async function nativeGetMusicPlaybackState(): Promise<NativeMusicPlaybackSnapshot | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getNativeMusicPlaybackState) return null;
  try {
    return await ViLuongBridge.getNativeMusicPlaybackState();
  } catch {
    return null;
  }
}

export function nativeUpdateMediaSession(options: {
  title: string;
  artist?: string;
  playing: boolean;
  positionMs?: number;
  durationMs?: number;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.updateMediaSession) return;
  void ViLuongBridge.updateMediaSession(options).catch(() => {});
}

export function nativeClearMediaSession() {
  if (!isNativeAndroid() || !ViLuongBridge?.clearMediaSession) return;
  void ViLuongBridge.clearMediaSession().catch(() => {});
}

export async function nativeScanWifiPrinters() {
  if (!isNativeAndroid() || !ViLuongBridge?.scanWifiPrinters) {
    return {
      supported: false,
      printers: [] as Array<{ name: string; ip: string; port: number; serviceType?: string }>,
      error: 'Quét mDNS Wi-Fi hoạt động trong APK Android; trên trình duyệt bạn có thể nhập IP trực tiếp hoặc in qua trình duyệt.',
    };
  }
  try {
    return await ViLuongBridge.scanWifiPrinters();
  } catch (err) {
    return {
      supported: false,
      printers: [],
      error: err instanceof Error ? err.message : 'Lỗi quét máy in Wi-Fi.',
    };
  }
}

export async function nativeTestWifiPrinter(ip: string, port = 9100) {
  if (!isNativeAndroid() || !ViLuongBridge?.testWifiPrinter) {
    return {
      reachable: false,
      error: 'Kiểm tra kết nối TCP máy in Wi-Fi trực tiếp chỉ khả dụng trên APK Android.',
    };
  }
  try {
    return await ViLuongBridge.testWifiPrinter({ ip, port });
  } catch (err) {
    return {
      reachable: false,
      error: err instanceof Error ? err.message : 'Không kiểm tra được kết nối máy in Wi-Fi.',
    };
  }
}

export async function nativePrintOverWifi(options: {
  ip: string;
  port?: number;
  escPosBase64?: string;
  text?: string;
  copies?: number;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.printOverWifi) {
    return {
      printed: false,
      error: 'In RAW TCP qua IP máy in Wi-Fi chỉ hoạt động trong APK Android.',
    };
  }
  try {
    return await ViLuongBridge.printOverWifi(options);
  } catch (err) {
    return {
      printed: false,
      error: err instanceof Error ? err.message : 'Lỗi gửi lệnh in tới máy in Wi-Fi.',
    };
  }
}

export async function nativePrintWithAndroidPrintManager(options: {
  title?: string;
  html?: string;
  imageBase64?: string;
  paperSize?: string;
  orientation?: 'portrait' | 'landscape';
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.printWithAndroidPrintManager) {
    return {
      started: false,
      error: 'Android PrintManager chỉ khả dụng trong APK Android.',
    };
  }
  try {
    return await ViLuongBridge.printWithAndroidPrintManager(options);
  } catch (err) {
    return {
      started: false,
      error: err instanceof Error ? err.message : 'Không mở được trình in hệ thống Android.',
    };
  }
}

export async function nativeSaveBinaryFileToDevice(options: {
  fileName: string;
  base64: string;
  mimeType?: string;
}) {
  if (!isNativeAndroid() || !ViLuongBridge?.saveBinaryFileToDevice) {
    return { saved: false, error: 'Chưa kết nối cầu nối lưu file Android.' };
  }
  try {
    return await ViLuongBridge.saveBinaryFileToDevice(options);
  } catch (err) {
    return {
      saved: false,
      error: err instanceof Error ? err.message : 'Không thể lưu file vào máy.',
    };
  }
}

export async function nativeSetMediaFullscreenActive(active: boolean): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setMediaFullscreenActive) return;
  try { await ViLuongBridge.setMediaFullscreenActive({ active }); } catch { /* React overlay still covers in-app controls */ }
}

export async function nativeGetVideoScreenBrightness(): Promise<number | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getVideoScreenBrightness) return null;
  try { const result = await ViLuongBridge.getVideoScreenBrightness(); return result.ok && Number.isFinite(result.value) ? Math.max(1, Math.min(100, Number(result.value))) : null; } catch { return null; }
}

export async function nativeSetVideoScreenBrightness(value: number): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setVideoScreenBrightness) return;
  try { await ViLuongBridge.setVideoScreenBrightness({ value: Math.round(value) }); } catch { /* CSS brightness remains as a web fallback */ }
}

export async function nativeSetImmersiveVideoMode(enabled: boolean): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setImmersiveVideoMode) return;
  try { await ViLuongBridge.setImmersiveVideoMode({ enabled }); } catch { /* browser fullscreen still works */ }
}

export async function nativeSetVideoOrientation(mode: 'landscape' | 'auto'): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.setVideoOrientation) return;
  try { await ViLuongBridge.setVideoOrientation({ mode }); } catch { /* screen.orientation remains the web fallback */ }
}

export async function nativeDownloadDirectMediaUrl(options: { url: string; fileName: string }) {
  if (!isNativeAndroid() || !ViLuongBridge?.downloadDirectMediaUrl) {
    return { started: false, error: 'Tải media trực tiếp chỉ khả dụng trong APK Android.' };
  }
  try {
    return await ViLuongBridge.downloadDirectMediaUrl(options);
  } catch (error) {
    return { started: false, error: error instanceof Error ? error.message : 'Không thể bắt đầu tải media.' };
  }
}

export async function nativeGetBackgroundAssistantStatus(): Promise<BackgroundAssistantStatusSnapshot | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getBackgroundAssistantStatus) return null;
  try {
    return await ViLuongBridge.getBackgroundAssistantStatus();
  } catch {
    return null;
  }
}

export async function nativeSetBackgroundAssistantEnabled(
  enabled: boolean,
  reason = 'ui_toggle'
): Promise<BackgroundAssistantStatusSnapshot | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.setBackgroundAssistantEnabled) return null;
  try {
    return await ViLuongBridge.setBackgroundAssistantEnabled({ enabled, reason });
  } catch {
    return null;
  }
}

export async function nativeGetAdaptiveVoiceDiagnostics(): Promise<AdaptiveVoiceDiagnosticsSnapshot | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.getAdaptiveVoiceDiagnostics) return null;
  try {
    return await ViLuongBridge.getAdaptiveVoiceDiagnostics();
  } catch {
    return null;
  }
}

export async function nativeTestOfflineKws(): Promise<OfflineKwsTestResult> {
  if (!isNativeAndroid() || !ViLuongBridge?.testOfflineKws) {
    return { ok: false, code: 'NOT_NATIVE', message: 'Bài nghe thử Vosk chỉ chạy trong APK Android.' };
  }
  try {
    return await ViLuongBridge.testOfflineKws();
  } catch (error) {
    return { ok: false, code: 'BRIDGE_ERROR', message: error instanceof Error ? error.message : 'Không gọi được bài nghe thử Vosk.' };
  }
}

export async function nativeStopOfflineKwsTest(): Promise<void> {
  if (!isNativeAndroid() || !ViLuongBridge?.stopOfflineKwsTest) return;
  try { await ViLuongBridge.stopOfflineKwsTest(); } catch { /* ignore */ }
}

export async function nativeSetNotificationReaderEnabled(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid() || !ViLuongBridge?.setNotificationReaderEnabled) return false;
  try {
    const result = await ViLuongBridge.setNotificationReaderEnabled({ enabled });
    return Boolean(result?.ok && result.enabled === enabled);
  } catch {
    return false;
  }
}

export function addAssistantBackgroundStateListener(
  callback: (status: BackgroundAssistantStatusSnapshot) => void
): () => void {
  if (!isNativeAndroid() || !ViLuongBridge?.addListener) {
    return () => {};
  }
  let active = true;
  let handle: PluginListenerHandle | null = null;
  void ViLuongBridge.addListener('assistantBackgroundStateChanged', (data) => {
    if (!active || !data) return;
    callback(data as BackgroundAssistantStatusSnapshot);
  })
    .then((h) => {
      if (!active) {
        void h.remove().catch(() => {});
      } else {
        handle = h;
      }
    })
    .catch(() => {});
  return () => {
    active = false;
    void handle?.remove().catch(() => {});
  };
}




export async function nativeUpsertBusinessContact(contact: { name: string; phone: string; address: string; androidContactId?: string }): Promise<{ ok: boolean; action?: 'created' | 'updated'; permissionDenied?: boolean; error?: string; rawContactId?: number } | null> {
  if (!isNativeAndroid() || !ViLuongBridge?.upsertBusinessContact) return null;
  try { return await ViLuongBridge.upsertBusinessContact({ name: contact.name.trim(), phone: contact.phone.replace(/[^\d+]/g, ''), address: contact.address.trim(), androidContactId: contact.androidContactId }); }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Không gọi được chức năng đồng bộ danh bạ.' }; }
}
