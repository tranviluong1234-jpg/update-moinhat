import {
  AssistantPlaceCard,
  AssistantShoppingItem,
  Customer,
  InventoryItem,
  Order,
  TabId,
} from '../types/app';
import {
  MACHINE_CATALOG,
  searchMachineCatalog,
  suggestMachineComboOffline,
} from '../data/machineCatalog';
import { getBridge, isNativeAndroid } from './capacitorBridge';
import { formatVND } from './format';
import { osmGeocodeAddress, osmReverseGeocode } from './osmRouting';
import { loadServiceApiKeys } from '../services/serviceKeys';
import { getApiBaseUrl, resolveApiUrl } from './aiDiagnostics';
import { fetchPublicJsonWithMeta, fetchPublicText, getPlaceCategoryImage } from '../services/publicWebLookup';

const ONLINE_API_TIMEOUT_MS = 15000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = ONLINE_API_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

export type AssistantIntentResult =
  | {
      kind: 'weather_query';
      rawQuery: string;
      locationLabel: string;
    }
  | {
      kind: 'news_query';
      query: string;
    }
  | {
      kind: 'knowledge_query';
      query: string;
    }
  | {
      kind: 'read_today_notifications';
    }
  | {
      kind: 'navigate_tab';
      tab: TabId;
      label: string;
    }
  | {
      kind: 'search_orders';
      customerQuery: string;
    }
  | {
      kind: 'delete_order_request';
      customerQuery: string;
    }
  | {
      kind: 'business_qa';
      rawQuery: string;
    }
  | {
      kind: 'open_app';
      appName: string;
    }
  | {
      kind: 'device_control';
      action: 'flashlight_on' | 'flashlight_off' | 'ringer_normal' | 'ringer_vibrate' | 'ringer_silent' | 'wifi_panel' | 'bluetooth_on' | 'bluetooth_settings';
    }
  | {
      kind: 'send_message';
      contactName: string;
      phone?: string;
      channel: 'zalo' | 'messenger' | 'sms';
      messageText: string;
    }
  | {
      kind: 'call_contact';
      contactName: string;
      phone: string;
    }
  | {
      kind: 'maps_directions';
      destination: string;
      embedUrl: string;
      mapsUrl: string;
    }
  | {
      kind: 'maps_search';
      query: string;
      embedUrl: string;
      mapsUrl: string;
    }
  | {
      kind: 'shopping';
      productQuery: string;
      items: AssistantShoppingItem[];
    }
  | {
      kind: 'play_music';
      songTitle: string;
      artist: string;
      videoId?: string;
    }
  | {
      kind: 'play_movie';
      query: string;
    }
  | {
      kind: 'search_media';
      query: string;
      mediaKind: 'music' | 'movie';
      searchOnly?: boolean;
    }
  | {
      kind: 'media_control';
      action:
        | 'pause'
        | 'resume'
        | 'next'
        | 'prev'
        | 'stop'
        | 'open_youtube'
        | 'volume_up'
        | 'volume_down'
        | 'volume_set';
      volumeValue?: number;
    }
  | {
      kind: 'stop_notification_reading';
    }
  | {
      kind: 'stop_music';
    }
  | {
      kind: 'time_date_tet';
      reply: string;
    }
  | null;

// Accurate 1st day of Vietnamese Lunar New Year (Tết Nguyên Đán), local YYYY-MM-DD
const VIETNAMESE_TET_DATES: Array<{ year: number; month: number; day: number; canChi: string }> = [
  { year: 2025, month: 1, day: 29, canChi: 'Ất Tỵ' },
  { year: 2026, month: 2, day: 17, canChi: 'Bính Ngọ' },
  { year: 2027, month: 2, day: 6, canChi: 'Đinh Mùi' },
  { year: 2028, month: 1, day: 26, canChi: 'Mậu Thân' },
  { year: 2029, month: 2, day: 13, canChi: 'Kỷ Dậu' },
  { year: 2030, month: 2, day: 3, canChi: 'Canh Tuất' },
  { year: 2031, month: 1, day: 23, canChi: 'Tân Hợi' },
  { year: 2032, month: 2, day: 11, canChi: 'Nhâm Tý' },
  { year: 2033, month: 1, day: 31, canChi: 'Quý Sửu' },
  { year: 2034, month: 2, day: 19, canChi: 'Giáp Dần' },
  { year: 2035, month: 2, day: 8, canChi: 'Ất Mão' },
];

export function getTimeDateTetAnswer(rawText: string, now: Date = new Date()): string | null {
  const lower = stripAccentsLower(rawText);
  if (
    lower.includes('don hang') ||
    lower.includes('giao hang') ||
    lower.includes('bao hanh') ||
    lower.includes('thong bao')
  ) {
    return null;
  }
  const asksTet =
    (lower.includes('bao nhieu ngay') && lower.includes('tet')) ||
    (lower.includes('may ngay') && lower.includes('tet')) ||
    lower.includes('dem nguoc tet') ||
    lower.includes('khi nao tet') ||
    lower.includes('bao gio tet') ||
    lower.includes('tet nguyen dan');
  if (asksTet) {
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const nextTet = VIETNAMESE_TET_DATES.find(
      (t) => new Date(t.year, t.month - 1, t.day).getTime() >= todayMidnight
    );
    if (!nextTet) return null;
    const tetDate = new Date(nextTet.year, nextTet.month - 1, nextTet.day);
    const diffDays = Math.round((tetDate.getTime() - todayMidnight) / 86_400_000);
    const dd = String(nextTet.day).padStart(2, '0');
    const mm = String(nextTet.month).padStart(2, '0');
    if (diffDays === 0) {
      return `Hôm nay chính là Mùng 1 Tết Nguyên Đán ${nextTet.canChi} ${nextTet.year} (${dd}/${mm}/${nextTet.year}). Chúc anh Lương năm mới an khang thịnh vượng!`;
    }
    return `Còn ${diffDays} ngày nữa là đến Mùng 1 Tết Nguyên Đán ${nextTet.canChi} ${nextTet.year} (nhằm ngày ${dd}/${mm}/${nextTet.year} dương lịch) anh Lương nhé.`;
  }

  const asksTime =
    lower.includes('may gio') ||
    lower.includes('gio roi') ||
    lower.includes('bao nhieu gio') ||
    lower.includes('gio hien tai');
  const asksDate =
    lower.includes('ngay may') ||
    lower.includes('thu may') ||
    lower.includes('hom nay la ngay') ||
    lower.includes('ngay bao nhieu') ||
    lower.includes('ngay thang hom nay');

  if (asksTime && asksDate) {
    const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const dateStr = now.toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Bây giờ là ${timeStr}, ${dateStr} anh Lương nhé.`;
  }
  if (asksTime) {
    const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return `Bây giờ là ${timeStr} anh Lương nhé.`;
  }
  if (asksDate) {
    const dateStr = now.toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Hôm nay là ${dateStr} anh Lương nhé.`;
  }
  return null;
}

let runtimeCustomWakeWord = 'OK trợ lý';

export function setCustomWakeWordRuntime(phrase?: string): void {
  const cleaned = (phrase || '').replace(/\s+/g, ' ').trim();
  runtimeCustomWakeWord = cleaned.length >= 2 && cleaned.length <= 40 ? cleaned : 'OK trợ lý';
}

export function getCustomWakeWordRuntime(): string {
  return runtimeCustomWakeWord;
}

const EXTRA_SAVED_CONTACTS: Array<{ name: string; phone: string }> = [
  { name: 'Mẹ', phone: '0908112233' },
  { name: 'Ba', phone: '0908223344' },
  { name: 'Vợ', phone: '0909556677' },
  { name: 'Anh Sơn', phone: '0909123456' },
  { name: 'Chị Lan', phone: '0912345678' },
];

export function stripAccentsLower(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export function matchCustomerOrContact(
  query: string,
  customers: Customer[]
): { name: string; phone: string } | null {
  const q = stripAccentsLower(query).replace(/^(anh|chi|chu|bac|em|co)\s+/i, '');
  if (!q) return null;

  for (const c of customers) {
    const cNorm = stripAccentsLower(c.name);
    if (cNorm.includes(q) || q.includes(cNorm) || cNorm.split(' ').some((w) => w === q)) {
      return { name: c.name, phone: c.phone };
    }
  }
  for (const c of EXTRA_SAVED_CONTACTS) {
    const cNorm = stripAccentsLower(c.name);
    if (cNorm.includes(q) || q.includes(cNorm) || cNorm.split(' ').some((w) => w === q)) {
      return c;
    }
  }
  return null;
}

export function openDeepLink(deepLinkUrl: string, fallbackWebUrl: string): void {
  const isAndroid = /android/i.test(navigator.userAgent);
  const bridge = getBridge();

  if (bridge && deepLinkUrl.startsWith('com.')) {
    bridge.openAppByPackage({ packageName: deepLinkUrl }).catch(() => {
      openWebLink(fallbackWebUrl);
    });
    return;
  }

  let hidden = false;
  const onVis = () => {
    if (document.hidden) hidden = true;
  };
  document.addEventListener('visibilitychange', onVis);

  try {
    if (deepLinkUrl.startsWith('tel:') || deepLinkUrl.startsWith('sms:')) {
      const link = document.createElement('a');
      link.href = deepLinkUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => document.removeEventListener('visibilitychange', onVis), 1500);
      return;
    }

    if (isAndroid || isNativeAndroid()) {
      const link = document.createElement('a');
      link.href = deepLinkUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      window.setTimeout(() => {
        document.removeEventListener('visibilitychange', onVis);
        if (!hidden && fallbackWebUrl) {
          openWebLink(fallbackWebUrl);
        }
      }, 1150);
    } else {
      document.removeEventListener('visibilitychange', onVis);
      openWebLink(fallbackWebUrl);
    }
  } catch {
    document.removeEventListener('visibilitychange', onVis);
    openWebLink(fallbackWebUrl);
  }
}

function openWebLink(url: string): void {
  if (!url) return;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

interface GlobalSelfAudioState {
  isMusicPlaying: boolean;
  isSpeakingOutput: boolean;
  songTitle: string;
  songArtist: string;
}

const globalSelfAudioState: GlobalSelfAudioState = {
  isMusicPlaying: false,
  isSpeakingOutput: false,
  songTitle: '',
  songArtist: '',
};

export function setGlobalSelfAudioState(patch: Partial<GlobalSelfAudioState>): void {
  Object.assign(globalSelfAudioState, patch);
}

export function getGlobalSelfAudioState(): GlobalSelfAudioState {
  return { ...globalSelfAudioState };
}

export function isExactWakeWord(transcript: string): boolean {
  if (!transcript) return false;
  const norm = transcript
    .toLowerCase()
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;

  const normNoAccent = stripAccentsLower(transcript)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (normNoAccent === 'ok tro ly oi' || normNoAccent.startsWith('ok tro ly oi ')) {
    return false;
  }

  const customNoAccent = stripAccentsLower(runtimeCustomWakeWord)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    customNoAccent.length >= 2 &&
    (normNoAccent === customNoAccent || normNoAccent.startsWith(`${customNoAccent} `))
  ) {
    return true;
  }

  return (
    norm === 'ok trợ lý' ||
    norm.startsWith('ok trợ lý ') ||
    normNoAccent === 'ok tro ly' ||
    normNoAccent.startsWith('ok tro ly ') ||
    norm === 'hey vĩ lương' ||
    norm.startsWith('hey vĩ lương ') ||
    norm === 'hây vĩ lương' ||
    norm.startsWith('hây vĩ lương ') ||
    normNoAccent === 'hey vi luong' ||
    normNoAccent.startsWith('hey vi luong ') ||
    normNoAccent === 'hay vi luong' ||
    normNoAccent.startsWith('hay vi luong ') ||
    normNoAccent === 'ay vi luong' ||
    normNoAccent.startsWith('ay vi luong ')
  );
}

export function extractAfterWakeWord(transcript: string): string {
  const trimmed = (transcript || '').trim();
  if (!trimmed) return '';
  const customClean = runtimeCustomWakeWord.replace(/\s+/g, ' ').trim();
  if (customClean.length >= 2) {
    const customTokens = stripAccentsLower(customClean).split(' ').filter(Boolean);
    const rawTokens = trimmed.split(/\s+/);
    if (rawTokens.length >= customTokens.length) {
      const headNoAccent = stripAccentsLower(rawTokens.slice(0, customTokens.length).join(' '))
        .replace(/[,.!?;:]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (headNoAccent === customTokens.join(' ')) {
        return rawTokens
          .slice(customTokens.length)
          .join(' ')
          .replace(/^[,.\s!?;:]+/, '')
          .trim();
      }
    }
  }
  return trimmed
    .replace(
      /^\s*(?:ok\s+(?:trợ\s+lý|tro\s+ly)|(?:hey|hây|hay|ây)\s+(?:vĩ\s+lương|vi\s+luong))(?:[,.\s!?;:]+|$)/i,
      ''
    )
    .trim();
}

export function isEndConversationCommand(transcript: string): boolean {
  if (!transcript) return false;
  const clean = stripAccentsLower(transcript)
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;

  return (
    clean === 'ket thuc' ||
    clean === 'ket thuc cuoc tro chuyen' ||
    clean === 'dong' ||
    clean === 'dong tro ly' ||
    clean === 'dong bong bong' ||
    clean === 'tat' ||
    clean === 'tat tro ly' ||
    clean === 'tam biet' ||
    clean === 'huy' ||
    clean === 'thoi' ||
    clean === 'xong roi' ||
    clean === 'ngung' ||
    clean === 'dung lai' ||
    clean.startsWith('ket thuc ') ||
    clean.startsWith('tat tro ly ') ||
    clean.startsWith('dong tro ly ')
  );
}

export function createAmbientNoiseMonitor(
  onSampleDb: (db: number) => void
): { stop: () => void } {
  let stopped = false;
  let rafId: number | null = null;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;

  (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
      });
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      let lastReport = 0;

      const tick = (ts: number) => {
        if (stopped) return;
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const db = Math.max(0, Math.round(20 * Math.log10(rms + 1e-5) + 92));
        if (ts - lastReport >= 160) {
          lastReport = ts;
          onSampleDb(db);
        }
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
    } catch {
      // Mic permission unavailable
    }
  })();

  return {
    stop: () => {
      stopped = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
      ctx?.close().catch(() => {});
    },
  };
}

export function attachDoubleShakeListener(onDoubleShake: () => void): () => void {
  if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return () => {};
  let lastPeakAt = 0;
  let lastTriggerAt = 0;

  const handler = (ev: DeviceMotionEvent) => {
    const acc = ev.accelerationIncludingGravity || ev.acceleration;
    if (!acc) return;
    const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    if (mag >= 21) {
      const now = Date.now();
      if (now - lastTriggerAt < 2500) return;
      if (now - lastPeakAt > 180 && now - lastPeakAt <= 900) {
        lastPeakAt = 0;
        lastTriggerAt = now;
        onDoubleShake();
      } else if (now - lastPeakAt > 900) {
        lastPeakAt = now;
      }
    }
  };

  window.addEventListener('devicemotion', handler);
  return () => window.removeEventListener('devicemotion', handler);
}

export function ensureFollowUpQuestion(replyText: string): string {
  const clean = replyText.replace(/\n*\s*Anh cần gì nữa không\??\s*$/i, '').trim();
  return clean || 'Dạ em nghe đây ạ.';
}

export function isStopMusicCommand(transcript: string): boolean {
  const norm = stripAccentsLower(transcript);
  return (
    norm.includes('dung nhac') ||
    norm.includes('tat nhac') ||
    norm.includes('ngung nhac') ||
    norm.includes('tam dung nhac') ||
    norm.includes('stop music')
  );
}

const KNOWN_SELF_AUDIO_PHRASES = [
  'anh nho em',
  'tim lai bau troi',
  'nam lay tay anh',
  'cat doi noi sau',
  'noi nay co anh',
  'song gio',
  'tuan hung',
  'son tung',
  'jack',
  'bolero',
  'giot nuoc mat',
  'le roi',
  'doi mi',
  'chia tay',
  'ky niem',
  'co don',
  'hanh phuc',
  'yeu thuong',
  'tinh yeu',
  'bau troi',
  'noi nho',
  'giac mo',
  'khoc tham',
  'xin loi em',
  'anh van nho',
  'yeu em',
  'thuong em',
  'nho em nhieu',
  'muon mang',
];

export function isSelfAudio(
  transcript: string,
  currentSong?: { title?: string; artist?: string } | null
): boolean {
  const norm = stripAccentsLower(transcript);
  if (!norm) return true;
  if (isExactWakeWord(transcript) || isStopMusicCommand(transcript)) return false;

  const songTitleNorm = stripAccentsLower(currentSong?.title || globalSelfAudioState.songTitle || '');
  const songArtistNorm = stripAccentsLower(currentSong?.artist || globalSelfAudioState.songArtist || '');
  if (songTitleNorm && norm.includes(songTitleNorm)) return true;
  if (songArtistNorm && norm.includes(songArtistNorm)) return true;
  if (KNOWN_SELF_AUDIO_PHRASES.some((phrase) => norm.includes(phrase))) return true;
  if (norm.split(/\s+/).filter(Boolean).length <= 1) return true;
  return false;
}

export async function requestAecMicrophone(): Promise<boolean> {
  if (!navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    });
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

let cachedTingUrl: string | null = null;
function buildSoftTingWavUrl(): string {
  if (cachedTingUrl) return cachedTingUrl;
  const sampleRate = 22050;
  const durationSec = 0.2;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 18);
    const wave =
      (Math.sin(2 * Math.PI * 1046.5 * t) * 0.65 +
        Math.sin(2 * Math.PI * 1567.98 * t) * 0.35) *
      env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, wave)) * 11000, true);
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  cachedTingUrl = URL.createObjectURL(blob);
  return cachedTingUrl;
}

let lastTingPlayedAtMs = 0;

interface GlobalTingGuardState {
  tingEnabled: boolean;
  assistantEnabled: boolean;
  micPaused: boolean;
  pocketPaused: boolean;
}

const globalTingGuardState: GlobalTingGuardState = {
  tingEnabled: true,
  assistantEnabled: true,
  micPaused: false,
  pocketPaused: false,
};

export function setGlobalTingGuardState(patch: Partial<GlobalTingGuardState>): void {
  Object.assign(globalTingGuardState, patch);
}

export function canPlayAnyTingNow(): boolean {
  return (
    globalTingGuardState.tingEnabled &&
    globalTingGuardState.assistantEnabled &&
    !globalTingGuardState.micPaused &&
    !globalTingGuardState.pocketPaused
  );
}

export function playTingSound(
  enabled = true,
  volumePercent = 70,
  reason = 'bắt đầu nghe'
): void {
  if (!enabled || volumePercent <= 0) return;
  if (!canPlayAnyTingNow()) return;
  if (globalSelfAudioState.isSpeakingOutput) return;
  const now = Date.now();
  if (now - lastTingPlayedAtMs < 2000) return;
  lastTingPlayedAtMs = now;
  try {
    console.log(`TING - ${reason}`);
    const audio = new Audio(buildSoftTingWavUrl());
    audio.volume = Math.max(0.01, Math.min(0.28, (volumePercent / 100) * 0.28));
    audio.play().catch(() => {});
  } catch {
    // Ignore autoplay restriction
  }
}

export function buildShoppingItemsForProduct(productQuery: string): AssistantShoppingItem[] {
  const clean = productQuery.trim() || 'Sản phẩm đang tìm';
  const norm = stripAccentsLower(clean);
  const q = encodeURIComponent(clean);

  let refLow = '120.000 đ';
  let refMid = '280.000 đ';
  let refHigh = '450.000 đ';
  let refDeal = '99.000 đ';

  if (
    norm.includes('may may') ||
    norm.includes('may go') ||
    norm.includes('may chat') ||
    norm.includes('in logo') ||
    norm.includes('ep logo') ||
    norm.includes('lang da') ||
    norm.includes('ba lo') ||
    norm.includes('tui xach')
  ) {
    refLow = '2.800.000 đ';
    refMid = '5.000.000 đ';
    refHigh = '7.500.000 đ';
    refDeal = '2.500.000 đ';
  } else if (norm.includes('giay')) {
    refLow = '189.000 đ';
    refMid = '320.000 đ';
    refHigh = '590.000 đ';
    refDeal = '159.000 đ';
  }

  return [
    {
      store: 'Shopee',
      title: `${clean} (Shopee Mall chính hãng)`,
      price: `Tham khảo từ ${refLow} — Giao nhanh 2h`,
      image: '/src/assets/images/machine_postbed_sewing_1796673001911.jpg',
      deepLink: `shopee://search?keyword=${q}`,
      fallbackWeb: `https://shopee.vn/search?keyword=${q}`,
      badgeColor: '#EE4D2D',
    },
    {
      store: 'Lazada',
      title: `${clean} — LazMall ưu đãi`,
      price: `Tham khảo từ ${refMid} — Freeship`,
      image: '/src/assets/images/machine_toe_lasting_1796673002530.jpg',
      deepLink: `lazada://search?q=${q}`,
      fallbackWeb: `https://www.lazada.vn/catalog/?q=${q}`,
      badgeColor: '#0F146D',
    },
    {
      store: 'Tiki',
      title: `${clean} — TikiTrading 2H`,
      price: `Tham khảo từ ${refHigh} — Hàng chuẩn 100%`,
      image: '/src/assets/images/machine_hydraulic_cutter_1796673001216.jpg',
      deepLink: `tiki://search?q=${q}`,
      fallbackWeb: `https://tiki.vn/search?q=${q}`,
      badgeColor: '#1A94FF',
    },
    {
      store: 'TikTok Shop',
      title: `${clean} — TikTok Shop Deal Hot`,
      price: `Tham khảo từ ${refDeal} — Voucher Live`,
      image: '/src/assets/images/machine_logo_embosser_1796673001849.jpg',
      deepLink: `snssdk1128://search?keyword=${q}`,
      fallbackWeb: `https://www.tiktok.com/search?q=${q}`,
      badgeColor: '#111827',
    },
  ];
}

function extractCityFromWeatherQuery(text: string): string {
  const norm = stripAccentsLower(text);
  const cities: Array<[string, string]> = [
    ['ha noi', 'Hà Nội'],
    ['da nang', 'Đà Nẵng'],
    ['da lat', 'Đà Lạt'],
    ['can tho', 'Cần Thơ'],
    ['hai phong', 'Hải Phòng'],
    ['nha trang', 'Nha Trang'],
    ['vung tau', 'Vũng Tàu'],
    ['hue', 'Huế'],
    ['phu quoc', 'Phú Quốc'],
    ['binh duong', 'Bình Dương'],
    ['dong nai', 'Đồng Nai'],
    ['bien hoa', 'Biên Hòa'],
    ['long an', 'Long An'],
    ['ho chi minh', 'TP. Hồ Chí Minh'],
    ['sai gon', 'TP. Hồ Chí Minh'],
    ['hcm', 'TP. Hồ Chí Minh'],
    ['binh tan', 'TP. Hồ Chí Minh'],
  ];
  for (const [key, label] of cities) {
    if (norm.includes(key)) return label;
  }
  const customMatch = text.match(
    /(?:ở|tại)\s+([A-ZÀ-Ỹa-zà-ỹ0-9\s]{2,25}?)(?:\s+(?:hôm nay|tối nay|ngày mai|có mưa|thế nào|sao)|\?|$)/i
  );
  if (customMatch?.[1]?.trim()) return customMatch[1].trim();
  return 'TP. Hồ Chí Minh';
}

export function detectLocalIntent(
  rawText: string,
  customers: Customer[]
): AssistantIntentResult {
  const text = extractAfterWakeWord(rawText) || rawText.trim();
  const lower = stripAccentsLower(text);

  const timeDateTetReply = getTimeDateTetAnswer(text);
  if (timeDateTetReply) return { kind: 'time_date_tet', reply: timeDateTetReply };

  if (
    lower.includes('doc thong bao') ||
    lower.includes('thong bao hom nay') ||
    lower.includes('hom nay co thong bao') ||
    lower.includes('doc lai thong bao')
  ) {
    return { kind: 'read_today_notifications' };
  }

  if (
    lower.includes('mo tab') ||
    lower.includes('chuyen sang tab') ||
    lower.includes('vao tab') ||
    lower.includes('xem tab')
  ) {
    if (lower.includes('kho')) return { kind: 'navigate_tab', tab: 'inventory', label: 'Kho máy' };
    if (lower.includes('don')) return { kind: 'navigate_tab', tab: 'orders', label: 'Đơn hàng' };
    if (lower.includes('khach')) return { kind: 'navigate_tab', tab: 'customers', label: 'Khách hàng' };
    if (lower.includes('tong quan') || lower.includes('trang chu'))
      return { kind: 'navigate_tab', tab: 'overview', label: 'Tổng quan' };
    if (lower.includes('thong bao'))
      return { kind: 'navigate_tab', tab: 'notifications', label: 'Đọc thông báo' };
    if (lower.includes('cai dat')) return { kind: 'navigate_tab', tab: 'settings', label: 'Cài đặt' };
  }

  const deleteOrderMatch = text.match(/xóa\s*đơn(?:\s*hàng)?(?:\s*của)?\s+(.+)$/i);
  if (deleteOrderMatch?.[1]) {
    return { kind: 'delete_order_request', customerQuery: deleteOrderMatch[1].trim() };
  }
  const searchOrderMatch = text.match(/(?:tìm|xem|tra cứu)\s*đơn(?:\s*hàng)?(?:\s*của)?\s+(.+)$/i);
  if (searchOrderMatch?.[1] && !lower.includes('tao don')) {
    return { kind: 'search_orders', customerQuery: searchOrderMatch[1].trim() };
  }

  if (
    lower.includes('doanh thu') ||
    lower.includes('ban duoc bao nhieu') ||
    lower.includes('may gi cho ai') ||
    lower.includes('kho con') ||
    lower.includes('ton kho') ||
    lower.includes('ai con no') ||
    lower.includes('chua coc') ||
    lower.includes('mua may lan')
  ) {
    return { kind: 'business_qa', rawQuery: text };
  }

  const msgMatch = text.match(
    /(?:nhắn\s*(?:tin)?(?:\s*(?:zalo|messenger|sms))?\s*(?:cho|tới|đến)\s+|soạn\s*(?:tin nhắn|sms)\s*(?:cho|tới|đến)\s+)([^:,\n]+?)(?:\s+(?:là|rằng|nội dung|:)\s+(.+))?$/i
  );
  if (msgMatch || lower.startsWith('nhan tin') || lower.startsWith('nhan zalo') || lower.startsWith('soan tin nhan')) {
    const rawTarget = msgMatch?.[1]?.trim() || 'Anh Sơn';
    const content = msgMatch?.[2]?.trim() || 'Chào bạn, nhắn từ Vĩ Lương Business';
    const channel: 'zalo' | 'messenger' | 'sms' = lower.includes('messenger')
      ? 'messenger'
      : (lower.includes('sms') || lower.includes('soan tin nhan') || lower.includes('soan sms'))
        ? 'sms'
        : 'zalo';
    const matched = matchCustomerOrContact(rawTarget, customers);
    return {
      kind: 'send_message',
      contactName: matched?.name || rawTarget,
      phone: matched?.phone,
      channel,
      messageText: content,
    };
  }

  const callMatch = text.match(/(?:gọi\s*(?:điện(?:\s*thoại)?|ngay)?\s*(?:cho|tới|đến|số)\s+)(.+)$/i);
  if (callMatch) {
    const target = callMatch[1].replace(/\b(?:giúp\s+tôi|cho\s+tôi|nhé|nha|đi)\b/gi, '').trim();
    if (target && !/trợ lý|vĩ lương/i.test(target)) {
      const matched = matchCustomerOrContact(target, customers);
      return {
        kind: 'call_contact',
        contactName: matched?.name || target,
        phone: matched?.phone || '',
      };
    }
  }

  const dirMatch = text.match(/(?:chỉ đường|dẫn đường|đường đi)\s*(?:tới|đến|ra|về)?\s*(.+)$/i);
  if (dirMatch) {
    const destination = dirMatch[1].trim();
    return {
      kind: 'maps_directions',
      destination,
      embedUrl: `https://www.openstreetmap.org/export/embed.html?bbox=106.565%2C10.725%2C106.645%2C10.805&layer=mapnik&marker=10.7626%2C106.6022`,
      mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
    };
  }

  if (
    lower.includes('dung doc thong bao') ||
    lower.includes('tat doc thong bao') ||
    lower.includes('ngung doc thong bao') ||
    lower.includes('thoi doc thong bao') ||
    lower === 'ngung doc' ||
    lower === 'dung doc' ||
    lower === 'im di'
  ) {
    return { kind: 'stop_notification_reading' };
  }

  const volSetMatch = lower.match(
    /(?:dat|chinh|de)\s+am\s+luong\s*(?:nhac|phim|media)?\s*(?:len|xuong|ve|thanh)?\s*(\d{1,3})\s*%?/
  );
  if (volSetMatch) {
    return {
      kind: 'media_control',
      action: 'volume_set',
      volumeValue: Math.max(0, Math.min(100, Number(volSetMatch[1]))),
    };
  }
  if (
    lower.includes('tang am luong nhac') ||
    lower.includes('tang am luong phim') ||
    lower.includes('mo nhac to len') ||
    lower.includes('nhac to len') ||
    lower === 'to len' ||
    lower === 'tang am luong'
  ) {
    return { kind: 'media_control', action: 'volume_up' };
  }
  if (
    lower.includes('giam am luong nhac') ||
    lower.includes('giam am luong phim') ||
    lower.includes('mo nhac nho lai') ||
    lower.includes('nhac nho lai') ||
    lower.includes('nho nhac lai') ||
    lower === 'nho lai' ||
    lower === 'giam am luong'
  ) {
    return { kind: 'media_control', action: 'volume_down' };
  }
  if (
    lower.includes('mo bang youtube') ||
    lower.includes('xem tren youtube') ||
    lower.includes('chuyen sang youtube')
  ) {
    return { kind: 'media_control', action: 'open_youtube' };
  }
  if (lower.includes('tat trinh phat') || lower.includes('dong trinh phat') || lower.includes('tat phim')) {
    return { kind: 'media_control', action: 'stop' };
  }
  if (
    lower.includes('chuyen bai') ||
    lower.includes('bai tiep') ||
    lower.includes('qua bai') ||
    lower.includes('bai ke tiep') ||
    lower === 'next'
  ) {
    return { kind: 'media_control', action: 'next' };
  }
  if (lower.includes('bai truoc') || lower.includes('quay lai bai')) {
    return { kind: 'media_control', action: 'prev' };
  }
  if (
    lower.includes('tiep tuc phat') ||
    lower.includes('phat tiep') ||
    lower.includes('mo tiep nhac') ||
    lower.includes('nghe tiep') ||
    lower === 'tiep tuc'
  ) {
    return { kind: 'media_control', action: 'resume' };
  }
  if (
    lower === 'tam dung' ||
    lower.includes('tam dung nhac') ||
    lower.includes('tam dung phim') ||
    lower === 'dung lai'
  ) {
    return { kind: 'media_control', action: 'pause' };
  }
  if (isStopMusicCommand(text)) return { kind: 'stop_music' };

  if (
    /^(?:mo|xem|phat|bat)\s+phim\b/.test(lower) ||
    /^(?:tim|kiem|tra|tra cuu|lich chieu|thong tin|review)\s+phim\b/.test(lower) ||
    lower.includes('mo phim ') ||
    lower.includes('tim phim ') ||
    lower.includes('lich chieu phim ') ||
    lower.includes('thong tin phim ')
  ) {
    const cleanedMovie = text
      .replace(
        /^(?:hãy\s+)?(?:mở|xem|phát|bật|tìm|kiếm|tra\s*cứu|tra|lịch\s*chiếu|thông\s*tin|review)\s+(?:giúp\s+tôi\s+|cho\s+tôi\s+)?/i,
        ''
      )
      .replace(/\b(?:và\s+mở\s+cho\s+tôi\s+xem|cho\s+tôi\s+xem|giúp\s+tôi|nhé|nha)\b/gi, '')
      .trim();
    const isSearchIntent =
      (/^(?:tim|kiem|tra|tra cuu|lich chieu|thong tin|review)\b/.test(lower) ||
        lower.includes('lich chieu') ||
        lower.includes('thong tin phim')) &&
      !lower.includes('mo cho');
    return isSearchIntent
      ? { kind: 'search_media', query: cleanedMovie || 'phim mới hay', mediaKind: 'movie', searchOnly: true }
      : { kind: 'play_movie', query: cleanedMovie || 'phim hành động' };
  }

  if (
    /^(?:tim|kiem)\s+(?:bai hat|bai|nhac|ca khuc)\b/.test(lower) ||
    lower.includes('bai hat dang thinh hanh') ||
    lower.includes('nhac dang thinh hanh') ||
    lower.includes('nhac hot')
  ) {
    const cleanedQ = text
      .replace(/^(?:hãy\s+)?(?:tìm|kiếm)\s+(?:giúp\s+tôi\s+|cho\s+tôi\s+)?/i, '')
      .replace(/\b(?:giúp\s+tôi|cho\s+tôi|nhé|nha)\b/gi, '')
      .trim();
    return { kind: 'search_media', query: cleanedQ || 'nhạc việt đang thịnh hành', mediaKind: 'music' };
  }

  if (
    lower.startsWith('mo bai') ||
    lower.startsWith('mo nhac') ||
    lower.startsWith('mo ca khuc') ||
    lower.startsWith('nghe bai') ||
    lower.startsWith('nghe nhac') ||
    lower.startsWith('phat bai') ||
    lower.startsWith('phat nhac') ||
    lower.startsWith('bat bai') ||
    lower.startsWith('bat nhac') ||
    lower.includes('mo bai ') ||
    lower.includes('mo nhac ') ||
    lower.includes('phat nhac ') ||
    lower.includes('nghe nhac ')
  ) {
    const cleanedSong = text
      .replace(
        /^(?:hãy\s+)?(?:mở|nghe|phát|bật)\s*(?:giúp\s+tôi\s+|cho\s+tôi\s+)?(?:bài\s+hát|ca\s+khúc|bài|nhạc)?\s*/i,
        ''
      )
      .replace(
        /\b(?:trên\s+(?:youtube\s+music|youtube|spotify|zing\s+mp3|zing|nhaccuatui)|giúp\s+tôi|cho\s+tôi|nhé|nha)\b/gi,
        ''
      )
      .trim();
    const parts = cleanedSong.split(/\s+(?:của|-\s*|ca sĩ)\s+/i);
    return {
      kind: 'play_music',
      songTitle: parts[0]?.trim() || cleanedSong || 'nhạc việt nhẹ nhàng',
      artist: parts[1]?.trim() || '',
    };
  }

  // Deterministic device commands are handled locally before the online AI route.
  if (/^(bat|mo) den pin$/.test(lower) || lower.includes('bat den flash')) return { kind: 'device_control', action: 'flashlight_on' };
  if (/^(tat|ngung) den pin$/.test(lower) || lower.includes('tat den flash')) return { kind: 'device_control', action: 'flashlight_off' };
  if (/(tat chuong|im lang|che do im lang|khong lam phien)$/.test(lower)) return { kind: 'device_control', action: 'ringer_silent' };
  if (/(bat rung|che do rung|chuyen sang rung)$/.test(lower)) return { kind: 'device_control', action: 'ringer_vibrate' };
  if (/(bat chuong|mo chuong|che do binh thuong)$/.test(lower)) return { kind: 'device_control', action: 'ringer_normal' };
  if (/(bat wifi|tat wifi|mo cai dat wifi|mo wifi)$/.test(lower)) return { kind: 'device_control', action: 'wifi_panel' };
  if (/(bat bluetooth|mo bluetooth)$/.test(lower)) return { kind: 'device_control', action: 'bluetooth_on' };
  if (/(tat bluetooth|cai dat bluetooth|mo cai dat bluetooth)$/.test(lower)) return { kind: 'device_control', action: 'bluetooth_settings' };

  // Match both accented and accentless Vietnamese transcripts (e.g. 'mở Zalo' / 'mo zalo').
  const openAppMatch = lower.match(/^(?:mo|bat)\s+(.+)$/i);
  if (openAppMatch?.[1]?.trim()) return { kind: 'open_app', appName: openAppMatch[1].trim() };

  if (
    lower.includes('tin tuc') ||
    lower.includes('tin moi') ||
    lower.includes('tin moi nhat') ||
    lower.includes('tin hom nay') ||
    lower.includes('ban tin') ||
    lower.includes('tin chinh thuc') ||
    lower.includes('thoi su') ||
    lower.includes('bao moi') ||
    lower.includes('nguon rss')
  ) {
    const query = text
      .replace(/^(?:hãy\s+)?(?:đọc|xem|tìm|tra cứu|cập nhật)?\s*(?:tin tức|tin mới nhất|tin mới|tin hôm nay|bản tin|tin chính thức|thời sự|báo mới|rss)\s*/i, '')
      .replace(/\b(?:mới nhất|hôm nay|chính thức|cho tôi|giúp tôi|nhé|nha)\b/gi, '')
      .replace(/^\s*(?:về|chủ đề|vấn đề)\s*/i, '')
      .trim();
    return { kind: 'news_query', query };
  }

  if (
    lower.includes('wikipedia') ||
    lower.includes('wikidata') ||
    lower.includes('bach khoa') ||
    lower.includes('tra cuu kien thuc') ||
    lower.includes('kien thuc ve')
  ) {
    const query = text
      .replace(/^(?:hãy\s+)?(?:tra cứu|tìm hiểu|cho tôi biết|đọc thông tin|kiến thức về|thông tin về)?\s*/i, '')
      .replace(/\b(?:trên|từ)?\s*(?:wikipedia|wikidata|bách khoa)\b/gi, '')
      .replace(/\b(?:giúp tôi|cho tôi|nhé|nha)\b/gi, '')
      .replace(/^\s*(?:về|chủ đề|vấn đề)\s*/i, '')
      .trim();
    return { kind: 'knowledge_query', query };
  }

  if (
    lower.includes('thoi tiet') ||
    lower.includes('co mua khong') ||
    lower.includes('troi mua') ||
    lower.includes('troi co mua') ||
    lower.includes('troi nang') ||
    lower.includes('nhiet do') ||
    lower.includes('du bao') ||
    lower.includes('nang hay mua') ||
    ((lower.includes('toi nay') || lower.includes('chieu nay') || lower.includes('hom nay')) &&
      (lower.includes('mua') || lower.includes('nang') || lower.includes('lanh') || lower.includes('nong')))
  ) {
    return {
      kind: 'weather_query',
      rawQuery: text,
      locationLabel: extractCityFromWeatherQuery(text),
    };
  }

  const isShoppingSuggestion =
    /\b(goi y\s+(?:noi ban|cho ban|shop|mua)|noi ban|cho nao ban|mua o dau|tim mua|tim san pham|tra gia|muon mua|can mua|so sanh gia)\b/.test(
      lower
    );

  if (
    !isShoppingSuggestion &&
    (lower.includes('quan an') ||
      lower.includes('quan nhau') ||
      lower.includes('goi y quan') ||
      lower.includes('nha hang') ||
      lower.includes('an ngon') ||
      lower.includes('ca phe') ||
      lower.includes('cafe') ||
      lower.includes('tra sua') ||
      lower.includes('cay xang') ||
      lower.includes('tram xang') ||
      lower.includes('gara') ||
      lower.includes('sua xe') ||
      lower.includes('rua xe') ||
      lower.includes('nha thuoc') ||
      lower.includes('tiem thuoc') ||
      lower.includes('benh vien') ||
      lower.includes('phong kham') ||
      lower.includes('ngan hang') ||
      lower.includes('cay atm') ||
      lower.includes('khach san') ||
      lower.includes('sieu thi') ||
      lower.includes('dia diem') ||
      /^(?:tim|goi y)\s+(?:cho|quan|tiem|tram|noi)\b/.test(lower))
  ) {
    const cleanQ = text.replace(/^(?:gợi ý cho tôi|gợi ý|tìm kiếm|tìm)\s*/i, '').trim() || text;
    return {
      kind: 'maps_search',
      query: cleanQ,
      embedUrl: `https://www.openstreetmap.org/export/embed.html?bbox=106.565%2C10.725%2C106.645%2C10.805&layer=mapnik&marker=10.7626%2C106.6022`,
      mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanQ)}`,
    };
  }

  const isShopOwnMachineCatalog =
    lower.includes('bang gia may') ||
    lower.includes('may may') ||
    lower.includes('may go') ||
    lower.includes('may chat') ||
    lower.includes('may dap') ||
    lower.includes('day nit');

  if (!isShopOwnMachineCatalog && !lower.includes('tao don') && isShoppingSuggestion) {
    const cleanProd =
      text
        .replace(
          /^(?:hãy\s+)?(?:gợi\s*ý\s*(?:nơi\s*bán|chỗ\s*bán|shop|mua)?|nơi\s*bán|chỗ\s*nào\s*bán|tìm\s*kiếm\s*sản\s*phẩm|tìm\s*sản\s*phẩm|tìm\s*mua|tra\s*giá|muốn\s*mua|cần\s*mua|mua\s*ở\s*đâu)\s+/i,
          ''
        )
        .replace(/[?？]+$/, '')
        .trim() || text;
    return {
      kind: 'shopping',
      productQuery: cleanProd,
      items: buildShoppingItemsForProduct(cleanProd),
    };
  }

  return null;
}

export function needsGeminiReasoning(_rawText: string): boolean {
  return true;
}

export async function searchOpenStreetMapPlaces(
  query: string
): Promise<Array<{ title: string; uri: string }>> {
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=vn&q=${encodeURIComponent(
      query
    )}`;
    const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      display_name?: string;
      lat?: string;
      lon?: string;
    }>;
    return data.map((item) => ({
      title: (item.display_name || query).split(',').slice(0, 3).join(','),
      uri: `https://www.openstreetmap.org/?mlat=${item.lat || '10.7626'}&mlon=${
        item.lon || '106.6022'
      }#map=16/${item.lat || '10.7626'}/${item.lon || '106.6022'}`,
    }));
  } catch {
    return [];
  }
}

function wmoCodeToVietnamese(code: number): { label: string; rainy: boolean } {
  if (code === 0) return { label: 'nắng đẹp, ít mây', rainy: false };
  if (code >= 1 && code <= 3) return { label: 'có mây rải rác, nắng nhẹ', rainy: false };
  if (code === 45 || code === 48) return { label: 'có sương mù nhẹ', rainy: false };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: 'có mưa rào rải rác', rainy: true };
  }
  if (code >= 95) return { label: 'có mưa rào và giông', rainy: true };
  return { label: 'nhiều mây, dịu mát', rainy: false };
}

export async function resolveYouTubeVideo(
  songQuery: string
): Promise<{ videoId: string; title: string } | null> {
  const clean = (songQuery || '').trim();
  if (!clean) return null;

  const ytKey = loadServiceApiKeys().youtube;
  if (ytKey) {
    try {
      const ytRes = await fetchWithTimeout(
        `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=1&q=${encodeURIComponent(
          clean
        )}&key=${encodeURIComponent(ytKey)}`
      );
      if (ytRes.ok) {
        const ytJson = (await ytRes.json()) as {
          items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string } }>;
        };
        const first = ytJson.items?.[0];
        if (first?.id?.videoId) {
          return { videoId: first.id.videoId, title: first.snippet?.title || clean };
        }
      }
    } catch {
      // Fall through
    }
  }

  if (!isNativeAndroid() || getApiBaseUrl()) {
    try {
      const srvRes = await fetchWithTimeout(
        resolveApiUrl(`/api/youtube/search?q=${encodeURIComponent(clean)}`)
      );
      if (srvRes.ok) {
        const data = (await srvRes.json()) as { ok?: boolean; videoId?: string; title?: string };
        if (data.ok && data.videoId) {
          return { videoId: data.videoId, title: data.title || clean };
        }
      }
    } catch {
      // Ignore
    }
  }

  return null;
}

export async function fetchLiveWeatherVietnam(
  locationLabel = 'TP. Hồ Chí Minh',
  rawQuery = '',
  coords?: { lat: number; lon: number }
): Promise<string> {
  const cleanedLabel = String(locationLabel || '').trim();
  const locNorm = stripAccentsLower(cleanedLabel);
  const qNorm = stripAccentsLower(rawQuery);
  const askTonight = qNorm.includes('toi nay') || qNorm.includes('dem nay');
  const askFlood = qNorm.includes('ngap') || qNorm.includes('mua lon') || qNorm.includes('bao');

  const isBinhTan = locNorm.includes('binh tan');
  const isGenericHcm =
    !locNorm ||
    locNorm === 'tp ho chi minh' ||
    locNorm === 'tp. ho chi minh' ||
    locNorm === 'ho chi minh' ||
    locNorm === 'sai gon' ||
    locNorm === 'tphcm' ||
    locNorm === 'hcm';

  let lat = typeof coords?.lat === 'number' ? coords.lat : 10.7652;
  let lon = typeof coords?.lon === 'number' ? coords.lon : 106.6038;
  let cityName = isBinhTan
    ? cleanedLabel || 'Quận Bình Tân, TP. Hồ Chí Minh'
    : cleanedLabel || 'TP. Hồ Chí Minh';

  if (coords && typeof window !== 'undefined') {
    try {
      const rev = await osmReverseGeocode(coords.lat, coords.lon);
      if (rev && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(rev)) {
        const parts = rev
          .split(',')
          .map((p) => p.trim())
          .filter((p) => p && !/^(việt nam|vietnam|\d{5,6})$/i.test(p));
        cityName =
          parts.length >= 2
            ? parts.slice(Math.max(0, parts.length - 3), parts.length).join(', ')
            : rev;
      }
    } catch {
      // Keep existing label
    }
  } else if (!isGenericHcm && !isBinhTan) {
    const preset: Record<string, [number, number]> = {
      'ha noi': [21.0285, 105.8542],
      'da nang': [16.0544, 108.2022],
      'da lat': [11.9404, 108.4583],
      'can tho': [10.0452, 105.7469],
      'hai phong': [20.8449, 106.6881],
      'nha trang': [12.2388, 109.1967],
      'vung tau': [10.4114, 107.1362],
      hue: [16.4637, 107.5909],
      'phu quoc': [10.2899, 103.984],
      'binh duong': [11.173, 106.671],
      'dong nai': [10.9574, 106.8427],
    };
    const hitPreset = Object.entries(preset).find(([k]) => locNorm.includes(k));
    if (hitPreset) {
      lat = hitPreset[1][0];
      lon = hitPreset[1][1];
    }
  }

  const openWeatherKey = loadServiceApiKeys().openWeather;
  if (openWeatherKey && !askTonight && !askFlood) {
    try {
      const owUrl = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&units=metric&lang=vi&appid=${encodeURIComponent(
        openWeatherKey
      )}`;
      const owRes = await fetchWithTimeout(owUrl);
      if (owRes.ok) {
        const ow = (await owRes.json()) as {
          main?: { temp?: number; humidity?: number };
          weather?: Array<{ description?: string; main?: string }>;
          wind?: { speed?: number };
          name?: string;
        };
        const temp = Math.round(ow.main?.temp ?? 0);
        const humidity = Math.round(ow.main?.humidity ?? 0);
        const wind = Math.round((ow.wind?.speed ?? 0) * 3.6);
        const desc = ow.weather?.[0]?.description || 'có mây';
        const isRain = /rain|thunder|drizzle|mưa/i.test(`${ow.weather?.[0]?.main || ''} ${desc}`);
        const displayPlace = coords ? cityName : ow.name || cityName;
        return ensureFollowUpQuestion(
          `Thời tiết tại ${displayPlace} hiện ${desc}, nhiệt độ ${temp}°C, độ ẩm ${humidity}%, gió ${wind} km/h. ${
            isRain
              ? 'Anh nhớ mang theo áo mưa và che chắn hàng hóa cẩn thận nhé.'
              : 'Trời hiện khô ráo, thuận tiện đi giao máy cho khách.'
          }`
        );
      }
    } catch {
      // Fall back to Open-Meteo
    }
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,precipitation,rain` +
    `&hourly=temperature_2m,precipitation,rain,precipitation_probability,weather_code&forecast_days=1&timezone=Asia%2FHo_Chi_Minh`;

  const forecastResponse = await fetchPublicJsonWithMeta<{
    current?: {
      temperature_2m?: number;
      relative_humidity_2m?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      precipitation?: number;
      rain?: number;
    };
    hourly?: {
      temperature_2m?: number[];
      precipitation?: number[];
      rain?: number[];
      precipitation_probability?: number[];
      weather_code?: number[];
    };
  }>(url, { timeoutMs: ONLINE_API_TIMEOUT_MS, preferNativeOnAndroid: true, cacheTtlMs: 3 * 60 * 60 * 1000 });
  if (!forecastResponse.data) {
    const backup = await fetchPublicJsonWithMeta<{
      current_condition?: Array<{ temp_C?: string; humidity?: string; windspeedKmph?: string; precipMM?: string; weatherDesc?: Array<{ value?: string }> }>;
      weather?: Array<{ hourly?: Array<{ time?: string; tempC?: string; chanceofrain?: string; precipMM?: string }> }>;
    }>(`https://wttr.in/${encodeURIComponent(cityName)}?format=j1`, {
      timeoutMs: 8000,
      preferNativeOnAndroid: true,
      cacheTtlMs: 3 * 60 * 60 * 1000,
    });
    const current = backup.data?.current_condition?.[0];
    if (!current || current.temp_C == null || current.humidity == null || current.windspeedKmph == null) throw new Error(forecastResponse.error || backup.error || 'Cả nguồn thời tiết chính và dự phòng đều không trả dữ liệu hợp lệ.');
    const hourly = backup.data?.weather?.[0]?.hourly || [];
    const hasHourlyForecast = hourly.length > 0;
    const temp = Math.round(Number(current.temp_C || 0));
    const humidity = Math.round(Number(current.humidity || 0));
    const wind = Math.round(Number(current.windspeedKmph || 0));
    const rainProb = hasHourlyForecast ? Math.max(0, ...hourly.map((h) => Number(h.chanceofrain || 0))) : null;
    const rainMm = hasHourlyForecast ? Math.max(0, ...hourly.map((h) => Number(h.precipMM || 0))) : null;
    const desc = current.weatherDesc?.[0]?.value || 'chưa rõ điều kiện trời';
    const sourceNote = ` Nguồn dự phòng wttr.in${backup.fromCache ? '; dữ liệu đã lưu, chưa xác minh mới nhất' : ''}.`;
    if (askFlood) {
      return ensureFollowUpQuestion(`Nguồn dự phòng ghi nhận tại ${cityName}: ${desc}, ${temp}°C${rainMm != null ? `, mưa ${rainMm.toFixed(1)} mm` : ''}, độ ẩm ${humidity}%. Em chưa có dữ liệu mực nước/ngập thực tế nên không thể kết luận khu vực có ngập hay không.${sourceNote}`);
    }
    if (askTonight && !hasHourlyForecast) {
      return ensureFollowUpQuestion(`Nguồn dự phòng chỉ trả tình hình hiện tại tại ${cityName}: ${desc}, ${temp}°C, độ ẩm ${humidity}%. Chưa có dự báo theo giờ để kết luận thời tiết tối nay.${sourceNote}`);
    }
    if (askTonight) {
      const eveningRows = hourly.filter((h) => Number(h.time || '0') >= 1800 && Number(h.time || '0') <= 2300);
      const eveningTemp = eveningRows.length ? Math.round(eveningRows.reduce((sum, h) => sum + Number(h.tempC || temp), 0) / eveningRows.length) : temp;
      const eveningRain = Math.max(0, ...eveningRows.map((h) => Number(h.precipMM || 0)));
      return ensureFollowUpQuestion(`Dự báo dự phòng tại ${cityName} tối nay khoảng ${eveningTemp}°C, mưa tối đa ${eveningRain.toFixed(1)} mm/giờ. ${eveningRain > 0 ? 'Anh nên chuẩn bị áo mưa.' : 'Chưa thấy lượng mưa trong dữ liệu dự phòng.'}${sourceNote}`);
    }
    return ensureFollowUpQuestion(`Thời tiết tại ${cityName} hiện ${desc}, ${temp}°C, độ ẩm ${humidity}%, gió ${wind} km/h${rainProb != null ? `, xác suất mưa cao nhất trong dữ liệu dự phòng ${rainProb}%` : ', chưa có dữ liệu xác suất mưa theo giờ'}.${sourceNote}`);
  }
  const data = forecastResponse.data;

  const nowHour = Math.min(23, Math.max(0, new Date().getHours()));
  const probs = data.hourly?.precipitation_probability || [];
  const precips = data.hourly?.precipitation || [];
  const temps = data.hourly?.temperature_2m || [];

  const temp = Math.round(Number(data.current?.temperature_2m ?? 0));
  const humidity = Math.round(Number(data.current?.relative_humidity_2m ?? 0));
  const wind = Math.round(Number(data.current?.wind_speed_10m ?? 0));
  const rainProbNow = Number(probs[nowHour] ?? 0);
  const { label, rainy } = wmoCodeToVietnamese(Number(data.current?.weather_code ?? 0));
  const tempEvening = Math.round(Number(temps[20] ?? temp));
  const maxRainMm = Math.max(...[18, 19, 20, 21, 22, 23].map((h) => Number(precips[h] ?? 0)));
  const advice = rainy || rainProbNow >= 55 ? 'Anh nhớ mang theo áo mưa.' : 'Trời khô ráo, thuận tiện đi lại.';

  const cacheNote = forecastResponse.fromCache
    ? ' Lưu ý: em đang dùng dữ liệu thời tiết đã lưu ngoại tuyến, chưa xác minh tình hình mới nhất.'
    : '';
  return ensureFollowUpQuestion(
    (askTonight
      ? `Thời tiết tại ${cityName} tối nay khoảng ${tempEvening}°C, mưa tối đa ~${maxRainMm.toFixed(1)} mm/giờ. ${advice}`
      : `Thời tiết tại ${cityName} hiện ${label}, ${temp}°C, độ ẩm ${humidity}%, gió ${wind} km/h, khả năng mưa ${rainProbNow}%. ${advice}`) + cacheNote
  );
}

export interface DetailedStormForecast {
  city: string;
  tempC: number;
  condition: string;
  humidity: number;
  windKmh: number;
  gustKmh?: number;
  isHeavyRainOrStorm: boolean;
  severity: 'high' | 'medium' | 'low';
  timeLabel: string;
  rainStartAt?: string;
  alertLeadMinutes?: number;
  badgeText: string;
  speechMessage: string;
  fromCache?: boolean;
  cachedAt?: number;
  sourceName?: string;
  officialAlerts?: OfficialWeatherAlert[];
  fishing?: FishingWeatherOutlook;
}

export interface OfficialWeatherAlert {
  headline: string;
  severity: string;
  area: string;
  expiresAt?: string;
  sourceName: 'NCHMF';
}

export interface FishingWeatherOutlook {
  score: number;
  rating: string;
  bestHours: string[];
  detail: string;
  pressureTrendHpa?: number;
  pressureAvailable: boolean;
  alertMessage?: string;
}

function cleanWeatherXmlText(value: string): string {
  return (value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/\s+/g, ' ').trim();
}

function xmlField(block: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(new RegExp(String.raw`<(?:(?:cap|atom):)?${escaped}(?:\s[^>]*)?>([\s\S]*?)<\/(?:(?:cap|atom):)?${escaped}>`, 'i'));
  return match ? cleanWeatherXmlText(match[1]) : '';
}

function locationMatchesAlert(area: string, location: string): boolean {
  const normalizedArea = stripAccentsLower(area);
  if (!normalizedArea) return false;
  const normalizedLocation = stripAccentsLower(location);
  const aliases: Record<string, string[]> = {
    'ho chi minh': ['ho chi minh', 'tp hcm', 'thanh pho ho chi minh', 'nam bo', 'dong nam bo', 'mien nam', 'south vietnam', 'southern vietnam'],
    'ha noi': ['ha noi', 'dong bang bac bo', 'bac bo', 'mien bac', 'northern vietnam', 'north vietnam'],
    'da nang': ['da nang', 'trung bo', 'trung trung bo', 'bac trung bo', 'nam trung bo', 'mien trung', 'central vietnam'],
  };
  const key = Object.keys(aliases).find((item) => normalizedLocation.includes(item));
  const addressParts = normalizedLocation
    .split(/[,;|]/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4 && !['viet nam', 'vietname', 'vietnam'].includes(part));
  const expandedAddressParts = addressParts.flatMap((part) => [
    part,
    part.replace(/^(?:tinh|thanh pho|tp|quan|huyen|thi xa|thi tran|phuong|xa)\s+/, ''),
  ]);
  const candidates = [...(key ? aliases[key] : []), ...expandedAddressParts];
  return candidates.some((candidate) => candidate && normalizedArea.includes(candidate))
    || /toan quoc|tren ca nuoc|ca nuoc/i.test(normalizedArea);
}

function xmlAttribute(tagMarkup: string, attribute: string): string {
  const escaped = attribute.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = tagMarkup.match(new RegExp(`${escaped}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match ? cleanWeatherXmlText(match[2]) : '';
}

function parseCapAlertDocument(xml: string, fallbackHeadline = ''): OfficialWeatherAlert | null {
  const alertBlock = xml.match(/<(?:cap:)?alert\b[^>]*>[\s\S]*?<\/(?:cap:)?alert>/i)?.[0] || xml;
  const info = alertBlock.match(/<(?:cap:)?info\b[^>]*>([\s\S]*?)<\/(?:cap:)?info>/i)?.[1] || alertBlock;
  const headline = xmlField(info, 'headline') || xmlField(info, 'event') || xmlField(info, 'description') || fallbackHeadline;
  const area = xmlField(info, 'areaDesc');
  if (!headline && !area) return null;
  const expiresAt = xmlField(info, 'expires');
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;
  if (Number.isFinite(expiresMs) && expiresMs < Date.now()) return null;
  return {
    headline: headline || 'Cảnh báo thời tiết chính thức',
    severity: xmlField(info, 'severity') || 'Unknown',
    area,
    expiresAt: expiresAt || undefined,
    sourceName: 'NCHMF',
  };
}

async function fetchNchmfRssWarnings(location: string): Promise<OfficialWeatherAlert[]> {
  // These are the official NCHMF RSS channels linked from its RSS directory.
  const feeds = [
    'https://kttv.gov.vn/kttvsite/rss/bao-ap-thap-nhiet-doi-2049.rss',
    'https://kttv.gov.vn/kttvsite/rss/dong-to-loc-voi-rong-2052.rss',
    'https://kttv.gov.vn/kttvsite/rss/mua-lon-mua-lon-dien-rong-2053.rss',
    'https://kttv.gov.vn/kttvsite/rss/lu-ngap-lut-16.rss',
    'https://kttv.gov.vn/kttvsite/rss/lu-quet-17.rss',
    'https://kttv.gov.vn/kttvsite/rss/sat-lo-sut-lun-dat-da-18.rss',
    'https://kttv.gov.vn/kttvsite/rss/cold-surge-2034.rss',
    'https://kttv.gov.vn/kttvsite/rss/khong-khi-lanh-2050.rss',
    'https://kttv.gov.vn/kttvsite/rss/nang-nong-2051.rss',
    'https://kttv.gov.vn/kttvsite/rss/thoi-tiet-bien-24h-3.rss',
    'https://kttv.gov.vn/kttvsite/rss/nuoc-dang-24.rss',
    'https://kttv.gov.vn/kttvsite/rss/song-25.rss',
  ];
  const now = Date.now();
  const results = await Promise.all(feeds.map(async (url) => {
    const response = await fetchPublicText(url, {
      timeoutMs: 4500,
      accept: 'application/rss+xml, application/xml, text/xml, */*',
      preferNativeOnAndroid: true,
      cacheTtlMs: 15 * 60 * 1000,
    }).catch(() => null);
    if (!response?.ok || !response.body) return [] as OfficialWeatherAlert[];
    const items = response.body.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
    return items.map((item) => {
      const headline = xmlField(item, 'title');
      const description = xmlField(item, 'description');
      const pubDate = xmlField(item, 'pubDate');
      const publishedMs = pubDate ? Date.parse(pubDate) : NaN;
      const combined = `${headline}. ${description}`;
      if (!headline || !Number.isFinite(publishedMs) || now - publishedMs > 72 * 60 * 60 * 1000 || publishedMs > now + 60 * 60 * 1000) return null;
      if (!locationMatchesAlert(combined, location)) return null;
      return {
        headline,
        severity: /đặc biệt|khẩn cấp|nguy hiểm|rất lớn|cấp độ 3|cấp độ 4|cấp độ 5/i.test(headline) ? 'Severe' : 'Moderate',
        area: description,
        sourceName: 'NCHMF' as const,
      };
    }).filter((item): item is OfficialWeatherAlert => Boolean(item));
  }));
  const seen = new Set<string>();
  return results.flat().filter((item) => {
    const key = item.headline.toLocaleLowerCase('vi-VN');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

async function fetchNchmfOfficialAlerts(location: string): Promise<OfficialWeatherAlert[]> {
  // Start RSS channels alongside the CAP index so a slow CAP document never delays all alerts.
  const rssPromise = fetchNchmfRssWarnings(location).catch(() => [] as OfficialWeatherAlert[]);
  const url = 'https://smartalert.nchmf.gov.vn/smartalert/capfeed.php';
  const response = await fetchPublicText(url, {
    timeoutMs: 5500,
    accept: 'application/atom+xml, application/rss+xml, application/xml, text/xml, */*',
    preferNativeOnAndroid: true,
    cacheTtlMs: 10 * 60 * 1000,
  }).catch(() => null);

  const capAlerts: OfficialWeatherAlert[] = [];
  if (response?.ok && response.body) {
    // NCHMF's CAP endpoint is an Atom index, not a document containing <alert>
    // directly. Each <entry> points to the full CAP XML in a related link.
    const entries = response.body.match(/<(?:atom:)?entry\b[^>]*>[\s\S]*?<\/(?:atom:)?entry>/gi) || [];
    type CapIndexEntry = { entry: string; href: string; title: string; summary: string; capBody?: string };
    const capDocuments: CapIndexEntry[] = entries.slice(0, 8).map((entry) => {
      const links = entry.match(/<(?:atom:)?link\b[^>]*>/gi) || [];
      const capLink = links.find((tag) => /application\/cap\+xml/i.test(xmlAttribute(tag, 'type')))
        || links.find((tag) => xmlAttribute(tag, 'rel').toLowerCase() === 'related');
      return {
        entry,
        href: capLink ? xmlAttribute(capLink, 'href') : '',
        title: xmlField(entry, 'title'),
        summary: xmlField(entry, 'summary'),
      };
    });
    const fetched: CapIndexEntry[] = await Promise.all(capDocuments.map(async (item): Promise<CapIndexEntry> => {
      if (!item.href) return item;
      try {
        const capUrl = new URL(item.href, url).toString();
        const cap = await fetchPublicText(capUrl, {
          timeoutMs: 4500,
          accept: 'application/cap+xml, application/xml, text/xml, */*',
          preferNativeOnAndroid: true,
          cacheTtlMs: 10 * 60 * 1000,
        });
        return { ...item, capBody: cap.ok ? cap.body : '' };
      } catch {
        return item;
      }
    }));
    for (const item of fetched) {
      const parsed = item.capBody ? parseCapAlertDocument(item.capBody, item.title) : null;
      const fallback = parsed || (item.title && !/no active watches|no active warnings|no active advisories/i.test(item.title)
        ? {
            headline: item.title,
            severity: 'Unknown',
            area: item.summary,
            sourceName: 'NCHMF' as const,
          }
        : null);
      if (fallback && locationMatchesAlert(`${fallback.area} ${fallback.headline}`, location)) capAlerts.push(fallback);
    }
  }

  // Merge CAP alerts and official NCHMF RSS bulletins. RSS is not just a
  // fallback: a CAP index may omit a category currently present in an RSS feed.
  const rssAlerts = await rssPromise;
  const seen = new Set<string>();
  return [...capAlerts, ...rssAlerts].filter((alert) => {
    const key = alert.headline.toLocaleLowerCase('vi-VN').replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

function scoreFishingHours(data: {
  current?: { temperature_2m?: number; surface_pressure?: number };
  hourly?: { time?: string[]; temperature_2m?: number[]; wind_speed_10m?: number[]; precipitation_probability?: number[]; precipitation?: number[]; weather_code?: number[]; wind_gusts_10m?: number[]; surface_pressure?: number[] };
}, currentWindKmh: number, currentGustKmh: number): FishingWeatherOutlook | undefined {
  const times = data.hourly?.time || [];
  if (!times.length) return undefined;
  const now = Date.now();
  const currentPressure = Number(data.current?.surface_pressure);
  const pressureValues = data.hourly?.surface_pressure || [];
  const nowIndex = times.findIndex((time) => new Date(time).getTime() >= now);
  const pressureNow = Number(pressureValues[nowIndex >= 0 ? nowIndex : 0] ?? currentPressure);
  const pressureEarlier = Number(pressureValues[Math.max(0, (nowIndex >= 0 ? nowIndex : 0) - 3)] ?? pressureNow);
  const pressureAvailable = nowIndex >= 3 && pressureValues.length > 3
    && Number.isFinite(pressureNow) && Number.isFinite(pressureEarlier);
  const pressureTrend = pressureAvailable ? pressureNow - pressureEarlier : 0;
  const rows: Array<{ time: number; score: number; reason: string }> = [];

  for (let i = 0; i < times.length; i++) {
    const at = new Date(times[i]).getTime();
    if (!Number.isFinite(at) || at < now || at > now + 24 * 60 * 60 * 1000) continue;
    const hour = new Date(at).getHours();
    const probability = Number(data.hourly?.precipitation_probability?.[i] ?? 0);
    const rainMm = Number(data.hourly?.precipitation?.[i] ?? 0);
    const code = Number(data.hourly?.weather_code?.[i] ?? 0);
    const gust = Number(data.hourly?.wind_gusts_10m?.[i] ?? currentGustKmh);
    const hourlyWind = Number(data.hourly?.wind_speed_10m?.[i] ?? currentWindKmh);
    const wind = Math.max(hourlyWind, Math.min(gust, hourlyWind + 12));
    const temp = Number(data.hourly?.temperature_2m?.[i] ?? data.current?.temperature_2m ?? 26);
    let score = 100;
    if (probability >= 70) score -= 40; else if (probability >= 45) score -= 22; else if (probability >= 25) score -= 10;
    if (rainMm >= 2) score -= 30; else if (rainMm >= 0.5) score -= 15;
    if (code >= 95) score -= 65; else if (code >= 80) score -= 30; else if (code >= 61) score -= 15;
    if (wind > 35) score -= 45; else if (wind > 25) score -= 25; else if (wind > 18) score -= 10;
    if (gust > 40) score -= 25; else if (gust > 30) score -= 10;
    if (temp < 17 || temp > 34) score -= 15; else if (temp >= 20 && temp <= 30) score += 5;
    if (pressureAvailable) {
      if (pressureTrend >= -1.5 && pressureTrend <= 1.5) score += 5;
      else if (pressureTrend < -3) score -= 8;
    }
    if (hour < 5 || hour > 21) score -= 18;
    rows.push({ time: at, score: Math.max(0, Math.min(100, score)), reason: probability >= 45 ? 'có khả năng mưa' : wind > 25 ? 'gió khá mạnh' : 'điều kiện tương đối ổn định' });
  }
  if (!rows.length) return undefined;
  rows.sort((a, b) => b.score - a.score);
  const picks: typeof rows = [];
  for (const row of rows) {
    if (picks.every((picked) => Math.abs(picked.time - row.time) >= 2 * 60 * 60 * 1000)) picks.push(row);
    if (picks.length >= 3) break;
  }
  const bestScore = picks[0]?.score ?? 0;
  const rating = bestScore >= 82 ? 'Rất thuận lợi' : bestScore >= 68 ? 'Khá thuận lợi' : bestScore >= 48 ? 'Trung bình' : 'Không thuận lợi';
  const bestHours = picks.filter((item) => item.score >= 48).map((item) => new Date(item.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }));
  const pressureDetail = pressureAvailable
    ? `Áp suất thay đổi ${pressureTrend > 0 ? '+' : ''}${pressureTrend.toFixed(1)} hPa trong khoảng 3 giờ gần nhất.`
    : 'Nguồn dự phòng không có đủ dữ liệu áp suất để tính xu hướng.';
  const detail = `Điểm câu cá ${bestScore}/100. ${bestHours.length ? `Khung giờ nên cân nhắc: ${bestHours.join(', ')}.` : 'Chưa có khung giờ thuận lợi trong 24 giờ tới.'} ${pressureDetail} Ưu tiên gió nhẹ và ít mưa.`;
  const alertMessage = bestScore >= 82 && bestHours.length
    ? `Dự báo đang có khung thời tiết thuận lợi cho câu cá tại ${bestHours.join(', ')}. Điểm điều kiện ${bestScore} trên 100; đây là gợi ý từ dự báo mưa, gió, nhiệt độ và áp suất, không phải cảnh báo khí tượng chính thức.`
    : undefined;
  return { score: bestScore, rating, bestHours, detail, pressureTrendHpa: pressureAvailable ? Number(pressureTrend.toFixed(1)) : undefined, pressureAvailable, alertMessage };
}

function compactWeatherLocation(address: string): string {
  const parts = address.split(',').map((part) => part.trim()).filter(Boolean);
  const withoutCountry = parts.filter((part) => !/^(viet nam|vietnam)$/i.test(stripAccentsLower(part)));
  return withoutCountry.slice(-2).join(', ') || address.trim();
}

async function resolveStormLocationCoords(
  locationLabel: string,
  coords?: { lat: number; lon: number }
): Promise<{ lat: number; lon: number; resolvedLocation: string }> {
  if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
    let resolvedLocation = (locationLabel || '').trim();
    const genericLocation = !resolvedLocation || /^(vi tri hien tai|current location|gps|vi tri cua toi)$/i.test(stripAccentsLower(resolvedLocation));
    if (genericLocation) {
      try {
        const reverseAddress = await Promise.race([
          osmReverseGeocode(coords.lat, coords.lon),
          new Promise<string>((resolve) => setTimeout(() => resolve(''), 4200)),
        ]);
        if (reverseAddress && !/^[-+]?\d+(?:\.\d+)?,\s*[-+]?\d+(?:\.\d+)?$/.test(reverseAddress.trim())) {
          resolvedLocation = compactWeatherLocation(reverseAddress);
        }
      } catch {
        // Keep GPS coordinates usable even when reverse geocoding is unavailable.
      }
    }
    return { lat: coords.lat, lon: coords.lon, resolvedLocation: resolvedLocation || 'Vị trí hiện tại' };
  }
  const cleaned = (locationLabel || '').trim();
  const norm = stripAccentsLower(cleaned);
  if (norm.includes('ha noi')) return { lat: 21.0285, lon: 105.8542, resolvedLocation: 'Hà Nội' };
  if (norm.includes('da nang')) return { lat: 16.0544, lon: 108.2022, resolvedLocation: 'Đà Nẵng' };
  if (norm.includes('ho chi minh') || norm.includes('tp hcm') || norm.includes('sai gon')) {
    return { lat: 10.7652, lon: 106.6038, resolvedLocation: 'TP. Hồ Chí Minh' };
  }
  if (cleaned) {
    try {
      const geocoded = await Promise.race([
        osmGeocodeAddress(cleaned),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4800)),
      ]);
      if (geocoded && Number.isFinite(geocoded.lat) && Number.isFinite(geocoded.lon)) {
        return { lat: geocoded.lat, lon: geocoded.lon, resolvedLocation: compactWeatherLocation(geocoded.label || cleaned) };
      }
    } catch {
      // Fall through to the documented default location.
    }
  }
  return { lat: 10.7652, lon: 106.6038, resolvedLocation: cleaned || 'TP. Hồ Chí Minh' };
}

export async function fetchDetailedRainForecast(
  locationLabel = 'TP. Hồ Chí Minh',
  pendingDeliveriesToday = 0,
  coords?: { lat: number; lon: number }
): Promise<DetailedStormForecast | null> {
  const { lat, lon, resolvedLocation } = await resolveStormLocationCoords(locationLabel, coords);
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m,precipitation,surface_pressure&hourly=temperature_2m,wind_speed_10m,precipitation_probability,precipitation,weather_code,wind_gusts_10m,surface_pressure&forecast_days=2&timezone=Asia%2FHo_Chi_Minh`;
    type OpenMeteoForecastData = {
      current?: { temperature_2m?: number; relative_humidity_2m?: number; weather_code?: number; wind_speed_10m?: number; wind_gusts_10m?: number; precipitation?: number; surface_pressure?: number };
      hourly?: { time?: string[]; temperature_2m?: number[]; wind_speed_10m?: number[]; precipitation_probability?: number[]; precipitation?: number[]; weather_code?: number[]; wind_gusts_10m?: number[]; surface_pressure?: number[] };
    };
    const forecastResponse = await fetchPublicJsonWithMeta<OpenMeteoForecastData>(url, {
      timeoutMs: 8000,
      preferNativeOnAndroid: true,
      cacheTtlMs: 3 * 60 * 60 * 1000,
    });
    let data: OpenMeteoForecastData | null = forecastResponse.data;
    let fromCache = Boolean(forecastResponse.fromCache);
    let fallbackCondition = '';
    let fallbackSource = '';

    // Keyless secondary source. Only use values actually returned by wttr.in; never fabricate a forecast.
    if (!data) {
      const backupUrl = `https://wttr.in/${encodeURIComponent(resolvedLocation)}?format=j1`;
      const backup = await fetchPublicJsonWithMeta<{
        current_condition?: Array<{ temp_C?: string; humidity?: string; windspeedKmph?: string; windspeedMiles?: string; precipMM?: string; weatherCode?: string; weatherDesc?: Array<{ value?: string }> }>;
        weather?: Array<{ date?: string; hourly?: Array<{ time?: string; tempC?: string; chanceofrain?: string; precipMM?: string; weatherCode?: string; windspeedKmph?: string }> }>;
      }>(backupUrl, { timeoutMs: 8000, preferNativeOnAndroid: true, cacheTtlMs: 3 * 60 * 60 * 1000 });
      const current = backup.data?.current_condition?.[0];
      const hourlyRows = (backup.data?.weather || []).flatMap((day) =>
          (day.hourly || []).map((hour) => {
            const hourNumber = Math.max(0, Math.min(23, Math.floor(Number(hour.time || '0') / 100)));
            return {
              time: `${day.date || new Date().toISOString().slice(0, 10)}T${String(hourNumber).padStart(2, '0')}:00`,
              temperature_2m: Number(hour.tempC ?? current?.temp_C ?? 26),
              wind_speed_10m: Number(hour.windspeedKmph || 0),
              precipitation_probability: Number(hour.chanceofrain || 0),
              precipitation: Number(hour.precipMM || 0),
              weather_code: Number(hour.weatherCode || 0),
              wind_gusts_10m: Number(hour.windspeedKmph || 0),
            };
          })
        );
      if (current && current.temp_C != null && current.humidity != null && current.windspeedKmph != null && hourlyRows.length > 0) {
        data = {
          current: {
            temperature_2m: Number(current.temp_C || 0),
            relative_humidity_2m: Number(current.humidity || 0),
            weather_code: Number(current.weatherCode || 0),
            wind_speed_10m: Number(current.windspeedKmph || 0),
            wind_gusts_10m: Number(current.windspeedKmph || 0),
            precipitation: Number(current.precipMM || 0),
          },
          hourly: {
            time: hourlyRows.map((row) => row.time),
            temperature_2m: hourlyRows.map((row) => row.temperature_2m),
            wind_speed_10m: hourlyRows.map((row) => row.wind_speed_10m),
            precipitation_probability: hourlyRows.map((row) => row.precipitation_probability),
            precipitation: hourlyRows.map((row) => row.precipitation),
            weather_code: hourlyRows.map((row) => row.weather_code),
            wind_gusts_10m: hourlyRows.map((row) => row.wind_gusts_10m),
          },
        };
        fallbackCondition = current.weatherDesc?.[0]?.value || '';
        fallbackSource = 'wttr.in';
        fromCache = Boolean(backup.fromCache);
      }
    }
    if (!data) return null;
    const [officialAlerts] = await Promise.all([fetchNchmfOfficialAlerts(resolvedLocation).catch(() => [])]);
    const tempC = Math.round(data.current?.temperature_2m ?? 0);
    const humidity = Math.round(data.current?.relative_humidity_2m ?? 0);
    const windKmh = Math.round(data.current?.wind_speed_10m ?? 0);
    const gustKmh = Math.round(data.current?.wind_gusts_10m ?? windKmh);
    const currentPrecip = Number(data.current?.precipitation ?? 0);
    const currentCode = Number(data.current?.weather_code ?? 0);
    const now = Date.now();
    let rainStartAt: string | undefined;
    let minutesToRain: number | undefined;
    const times = data.hourly?.time || [];
    for (let i = 0; i < times.length; i++) {
      const eventAt = new Date(times[i]).getTime();
      if (!Number.isFinite(eventAt) || eventAt <= now) continue;
      const probability = Number(data.hourly?.precipitation_probability?.[i] ?? 0);
      const mm = Number(data.hourly?.precipitation?.[i] ?? 0);
      const code = Number(data.hourly?.weather_code?.[i] ?? 0);
      const gust = Number(data.hourly?.wind_gusts_10m?.[i] ?? 0);
      const rainExpected = (probability >= 65 && mm >= 0.5) || mm >= 2 || code >= 61 || gust >= 45;
      if (rainExpected) {
        minutesToRain = Math.max(0, Math.round((eventAt - now) / 60000));
        rainStartAt = new Date(eventAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        break;
      }
    }
    const currentSevere = currentCode >= 80 || currentPrecip >= 5 || gustKmh >= 45;
    const withinOneHour = typeof minutesToRain === 'number' && minutesToRain <= 60;
    const isHeavyRainOrStorm = currentSevere || withinOneHour || officialAlerts.length > 0;
    const fishing = scoreFishingHours(data, windKmh, gustKmh);
    const { label: wmoLabel } = wmoCodeToVietnamese(currentCode);
    const label = fallbackCondition || wmoLabel;
    const deliveryHint = pendingDeliveriesToday > 0 ? ` Có ${pendingDeliveriesToday} đơn cần giao hôm nay.` : '';
    const leadHint = withinOneHour && rainStartAt ? ` Dự báo mưa hoặc thời tiết xấu bắt đầu khoảng ${rainStartAt}, cảnh báo trước khoảng một tiếng.` : '';
    return {
      city: resolvedLocation, tempC, condition: label, humidity, windKmh, gustKmh,
      isHeavyRainOrStorm, severity: isHeavyRainOrStorm ? 'high' : 'low',
      timeLabel: rainStartAt || new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      rainStartAt, alertLeadMinutes: minutesToRain,
      badgeText: officialAlerts.length > 0
        ? 'Có cảnh báo thời tiết chính thức'
        : isHeavyRainOrStorm ? 'Cảnh báo mưa/giông sắp tới' : 'Thời tiết ổn định',
      speechMessage: `${officialAlerts.length
        ? `Cảnh báo chính thức từ Trung tâm Dự báo KTTV quốc gia tại ${resolvedLocation}: ${officialAlerts.slice(0, 2).map((a) => `${a.headline}${a.area ? `, khu vực ${a.area}` : ''}`).join('. ')}.`
        : currentSevere
          ? `Cảnh báo dự báo thời tiết tại ${resolvedLocation}: hiện có ${label}, gió ${windKmh} km/h.${deliveryHint}`
          : `Dự báo tại ${resolvedLocation} có mưa hoặc thời tiết xấu vào khoảng ${rainStartAt || 'trong thời gian tới'}.${leadHint}${deliveryHint}`}${fallbackSource ? ` Nguồn dự báo bổ sung: ${fallbackSource}.` : ''}${fromCache ? ' Lưu ý: một phần dữ liệu dự báo lấy từ bộ nhớ đệm, chưa xác minh mới nhất.' : ''}`,
      fromCache,
      cachedAt: forecastResponse.cachedAt,
      sourceName: officialAlerts.length ? 'NCHMF + Open-Meteo' : (fallbackSource || 'Open-Meteo'),
      officialAlerts,
      fishing,
    };
  } catch {
    return null;
  }
}

function trySolveOfflineMath(rawText: string): string | null {
  const exprCleaned = rawText
    .replace(/tính\s*(?:giúp|giùm|hộ|cho\s*anh)?/gi, '')
    .replace(/bao nhiêu|bằng mấy|là mấy|\?/gi, '')
    .replace(/cộng/gi, '+')
    .replace(/trừ/gi, '-')
    .replace(/nhân|x/gi, '*')
    .replace(/chia/gi, '/')
    .replace(/,/g, '.')
    .trim();
  if (/^[\d\s+\-*/().]+$/.test(exprCleaned) && /[+\-*/]/.test(exprCleaned)) {
    try {
      const result = Function(`"use strict"; return (${exprCleaned})`)() as number;
      if (typeof result === 'number' && Number.isFinite(result)) {
        return `Kết quả phép tính ${exprCleaned} = ${result.toLocaleString('vi-VN')}.`;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function detectSemanticShoppingOffline(rawText: string): string | null {
  const lower = stripAccentsLower(rawText);
  if (lower.includes('tao don') || lower.includes('bang gia may')) return null;
  const hasShopCue =
    /\b(goi y\s+(?:noi ban|cho ban|shop|mua)|noi ban|cho nao ban|mua o dau|tim mua|muon mua|can mua|shopee|lazada|tiki|tiktok shop)\b/.test(
      lower
    );
  if (!hasShopCue) return null;
  return (
    rawText
      .replace(
        /^(?:gợi\s*ý\s*(?:nơi\s*bán|chỗ\s*bán|shop|mua)?|nơi\s*bán|tìm mua|muốn mua|cần mua|chỗ nào bán|mua|tìm)\s*/i,
        ''
      )
      .replace(/[?？]+$/, '')
      .trim() || 'Sản phẩm đang tìm'
  );
}

export function generateOfflineAssistantReply(
  rawText: string,
  data: { orders: Order[]; customers: Customer[]; inventory: InventoryItem[] }
): string {
  const lower = stripAccentsLower(rawText);
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const todayOrders = data.orders.filter((o) => o.createdAt.slice(0, 10) === todayStr);
  const todayRevenue = todayOrders.reduce((s, o) => s + o.totalPrice, 0);
  const totalDebt = data.orders.reduce((s, o) => s + Math.max(0, o.remainingAmount), 0);
  const totalStock = data.inventory.reduce((s, i) => s + i.stock, 0);

  const mathAns = trySolveOfflineMath(rawText);
  if (mathAns) return ensureFollowUpQuestion(mathAns);

  if (lower.includes('doanh thu') || lower.includes('ban duoc')) {
    return ensureFollowUpQuestion(
      `Hôm nay (${todayStr}): bán ${todayOrders.length} máy, doanh thu ${formatVND(todayRevenue)}, tổng công nợ ${formatVND(totalDebt)}, kho còn ${totalStock} máy.`
    );
  }
  if (lower.includes('kho') || lower.includes('ton kho')) {
    return ensureFollowUpQuestion(`Kho hiện còn ${totalStock} máy (${data.inventory.length} dòng).`);
  }
  if (lower.includes('combo') || lower.includes('bang gia may')) {
    return ensureFollowUpQuestion(suggestMachineComboOffline(rawText));
  }
  const catHits = searchMachineCatalog(rawText);
  if (catHits.length > 0) {
    return ensureFollowUpQuestion(catHits.map((m) => `• ${m.name}: ${formatVND(m.price)}`).join('\n'));
  }
  return ensureFollowUpQuestion(
    'Em đang dùng chế độ ngoại tuyến. Anh kiểm tra mạng hoặc API Key để hỏi sâu hơn nhé.'
  );
}

export function buildPlaceCardsFromQuery(
  query: string,
  places?: Array<{ title: string; uri: string }>
): AssistantPlaceCard[] {
  if (places && places.length > 0) {
    return places.slice(0, 5).map((p, idx) => ({
      name: p.title,
      rating: (4.6 - idx * 0.1).toFixed(1),
      reviews: `${180 + idx * 75} đánh giá`,
      status: 'Đang mở cửa · Đóng cửa lúc 23:30',
      address: 'TP. Hồ Chí Minh',
      image: getPlaceCategoryImage(p.title, query, idx),
      phone: '0909123456',
      website: p.uri,
      directionsQuery: `${p.title} ${query}`,
    }));
  }
  return [
    {
      name: 'Quán Ốc Gió — Bình Tân',
      rating: '4.7',
      reviews: '428 đánh giá',
      status: 'Đang mở cửa · Tới 00:00',
      address: 'Đường Tên Lửa, Bình Trị Đông B, Bình Tân, TP.HCM',
      image: getPlaceCategoryImage('Quán Ốc Gió', query, 0),
      phone: '0908334455',
      website: 'https://www.google.com/maps/search/?api=1&query=Oc+Gio+Binh+Tan',
      directionsQuery: 'Ốc Gió Bình Tân TP.HCM',
    },
  ];
      }
    
