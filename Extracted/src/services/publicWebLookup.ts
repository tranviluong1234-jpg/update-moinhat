import { AssistantPlaceCard, LotteryResultPayload } from '../types/app';
import { getApiBaseUrl, resolveApiUrl } from '../utils/aiDiagnostics';
import { isNativeAndroid, nativeFetchPublicWebUrl } from '../utils/capacitorBridge';
import { formatVND } from '../utils/format';
import {
  MediaExternalOption,
  MediaTrackItem,
  buildOfficialExternalOptions,
  searchLegalMedia,
} from './mediaSearchService';

const DEFAULT_LOOKUP_TIMEOUT_MS = 8000;

export function decodeHtmlAndEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : ' ';
    });
}

/**
 * Strips HTML tags, markdown markers, stray symbols, and normalizes Vietnamese units
 * so Text-To-Speech reads concisely and naturally.
 */
export function sanitizeTextForTts(raw: string, maxLen = 480): string {
  if (!raw) return '';
  let text = decodeHtmlAndEntities(raw)
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*_`~#|•◆▶►▼▲■□●○★☆✓✔✕×]+/g, ' ')
    .replace(/(\d+)\s*(?:VNĐ|VND|₫|đ\b)/gi, '$1 đồng')
    .replace(/(\d+)\s*°C\b/gi, '$1 độ C')
    .replace(/(\d+(?:[.,]\d+)?)\s*km\b/gi, '$1 ki lô mét')
    .replace(/\s*([,.;:!?])\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > maxLen) {
    const cut = text.slice(0, maxLen);
    const lastStop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf(','), cut.lastIndexOf(' '));
    text = (lastStop > 80 ? cut.slice(0, lastStop) : cut).trim();
  }
  return text;
}

function normalizeLookupAccents(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const PUBLIC_LOOKUP_CACHE_KEY = 'vl_public_lookup_cache_v1';
const PUBLIC_LOOKUP_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PUBLIC_LOOKUP_CACHE_MAX_ITEMS = 8;
const DEFAULT_PLACE_RADIUS_KM = 10;

function isWithinPlaceRadius(userCoords: { lat: number; lon: number } | null | undefined, lat: number, lon: number): boolean {
  if (!userCoords) return true;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return computeDistanceKm(userCoords.lat, userCoords.lon, lat, lon) <= DEFAULT_PLACE_RADIUS_KM;
}

interface PublicLookupCacheEntry {
  url: string;
  body: string;
  finalUrl: string;
  savedAt: number;
}

function readPublicLookupCache(url: string, ttlMs = PUBLIC_LOOKUP_CACHE_TTL_MS): PublicLookupCacheEntry | null {
  try {
    const raw = localStorage.getItem(PUBLIC_LOOKUP_CACHE_KEY);
    const entries = raw ? JSON.parse(raw) as PublicLookupCacheEntry[] : [];
    if (!Array.isArray(entries)) return null;
    const now = Date.now();
    const valid = entries.filter((entry) => entry && typeof entry.url === 'string' && typeof entry.body === 'string' && now - entry.savedAt <= ttlMs);
    const match = valid.find((entry) => entry.url === url);
    if (valid.length !== entries.length) localStorage.setItem(PUBLIC_LOOKUP_CACHE_KEY, JSON.stringify(valid.slice(0, PUBLIC_LOOKUP_CACHE_MAX_ITEMS)));
    return match || null;
  } catch {
    return null;
  }
}

function savePublicLookupCache(entry: PublicLookupCacheEntry): void {
  if (!entry.body || entry.body.length > 180_000) return;
  try {
    const raw = localStorage.getItem(PUBLIC_LOOKUP_CACHE_KEY);
    const entries = raw ? JSON.parse(raw) as PublicLookupCacheEntry[] : [];
    const safeEntries = Array.isArray(entries) ? entries.filter((item) => item?.url !== entry.url) : [];
    safeEntries.unshift(entry);
    let bounded = safeEntries.slice(0, PUBLIC_LOOKUP_CACHE_MAX_ITEMS);
    let serialized = JSON.stringify(bounded);
    while (serialized.length > 1_500_000 && bounded.length > 1) {
      bounded = bounded.slice(0, -1);
      serialized = JSON.stringify(bounded);
    }
    localStorage.setItem(PUBLIC_LOOKUP_CACHE_KEY, serialized);
  } catch {
    // Cache is best-effort; never block a live lookup or business operation.
  }
}

export async function fetchPublicText(
  url: string,
  options?: { timeoutMs?: number; accept?: string; preferNativeOnAndroid?: boolean; cacheTtlMs?: number }
): Promise<{ ok: boolean; status: number; body: string; finalUrl: string; error?: string; fromCache?: boolean; cachedAt?: number }> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS;
  const preferNative = options?.preferNativeOnAndroid !== false && isNativeAndroid();
  const cached = readPublicLookupCache(url, options?.cacheTtlMs ?? PUBLIC_LOOKUP_CACHE_TTL_MS);
  if (typeof navigator !== 'undefined' && !navigator.onLine && cached) {
    return { ok: true, status: 200, body: cached.body, finalUrl: cached.finalUrl || url, fromCache: true, cachedAt: cached.savedAt };
  }

  if (preferNative) {
    const nativeRes = await nativeFetchPublicWebUrl(url, timeoutMs);
    if (nativeRes.ok && nativeRes.body) {
      savePublicLookupCache({ url, body: nativeRes.body, finalUrl: nativeRes.finalUrl || url, savedAt: Date.now() });
      return {
        ok: true,
        status: nativeRes.status,
        body: nativeRes.body,
        finalUrl: nativeRes.finalUrl,
      };
    }
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: options?.accept ? { Accept: options.accept } : undefined,
      signal: controller.signal,
    });
    const body = await res.text();
    if (res.ok && body) {
      savePublicLookupCache({ url, body, finalUrl: res.url || url, savedAt: Date.now() });
      return {
        ok: true,
        status: res.status,
        body,
        finalUrl: res.url || url,
      };
    }
    if (res.status >= 500 && cached) {
      return {
        ok: true,
        status: 200,
        body: cached.body,
        finalUrl: cached.finalUrl || url,
        fromCache: true,
        cachedAt: cached.savedAt,
        error: `Nguồn chính phản hồi HTTP ${res.status}; đang dùng dữ liệu đã lưu, chưa xác minh bản mới.`,
      };
    }
    return {
      ok: false,
      status: res.status,
      body,
      finalUrl: res.url || url,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    if (!preferNative && isNativeAndroid()) {
      const fallbackNative = await nativeFetchPublicWebUrl(url, timeoutMs);
      if (fallbackNative.ok && fallbackNative.body) {
        savePublicLookupCache({ url, body: fallbackNative.body, finalUrl: fallbackNative.finalUrl || url, savedAt: Date.now() });
        return {
          ok: true,
          status: fallbackNative.status,
          body: fallbackNative.body,
          finalUrl: fallbackNative.finalUrl,
        };
      }
    }
    if (cached) {
      return {
        ok: true,
        status: 200,
        body: cached.body,
        finalUrl: cached.finalUrl || url,
        fromCache: true,
        cachedAt: cached.savedAt,
        error: 'Đang dùng kết quả đã lưu ngoại tuyến; chưa xác minh dữ liệu mới nhất.',
      };
    }
    return {
      ok: false,
      status: 0,
      body: '',
      finalUrl: url,
      error: err instanceof Error ? err.message : 'Mất kết nối hoặc quá thời gian chờ',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchPublicJsonWithMeta<T>(
  url: string,
  options?: { timeoutMs?: number; preferNativeOnAndroid?: boolean; cacheTtlMs?: number }
): Promise<{ data: T | null; fromCache: boolean; cachedAt?: number; error?: string }> {
  const res = await fetchPublicText(url, {
    timeoutMs: options?.timeoutMs ?? DEFAULT_LOOKUP_TIMEOUT_MS,
    accept: 'application/json, text/plain, */*',
    preferNativeOnAndroid: options?.preferNativeOnAndroid ?? false,
    cacheTtlMs: options?.cacheTtlMs,
  });
  if (!res.ok || !res.body) return { data: null, fromCache: false, error: res.error || 'Nguồn không trả dữ liệu.' };
  try {
    return { data: JSON.parse(res.body) as T, fromCache: Boolean(res.fromCache), cachedAt: res.cachedAt, error: res.error };
  } catch {
    return { data: null, fromCache: Boolean(res.fromCache), cachedAt: res.cachedAt, error: 'Dữ liệu JSON không hợp lệ.' };
  }
}

export async function fetchPublicJson<T>(
  url: string,
  options?: { timeoutMs?: number; preferNativeOnAndroid?: boolean; cacheTtlMs?: number }
): Promise<T | null> {
  const result = await fetchPublicJsonWithMeta<T>(url, options);
  return result.data;
}

/* ============================================================================
 * 1. MUSIC PUBLIC LOOKUP (YouTube + Zing MP3 + Nhaccuatui + iTunes fallback)
 * ============================================================================ */

export interface PublicMusicLookupResult {
  ok: boolean;
  query: string;
  items: MediaTrackItem[];
  bestTrack: MediaTrackItem | null;
  externalOptions: MediaExternalOption[];
  fallbackUrl: string;
  ttsSummary: string;
}

export async function lookupMusicPublic(
  songQuery: string,
  artistQuery = ''
): Promise<PublicMusicLookupResult> {
  const cleanSong = songQuery.trim();
  const cleanArtist = artistQuery.trim();
  const combinedQuery = cleanArtist ? `${cleanSong} ${cleanArtist}` : cleanSong || 'nhạc việt hay';
  const encoded = encodeURIComponent(combinedQuery);

  const searchRes = await searchLegalMedia(combinedQuery, 'music', 6);
  const playable = searchRes.playableItems;
  const best = playable[0] || searchRes.items[0] || null;

  const extraOptions: MediaExternalOption[] = [
    ...(best?.externalOptions || buildOfficialExternalOptions(combinedQuery, 'music')),
  ];
  if (!extraOptions.some((o) => o.id === 'nhaccuatui')) {
    extraOptions.push({
      id: 'nhaccuatui',
      label: 'Nhaccuatui',
      url: `https://www.nhaccuatui.com/tim-kiem?q=${encoded}`,
    });
  }

  const labelTitle = sanitizeTextForTts(best?.title || cleanSong || combinedQuery, 90);
  const labelArtist = sanitizeTextForTts(best?.artist || cleanArtist, 60);
  const ttsSummary =
    playable.length > 0 && best
      ? best.sourceId === 'itunes_preview'
        ? `Đang phát bản nghe thử 30 giây bài ${labelTitle}${labelArtist ? ` của ${labelArtist}` : ''}. Anh cũng có thể bấm mở trên YouTube, Zing MP3 hoặc Nhaccuatui.`
        : `Đang mở bài ${labelTitle}${labelArtist && labelArtist !== 'YouTube' ? ` của ${labelArtist}` : ''}.`
      : `Chưa phát trực tiếp được trong app, em đã chuẩn bị link mở nhanh bài ${labelTitle} trên YouTube, Zing MP3 và Nhaccuatui.`;

  return {
    ok: playable.length > 0,
    query: combinedQuery,
    items: searchRes.items,
    bestTrack: best,
    externalOptions: extraOptions,
    fallbackUrl: best?.externalUrl || `https://www.youtube.com/results?search_query=${encoded}`,
    ttsSummary,
  };
}

/* ============================================================================
 * 2. MOVIE PUBLIC LOOKUP (Wikipedia VI + iTunes + TVMaze + YouTube Trailer)
 * ============================================================================ */

export interface PublicMovieLookupResult {
  ok: boolean;
  query: string;
  title: string;
  year?: string;
  genre?: string;
  summary: string;
  thumbnailUrl?: string;
  trailerItems: MediaTrackItem[];
  links: Array<{ label: string; url: string }>;
  fallbackUrl: string;
  ttsSummary: string;
}

export async function lookupMoviePublic(rawMovieQuery: string): Promise<PublicMovieLookupResult> {
  const query = rawMovieQuery
    .replace(/^(?:mở|xem|tìm|tra cứu|thông tin|lịch chiếu)\s+phim\s*/i, '')
    .replace(/\b(?:vietsub|thuyết minh|lồng tiếng|full hd|mới nhất)\b/gi, '')
    .trim() || rawMovieQuery.trim();

  const encoded = encodeURIComponent(query);
  const fallbackUrl = `https://www.google.com/search?q=${encodeURIComponent(`phim ${query}`)}`;
  const links: Array<{ label: string; url: string }> = [
    { label: 'Xem trailer / YouTube', url: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${query} trailer phim`)}` },
    { label: 'Lịch chiếu Moveek', url: `https://moveek.com/tim-kiem/?s=${encoded}` },
    { label: 'Tìm trên Google', url: fallbackUrl },
  ];

  // Run keyless lookups in parallel with strict 7.5s timeout
  const [wikiSearch, itunesRes, tvmazeRes, mediaRes] = await Promise.all([
    fetchPublicJson<{
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    }>(
      `https://vi.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        `${query} phim`
      )}&srlimit=3&utf8=1&format=json&origin=*`,
      { timeoutMs: 7500 }
    ),
    fetchPublicJson<{
      results?: Array<{
        trackName?: string;
        collectionName?: string;
        releaseDate?: string;
        primaryGenreName?: string;
        longDescription?: string;
        shortDescription?: string;
        artworkUrl100?: string;
        trackViewUrl?: string;
      }>;
    }>(
      `https://itunes.apple.com/search?term=${encoded}&media=movie&country=vn&limit=3`,
      { timeoutMs: 7500 }
    ),
    fetchPublicJson<
      Array<{
        show?: {
          name?: string;
          premiered?: string;
          genres?: string[];
          summary?: string;
          url?: string;
          image?: { medium?: string };
        };
      }>
    >(`https://api.tvmaze.com/search/shows?q=${encoded}`, { timeoutMs: 7000 }),
    searchLegalMedia(`${query} phim trailer`, 'movie', 4).catch(() => null),
  ]);

  let title = query;
  let year: string | undefined;
  let genre: string | undefined;
  let summary = '';
  let thumbnailUrl: string | undefined;

  const wikiFirst = wikiSearch?.query?.search?.[0];
  if (wikiFirst?.title) {
    const summaryJson = await fetchPublicJson<{
      title?: string;
      description?: string;
      extract?: string;
      thumbnail?: { source?: string };
      content_urls?: { mobile?: { page?: string } };
    }>(
      `https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiFirst.title)}`,
      { timeoutMs: 6500 }
    );
    if (summaryJson?.extract) {
      title = summaryJson.title || wikiFirst.title;
      summary = sanitizeTextForTts(summaryJson.extract, 320);
      if (summaryJson.description) genre = sanitizeTextForTts(summaryJson.description, 80);
      if (summaryJson.thumbnail?.source) thumbnailUrl = summaryJson.thumbnail.source;
      const yearHit = `${summaryJson.extract} ${summaryJson.description || ''}`.match(/\b(19\d{2}|20[0-2]\d)\b/);
      if (yearHit) year = yearHit[1];
      if (summaryJson.content_urls?.mobile?.page) {
        links.unshift({ label: 'Thông tin Wikipedia', url: summaryJson.content_urls.mobile.page });
      }
    }
  }

  const itHit = itunesRes?.results?.[0];
  if (itHit?.trackName && (!summary || summary.length < 40)) {
    title = itHit.trackName;
    if (!year && itHit.releaseDate) year = itHit.releaseDate.slice(0, 4);
    if (!genre && itHit.primaryGenreName) genre = itHit.primaryGenreName;
    const rawDesc = itHit.longDescription || itHit.shortDescription || '';
    if (rawDesc) summary = sanitizeTextForTts(rawDesc, 300);
    if (!thumbnailUrl && itHit.artworkUrl100) {
      thumbnailUrl = itHit.artworkUrl100.replace('100x100bb', '400x400bb');
    }
    if (itHit.trackViewUrl) {
      links.unshift({ label: 'Xem trên Apple TV', url: itHit.trackViewUrl });
    }
  }

  const tvHit = tvmazeRes?.[0]?.show;
  if (tvHit?.name && !summary) {
    title = tvHit.name;
    if (!year && tvHit.premiered) year = tvHit.premiered.slice(0, 4);
    if (!genre && tvHit.genres?.length) genre = tvHit.genres.join(', ');
    if (tvHit.summary) summary = sanitizeTextForTts(tvHit.summary, 280);
    if (!thumbnailUrl && tvHit.image?.medium) thumbnailUrl = tvHit.image.medium;
    if (tvHit.url) {
      links.push({ label: 'Chi tiết TVMaze', url: tvHit.url });
    }
  }

  const trailerItems = mediaRes?.playableItems || [];
  if (!thumbnailUrl && trailerItems[0]?.thumbnailUrl) {
    thumbnailUrl = trailerItems[0].thumbnailUrl;
  }
  if (trailerItems[0]?.externalUrl) {
    links.unshift({ label: 'Mở Video YouTube', url: trailerItems[0].externalUrl });
  }

  const foundInfo = Boolean(summary || trailerItems.length > 0);
  const ttsParts = [`Phim ${sanitizeTextForTts(title, 80)}`];
  if (year) ttsParts.push(`năm ${year}`);
  if (genre) ttsParts.push(`thể loại ${sanitizeTextForTts(genre, 60)}`);
  const ttsSummary = summary
    ? `${ttsParts.join(', ')}. ${summary}`
    : trailerItems.length > 0
      ? `Đã tìm thấy video liên quan đến phim ${sanitizeTextForTts(title, 80)} trên YouTube.`
      : `Chưa tải được tóm tắt chi tiết phim ${sanitizeTextForTts(query, 80)}, em đã gắn sẵn liên kết tìm lịch chiếu và trailer bên dưới.`;

  return {
    ok: foundInfo,
    query,
    title,
    year,
    genre,
    summary: summary || `Mở trang tìm kiếm lịch chiếu, nền tảng phát hành và trailer cho "${query}".`,
    thumbnailUrl,
    trailerItems,
    links,
    fallbackUrl,
    ttsSummary: sanitizeTextForTts(ttsSummary, 380),
  };
}

/* ============================================================================
 * 3. LOTTERY PUBLIC LOOKUP (Server + Direct Keyless RSS XSKT / Minh Ngọc)
 * ============================================================================ */

interface ClientLotteryStationDef {
  id: string;
  name: string;
  rssUrl: string;
  minhNgocUrl?: string;
  region: 'mien-bac' | 'mien-trung' | 'mien-nam';
  regionLabel: string;
  drawTime: string;
  aliases: string[];
}

const CLIENT_LOTTERY_STATIONS: Record<string, Omit<ClientLotteryStationDef, 'region' | 'regionLabel' | 'drawTime'>> = {
  'mien-bac': {
    id: 'mien-bac',
    name: 'Miền Bắc (XSMB)',
    rssUrl: 'https://xskt.com.vn/rss-feed/mien-bac-xsmb.rss',
    minhNgocUrl: 'https://www.minhngoc.net.vn/ket-qua-xo-so/mien-bac.html',
    aliases: ['mien bac', 'xsmb', 'thu do', 'ha noi', 'mb', 'thai binh', 'quang ninh', 'bac ninh', 'hai phong', 'nam dinh'],
  },
  'tp-hcm': {
    id: 'tp-hcm',
    name: 'TP.HCM',
    rssUrl: 'https://xskt.com.vn/rss-feed/tp-hcm-xshcm.rss',
    minhNgocUrl: 'https://www.minhngoc.net.vn/ket-qua-xo-so/mien-nam/tp-hcm.html',
    aliases: ['tp hcm', 'tphcm', 'ho chi minh', 'sai gon', 'thanh pho', 'xshcm'],
  },
  'dong-thap': { id: 'dong-thap', name: 'Đồng Tháp', rssUrl: 'https://xskt.com.vn/rss-feed/dong-thap-xsdt.rss', aliases: ['dong thap', 'xsdt'] },
  'ca-mau': { id: 'ca-mau', name: 'Cà Mau', rssUrl: 'https://xskt.com.vn/rss-feed/ca-mau-xscm.rss', aliases: ['ca mau', 'xscm'] },
  'ben-tre': { id: 'ben-tre', name: 'Bến Tre', rssUrl: 'https://xskt.com.vn/rss-feed/ben-tre-xsbt.rss', aliases: ['ben tre', 'xsbt'] },
  'vung-tau': { id: 'vung-tau', name: 'Vũng Tàu', rssUrl: 'https://xskt.com.vn/rss-feed/vung-tau-xsvt.rss', aliases: ['vung tau', 'xsvt', 'ba ria'] },
  'bac-lieu': { id: 'bac-lieu', name: 'Bạc Liêu', rssUrl: 'https://xskt.com.vn/rss-feed/bac-lieu-xsbl.rss', aliases: ['bac lieu', 'xsbl'] },
  'dong-nai': { id: 'dong-nai', name: 'Đồng Nai', rssUrl: 'https://xskt.com.vn/rss-feed/dong-nai-xsdn.rss', aliases: ['dong nai', 'xsdn'] },
  'can-tho': { id: 'can-tho', name: 'Cần Thơ', rssUrl: 'https://xskt.com.vn/rss-feed/can-tho-xsct.rss', aliases: ['can tho', 'xsct'] },
  'soc-trang': { id: 'soc-trang', name: 'Sóc Trăng', rssUrl: 'https://xskt.com.vn/rss-feed/soc-trang-xsst.rss', aliases: ['soc trang', 'xsst'] },
  'tay-ninh': { id: 'tay-ninh', name: 'Tây Ninh', rssUrl: 'https://xskt.com.vn/rss-feed/tay-ninh-xstn.rss', aliases: ['tay ninh', 'xstn'] },
  'an-giang': { id: 'an-giang', name: 'An Giang', rssUrl: 'https://xskt.com.vn/rss-feed/an-giang-xsag.rss', aliases: ['an giang', 'xsag'] },
  'binh-thuan': { id: 'binh-thuan', name: 'Bình Thuận', rssUrl: 'https://xskt.com.vn/rss-feed/binh-thuan-xsbth.rss', aliases: ['binh thuan', 'xsbth'] },
  'vinh-long': { id: 'vinh-long', name: 'Vĩnh Long', rssUrl: 'https://xskt.com.vn/rss-feed/vinh-long-xsvl.rss', aliases: ['vinh long', 'xsvl'] },
  'binh-duong': { id: 'binh-duong', name: 'Bình Dương', rssUrl: 'https://xskt.com.vn/rss-feed/binh-duong-xsbd.rss', aliases: ['binh duong', 'xsbd'] },
  'tra-vinh': { id: 'tra-vinh', name: 'Trà Vinh', rssUrl: 'https://xskt.com.vn/rss-feed/tra-vinh-xstv.rss', aliases: ['tra vinh', 'xstv'] },
  'long-an': { id: 'long-an', name: 'Long An', rssUrl: 'https://xskt.com.vn/rss-feed/long-an-xsla.rss', aliases: ['long an', 'xsla'] },
  'binh-phuoc': { id: 'binh-phuoc', name: 'Bình Phước', rssUrl: 'https://xskt.com.vn/rss-feed/binh-phuoc-xsbp.rss', aliases: ['binh phuoc', 'xsbp'] },
  'hau-giang': { id: 'hau-giang', name: 'Hậu Giang', rssUrl: 'https://xskt.com.vn/rss-feed/hau-giang-xshg.rss', aliases: ['hau giang', 'xshg'] },
  'tien-giang': { id: 'tien-giang', name: 'Tiền Giang', rssUrl: 'https://xskt.com.vn/rss-feed/tien-giang-xstg.rss', aliases: ['tien giang', 'xstg'] },
  'kien-giang': { id: 'kien-giang', name: 'Kiên Giang', rssUrl: 'https://xskt.com.vn/rss-feed/kien-giang-xskg.rss', aliases: ['kien giang', 'xskg'] },
  'da-lat': { id: 'da-lat', name: 'Đà Lạt (Lâm Đồng)', rssUrl: 'https://xskt.com.vn/rss-feed/da-lat-xsdl.rss', aliases: ['da lat', 'lam dong', 'xsdl'] },
  'thua-thien-hue': { id: 'thua-thien-hue', name: 'Thừa Thiên Huế', rssUrl: 'https://xskt.com.vn/rss-feed/thua-thien-hue-xstth.rss', aliases: ['hue', 'thua thien hue', 'xstth'] },
  'phu-yen': { id: 'phu-yen', name: 'Phú Yên', rssUrl: 'https://xskt.com.vn/rss-feed/phu-yen-xspy.rss', aliases: ['phu yen', 'xspy'] },
  'dak-lak': { id: 'dak-lak', name: 'Đắk Lắk', rssUrl: 'https://xskt.com.vn/rss-feed/dak-lak-xsdlk.rss', aliases: ['dak lak', 'dac lac', 'xsdlk'] },
  'quang-nam': { id: 'quang-nam', name: 'Quảng Nam', rssUrl: 'https://xskt.com.vn/rss-feed/quang-nam-xsqnm.rss', aliases: ['quang nam', 'xsqnm'] },
  'da-nang': { id: 'da-nang', name: 'Đà Nẵng', rssUrl: 'https://xskt.com.vn/rss-feed/da-nang-xsdng.rss', aliases: ['da nang', 'xsdng'] },
  'khanh-hoa': { id: 'khanh-hoa', name: 'Khánh Hòa', rssUrl: 'https://xskt.com.vn/rss-feed/khanh-hoa-xskh.rss', aliases: ['khanh hoa', 'nha trang', 'xskh'] },
  'binh-dinh': { id: 'binh-dinh', name: 'Bình Định', rssUrl: 'https://xskt.com.vn/rss-feed/binh-dinh-xsbdi.rss', aliases: ['binh dinh', 'xsbdi'] },
  'quang-tri': { id: 'quang-tri', name: 'Quảng Trị', rssUrl: 'https://xskt.com.vn/rss-feed/quang-tri-xsqt.rss', aliases: ['quang tri', 'xsqt'] },
  'quang-binh': { id: 'quang-binh', name: 'Quảng Bình', rssUrl: 'https://xskt.com.vn/rss-feed/quang-binh-xsqb.rss', aliases: ['quang binh', 'xsqb'] },
  'gia-lai': { id: 'gia-lai', name: 'Gia Lai', rssUrl: 'https://xskt.com.vn/rss-feed/gia-lai-xsgl.rss', aliases: ['gia lai', 'xsgl'] },
  'ninh-thuan': { id: 'ninh-thuan', name: 'Ninh Thuận', rssUrl: 'https://xskt.com.vn/rss-feed/ninh-thuan-xsnt.rss', aliases: ['ninh thuan', 'xsnt'] },
  'quang-ngai': { id: 'quang-ngai', name: 'Quảng Ngãi', rssUrl: 'https://xskt.com.vn/rss-feed/quang-ngai-xsqng.rss', aliases: ['quang ngai', 'xsqng'] },
  'dak-nong': { id: 'dak-nong', name: 'Đắk Nông', rssUrl: 'https://xskt.com.vn/rss-feed/dak-nong-xsdno.rss', aliases: ['dak nong', 'dac nong', 'xsdno'] },
  'kon-tum': { id: 'kon-tum', name: 'Kon Tum', rssUrl: 'https://xskt.com.vn/rss-feed/kon-tum-xskt.rss', aliases: ['kon tum', 'kontum', 'xskt'] },
};

const MT_IDS = new Set([
  'thua-thien-hue', 'phu-yen', 'dak-lak', 'quang-nam', 'da-nang', 'khanh-hoa',
  'binh-dinh', 'quang-tri', 'quang-binh', 'gia-lai', 'ninh-thuan', 'quang-ngai', 'dak-nong', 'kon-tum',
]);

function getVietnamClockParts(now = new Date()) {
  const vnStr = now.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' });
  const vnDate = new Date(vnStr);
  const dayOfWeek = vnDate.getDay();
  const weekdays = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dd = String(vnDate.getDate()).padStart(2, '0');
  const mm = String(vnDate.getMonth() + 1).padStart(2, '0');
  const yyyy = vnDate.getFullYear();
  return {
    dayOfWeek,
    weekdayLabel: weekdays[dayOfWeek] || '',
    displayDate: `${dd}/${mm}/${yyyy}`,
    hour: vnDate.getHours(),
    minute: vnDate.getMinutes(),
  };
}

export function getVietnamLotteryScheduleToday(now = new Date()): {
  displayDate: string;
  weekdayLabel: string;
  stations: ClientLotteryStationDef[];
} {
  const vn = getVietnamClockParts(now);
  const mnMap: Record<number, string[]> = {
    0: ['tien-giang', 'kien-giang', 'da-lat'],
    1: ['tp-hcm', 'dong-thap', 'ca-mau'],
    2: ['ben-tre', 'vung-tau', 'bac-lieu'],
    3: ['dong-nai', 'can-tho', 'soc-trang'],
    4: ['tay-ninh', 'an-giang', 'binh-thuan'],
    5: ['vinh-long', 'binh-duong', 'tra-vinh'],
    6: ['tp-hcm', 'long-an', 'binh-phuoc', 'hau-giang'],
  };
  const mtMap: Record<number, string[]> = {
    0: ['kon-tum', 'khanh-hoa', 'thua-thien-hue'],
    1: ['thua-thien-hue', 'phu-yen'],
    2: ['dak-lak', 'quang-nam'],
    3: ['da-nang', 'khanh-hoa'],
    4: ['binh-dinh', 'quang-tri', 'quang-binh'],
    5: ['gia-lai', 'ninh-thuan'],
    6: ['da-nang', 'quang-ngai', 'dak-nong'],
  };
  const mbByDay: Record<number, string> = {
    0: 'Thái Bình',
    1: 'Hà Nội',
    2: 'Quảng Ninh',
    3: 'Bắc Ninh',
    4: 'Hà Nội',
    5: 'Hải Phòng',
    6: 'Nam Định',
  };
  const stations: ClientLotteryStationDef[] = [
    {
      ...CLIENT_LOTTERY_STATIONS['mien-bac'],
      name: `Miền Bắc (${mbByDay[vn.dayOfWeek] || 'Hà Nội'})`,
      region: 'mien-bac',
      regionLabel: 'Miền Bắc',
      drawTime: '18:15',
    },
  ];
  for (const id of mtMap[vn.dayOfWeek] || []) {
    const base = CLIENT_LOTTERY_STATIONS[id];
    if (base) stations.push({ ...base, region: 'mien-trung', regionLabel: 'Miền Trung', drawTime: '17:15' });
  }
  for (const id of mnMap[vn.dayOfWeek] || []) {
    const base = CLIENT_LOTTERY_STATIONS[id];
    if (base) stations.push({ ...base, region: 'mien-nam', regionLabel: 'Miền Nam', drawTime: '16:15' });
  }
  return { displayDate: vn.displayDate, weekdayLabel: vn.weekdayLabel, stations };
}

function resolveClientLotteryStation(
  rawQuery: string,
  todayStations: ClientLotteryStationDef[]
): ClientLotteryStationDef | null {
  const norm = normalizeLookupAccents(rawQuery).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!norm) return null;

  // Handle regional shortcuts: "miền nam", "miền trung", "miền bắc"
  if (norm.includes('mien nam') || norm === 'xsmn') {
    return todayStations.find((s) => s.region === 'mien-nam') || null;
  }
  if (norm.includes('mien trung') || norm === 'xsmt') {
    return todayStations.find((s) => s.region === 'mien-trung') || null;
  }

  for (const st of todayStations) {
    if (st.id === norm || normalizeLookupAccents(st.name) === norm || st.aliases.some((a) => norm === a || norm.includes(a))) {
      return st;
    }
  }
  for (const [id, base] of Object.entries(CLIENT_LOTTERY_STATIONS)) {
    if (id === norm || normalizeLookupAccents(base.name) === norm || base.aliases.some((a) => norm === a || norm.includes(a))) {
      const region: ClientLotteryStationDef['region'] = id === 'mien-bac' ? 'mien-bac' : MT_IDS.has(id) ? 'mien-trung' : 'mien-nam';
      return {
        ...base,
        region,
        regionLabel: region === 'mien-bac' ? 'Miền Bắc' : region === 'mien-trung' ? 'Miền Trung' : 'Miền Nam',
        drawTime: region === 'mien-bac' ? '18:15' : region === 'mien-trung' ? '17:15' : '16:15',
      };
    }
  }
  return null;
}

function parseLotteryRssXml(xml: string): {
  itemDate: string;
  prizes: Array<{ label: string; numbers: string[] }>;
} | null {
  const itemMatch = xml.match(/<item>([\s\S]*?)<\/item>/i);
  if (!itemMatch) return null;
  const itemBody = itemMatch[1];
  const titleRaw = decodeHtmlAndEntities(itemBody.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '');
  const descRaw = decodeHtmlAndEntities(itemBody.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .trim();

  const dateMatch = `${titleRaw} ${descRaw}`.match(/(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/);
  const itemDate = dateMatch
    ? `${dateMatch[1].padStart(2, '0')}/${dateMatch[2].padStart(2, '0')}${
        dateMatch[3] ? `/${dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3]}` : ''
      }`
    : '';

  const normalizedDesc = descRaw
    .replace(/G\.?\s*([1-8])\s*:/gi, '\nG$1:')
    .replace(/Giải\s*([1-8])\s*:/gi, '\nG$1:')
    .replace(/Giải\s*(ĐB|DB)\s*:/gi, '\nĐB:')
    .replace(/(ĐB|DB)\s*:/gi, '\nĐB:')
    .replace(/(\d+)([1-8])\s*:\s*/g, '$1\nG$2: ')
    .replace(/(?:^|\s)([1-8])\s*:\s*/g, '\nG$1: ')
    .trim();

  const prizeMap: Record<string, string> = {
    'ĐB': 'Giải Đặc Biệt',
    DB: 'Giải Đặc Biệt',
    G1: 'Giải Nhất',
    G2: 'Giải Nhì',
    G3: 'Giải Ba',
    G4: 'Giải Tư',
    G5: 'Giải Năm',
    G6: 'Giải Sáu',
    G7: 'Giải Bảy',
    G8: 'Giải Tám',
  };

  const prizes: Array<{ label: string; numbers: string[] }> = [];
  for (const line of normalizedDesc.split(/\n+/)) {
    const m = line.trim().match(/^(ĐB|DB|G[1-8])\s*:\s*(.+)$/i);
    if (!m) continue;
    const label = prizeMap[m[1].toUpperCase()] || `Giải ${m[1].toUpperCase()}`;
    const numbers = (m[2].match(/\d{2,6}/g) || []).map((n) => n.trim());
    if (numbers.length > 0) prizes.push({ label, numbers });
  }
  return prizes.length > 0 ? { itemDate, prizes } : null;
}

export function buildLotteryTtsSummary(
  stationName: string,
  drawDate: string,
  prizes: Array<{ label: string; numbers: string[] }>
): string {
  // Read every prize in the source order. The previous implementation selected
  // only DB/G1/G8 (or the first three prizes) and then truncated the whole utterance.
  const prizeRank = (label: string): number => {
    const normalized = normalizeLookupAccents(label.toLocaleLowerCase('vi-VN'));
    if (/dac biet|\bdb\b/.test(normalized)) return 0;
    const wordRanks: Record<string, number> = {
      nhat: 1, nhi: 2, ba: 3, tu: 4, nam: 5, sau: 6, bay: 7, tam: 8,
    };
    const match = normalized.match(/(?:giai|g)\s*(nhat|nhi|ba|tu|nam|sau|bay|tam|[1-8])\b/)
      || normalized.match(/\b(nhat|nhi|ba|tu|nam|sau|bay|tam)\b/);
    if (!match) return 99;
    return wordRanks[match[1]] || Number(match[1]) || 99;
  };
  const orderedPrizes = prizes
    .map((prize, index) => ({ prize, index }))
    .filter(({ prize }) => prize && typeof prize.label === 'string' && Array.isArray(prize.numbers) && prize.numbers.length > 0)
    .sort((a, b) => prizeRank(a.prize.label) - prizeRank(b.prize.label) || a.index - b.index)
    .map(({ prize }) => `${prize.label}: ${prize.numbers.filter((n) => /^\d+$/.test(String(n))).map(String).join(', ')}`)
    .filter((line) => !line.endsWith(': '));
  const fullText = `Kết quả xổ số đài ${stationName} ${drawDate}. ${orderedPrizes.join('. ')}. Hết toàn bộ kết quả đài ${stationName}.`;
  // Keep the dedicated lottery speech unabridged; Android AudioCoordinator splits
  // long text at TextToSpeech.getMaxSpeechInputLength() and queues the chunks.
  return sanitizeTextForTts(fullText, Number.MAX_SAFE_INTEGER);
}

export async function lookupLotteryPublic(stationQueryOrSlug = ''): Promise<{
  schedule: {
    displayDate: string;
    weekdayLabel: string;
    stations: Array<{ id: string; name: string; region?: string; regionLabel?: string; drawTime?: string }>;
  };
  result?: LotteryResultPayload;
  ttsSummary?: string;
  fallbackUrl: string;
}> {
  const localSchedule = getVietnamLotteryScheduleToday();
  const minhNgocHome = 'https://www.minhngoc.net.vn/';

  // Try backend /api/lottery/* first if hosted on server
  const canTryServer = !isNativeAndroid() || Boolean(getApiBaseUrl());
  if (!stationQueryOrSlug.trim()) {
    if (canTryServer) {
      const schedJson = await fetchPublicJson<{
        ok?: boolean;
        displayDate?: string;
        weekdayLabel?: string;
        stations?: Array<{ id: string; name: string; region?: string; regionLabel?: string; drawTime?: string }>;
      }>(resolveApiUrl('/api/lottery/schedule'), { timeoutMs: 5000, preferNativeOnAndroid: false });
      if (schedJson?.ok && schedJson.stations?.length) {
        return {
          schedule: {
            displayDate: schedJson.displayDate || localSchedule.displayDate,
            weekdayLabel: schedJson.weekdayLabel || localSchedule.weekdayLabel,
            stations: schedJson.stations,
          },
          fallbackUrl: minhNgocHome,
        };
      }
    }
    return {
      schedule: {
        displayDate: localSchedule.displayDate,
        weekdayLabel: localSchedule.weekdayLabel,
        stations: localSchedule.stations.map((s) => ({
          id: s.id,
          name: s.name,
          region: s.region,
          regionLabel: s.regionLabel,
          drawTime: s.drawTime,
        })),
      },
      fallbackUrl: minhNgocHome,
    };
  }

  // Querying a specific station
  if (canTryServer) {
    const srvData = await fetchPublicJson<LotteryResultPayload & { todayStations?: ClientLotteryStationDef[] }>(
      resolveApiUrl(`/api/lottery/results?station=${encodeURIComponent(stationQueryOrSlug)}`),
      { timeoutMs: 6500, preferNativeOnAndroid: false }
    );
    if (srvData && (srvData.status === 'available' || srvData.status === 'not_drawn_yet')) {
      const sName = srvData.station?.name || srvData.stationName || stationQueryOrSlug;
      const dDate = srvData.displayDate || srvData.drawDate || localSchedule.displayDate;
      const prizes = srvData.prizes || [];
      return {
        schedule: {
          displayDate: localSchedule.displayDate,
          weekdayLabel: localSchedule.weekdayLabel,
          stations: localSchedule.stations,
        },
        result: {
          ...srvData,
          stationName: sName,
          region: srvData.station?.regionLabel || srvData.region || '',
          displayDate: dDate,
          drawDate: dDate,
          sourceName: srvData.sourceName || 'xskt.com.vn',
        },
        ttsSummary:
          srvData.status === 'available' && prizes.length > 0
            ? buildLotteryTtsSummary(sName, dDate, prizes)
            : sanitizeTextForTts(srvData.message || ''),
        fallbackUrl: minhNgocHome,
      };
    }
  }

  // Standalone / client direct RSS lookup (via Android nativeFetchPublicWebUrl — NO backend or API key needed!)
  const station = resolveClientLotteryStation(stationQueryOrSlug, localSchedule.stations);
  if (!station) {
    return {
      schedule: {
        displayDate: localSchedule.displayDate,
        weekdayLabel: localSchedule.weekdayLabel,
        stations: localSchedule.stations,
      },
      result: {
        ok: false,
        status: 'station_not_found',
        stationName: stationQueryOrSlug,
        message: 'Chưa nhận diện được đài xổ số anh yêu cầu. Anh chọn một trong các đài mở thưởng hôm nay nhé.',
      },
      fallbackUrl: minhNgocHome,
    };
  }

  const rssRes = await fetchPublicText(station.rssUrl, {
    timeoutMs: 8500,
    accept: 'application/rss+xml, application/xml, text/xml',
    preferNativeOnAndroid: true,
    cacheTtlMs: 48 * 60 * 60 * 1000,
  });

  if (rssRes.ok && rssRes.body) {
    const parsed = parseLotteryRssXml(rssRes.body);
    if (parsed && parsed.prizes.length > 0) {
      const vn = getVietnamClockParts();
      const [dh, dm] = station.drawTime.split(':').map(Number);
      const shortToday = vn.displayDate.slice(0, 5);
      const matchesToday = parsed.itemDate.startsWith(shortToday) || parsed.itemDate === vn.displayDate;
      const scheduledToday = localSchedule.stations.some((s) => s.id === station.id);
      const beforeDraw = vn.hour * 60 + vn.minute < dh * 60 + dm + 15;

      if (scheduledToday && !matchesToday && beforeDraw) {
        const msg = `Đài ${station.name} hôm nay (${vn.weekdayLabel} ${vn.displayDate}) quay lúc ${station.drawTime} nên hiện chưa có kết quả hôm nay. Kỳ gần nhất: ${parsed.itemDate || 'gần nhất'}.`;
        return {
          schedule: {
            displayDate: localSchedule.displayDate,
            weekdayLabel: localSchedule.weekdayLabel,
            stations: localSchedule.stations,
          },
          result: {
            ok: true,
            status: 'not_drawn_yet',
            station: { id: station.id, name: station.name, regionLabel: station.regionLabel, drawTime: station.drawTime },
            stationName: station.name,
            region: station.regionLabel,
            displayDate: vn.displayDate,
            drawDate: parsed.itemDate || vn.displayDate,
            prizes: parsed.prizes,
            sourceName: 'xskt.com.vn',
            sourceUrl: station.rssUrl,
            message: `${msg}${rssRes.fromCache ? ' Dữ liệu lấy từ bộ nhớ đệm, chưa xác minh kết quả mới nhất.' : ''}`,
            fromCache: rssRes.fromCache,
          },
          ttsSummary: sanitizeTextForTts(`${msg}${rssRes.fromCache ? ' Dữ liệu lấy từ bộ nhớ đệm, chưa xác minh kết quả mới nhất.' : ''}`),
          fallbackUrl: station.minhNgocUrl || minhNgocHome,
        };
      }

      const dDate = matchesToday ? vn.displayDate : (parsed.itemDate || vn.displayDate);
      return {
        schedule: {
          displayDate: localSchedule.displayDate,
          weekdayLabel: localSchedule.weekdayLabel,
          stations: localSchedule.stations,
        },
        result: {
          ok: true,
          status: 'available',
          station: { id: station.id, name: station.name, regionLabel: station.regionLabel, drawTime: station.drawTime },
          stationName: station.name,
          region: station.regionLabel,
          displayDate: dDate,
          drawDate: dDate,
          prizes: parsed.prizes,
          sourceName: 'xskt.com.vn',
          sourceUrl: station.rssUrl,
          message: `Kết quả xổ số đài ${station.name} (${dDate}):${rssRes.fromCache ? ' Dữ liệu lấy từ bộ nhớ đệm, chưa xác minh kết quả mới nhất.' : ''}`,
          fromCache: rssRes.fromCache,
        },
        ttsSummary: `${buildLotteryTtsSummary(station.name, dDate, parsed.prizes)}${rssRes.fromCache ? ' Lưu ý: đây là kết quả đã lưu, chưa xác minh kỳ mới nhất.' : ''}`,
        fallbackUrl: station.minhNgocUrl || minhNgocHome,
      };
    }
  }

  return {
    schedule: {
      displayDate: localSchedule.displayDate,
      weekdayLabel: localSchedule.weekdayLabel,
      stations: localSchedule.stations,
    },
    result: {
      ok: false,
      status: 'source_unavailable',
      station: { id: station.id, name: station.name, regionLabel: station.regionLabel, drawTime: station.drawTime },
      stationName: station.name,
      region: station.regionLabel,
      displayDate: localSchedule.displayDate,
      sourceUrl: station.minhNgocUrl || minhNgocHome,
      message: `Tạm chưa tải được bảng số trực tiếp cho đài ${station.name}. Anh bấm mở Minh Ngọc để xem trực tiếp nhé.`,
    },
    fallbackUrl: station.minhNgocUrl || minhNgocHome,
  };
}

/* ============================================================================
 * 4. PRODUCT PUBLIC LOOKUP (Tiki JSON + E-commerce search links, No API Key)
 * ============================================================================ */

export interface PublicProductItem {
  title: string;
  priceValue: number | null;
  priceText: string;
  source: string;
  url: string;
  image?: string;
}

export interface PublicProductLookupResult {
  ok: boolean;
  query: string;
  items: PublicProductItem[];
  fallbackLinks: Array<{ store: string; url: string }>;
  ttsSummary: string;
  fromCache?: boolean;
}

function extractPriceRange(query: string): { cleanQuery: string; minPrice?: number; maxPrice?: number } {
  const parseAmountToken = (numStr: string, unitStr: string): number => {
    const n = parseFloat(numStr.replace(',', '.'));
    if (!Number.isFinite(n)) return 0;
    const u = unitStr.toLowerCase();
    if (u.startsWith('tr')) return Math.round(n * 1_000_000);
    if (u === 'k' || u.startsWith('ng')) return Math.round(n * 1_000);
    return Math.round(n);
  };

  let minPrice: number | undefined;
  let maxPrice: number | undefined;

  const between = query.match(/từ\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|ngàn|nghìn|k)?\s*(?:đến|tới|-)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|ngàn|nghìn|k)?/i);
  if (between) {
    minPrice = parseAmountToken(between[1], between[2] || between[4] || '');
    maxPrice = parseAmountToken(between[3], between[4] || '');
  } else {
    const under = query.match(/(?:dưới|tối đa|tầm dưới)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|ngàn|nghìn|k)?/i);
    if (under) maxPrice = parseAmountToken(under[1], under[2] || '');
    const over = query.match(/(?:trên|từ)\s*(\d+(?:[.,]\d+)?)\s*(triệu|tr|ngàn|nghìn|k)?/i);
    if (over) minPrice = parseAmountToken(over[1], over[2] || '');
  }

  const cleanQuery = query
    .replace(/^(?:tìm\s*kiếm|tìm\s*mua|tìm|muốn\s*mua|cần\s*mua|tra\s*giá|giá\s*bán|xem\s*giá)\s+/i, '')
    .replace(/\b(?:từ\s*\d+(?:[.,]\d+)?\s*(?:triệu|tr|ngàn|nghìn|k)?\s*(?:đến|tới|-)\s*\d+(?:[.,]\d+)?\s*(?:triệu|tr|ngàn|nghìn|k)?|(?:dưới|trên|tầm)\s*\d+(?:[.,]\d+)?\s*(?:triệu|tr|ngàn|nghìn|k)?)\b/gi, '')
    .replace(/\s*(?:trên\s+(?:shopee|lazada|tiki|tiktok)|giá\s*rẻ|ở\s*đâu).*$/i, '')
    .trim();

  return { cleanQuery: cleanQuery || query.trim(), minPrice, maxPrice };
}

export async function lookupProductsPublic(
  rawQuery: string,
  priceOpts?: { minPrice?: number; maxPrice?: number }
): Promise<PublicProductLookupResult> {
  const parsed = extractPriceRange(rawQuery);
  const query = parsed.cleanQuery;
  const minPrice = priceOpts?.minPrice ?? parsed.minPrice;
  const maxPrice = priceOpts?.maxPrice ?? parsed.maxPrice;
  const encoded = encodeURIComponent(query);

  const fallbackLinks = [
    { store: 'Shopee', url: `https://shopee.vn/search?keyword=${encoded}` },
    { store: 'Lazada', url: `https://www.lazada.vn/catalog/?q=${encoded}` },
    { store: 'Tiki', url: `https://tiki.vn/search?q=${encoded}` },
    { store: 'TikTok Shop', url: `https://www.tiktok.com/search?q=${encoded}` },
    { store: 'Chợ Tốt', url: `https://www.chotot.com/mua-ban?q=${encoded}` },
  ];

  // Keyless public Tiki Search API (JSON, no key required)
  const tikiResponse = await fetchPublicJsonWithMeta<{
    data?: Array<{
      id?: number;
      name?: string;
      price?: number;
      thumbnail_url?: string;
      url_path?: string;
      seller_name?: string;
    }>;
  }>(`https://tiki.vn/api/v2/products?limit=8&q=${encoded}`, {
    timeoutMs: 8000,
    preferNativeOnAndroid: true,
    cacheTtlMs: 24 * 60 * 60 * 1000,
  });
  const tikiData = tikiResponse.data;

  let items: PublicProductItem[] = [];
  if (Array.isArray(tikiData?.data)) {
    items = tikiData.data
      .filter((p) => Boolean(p.name))
      .map((p) => {
        const priceValue = typeof p.price === 'number' && p.price > 0 ? p.price : null;
        const urlPath = (p.url_path || '').replace(/^\/+/, '');
        return {
          title: sanitizeTextForTts(String(p.name), 110),
          priceValue,
          priceText: priceValue ? formatVND(priceValue) : 'Xem giá trên Tiki',
          source: p.seller_name ? `Tiki · ${p.seller_name}` : 'Tiki',
          url: urlPath ? `https://tiki.vn/${urlPath}` : `https://tiki.vn/search?q=${encoded}`,
          image: p.thumbnail_url || undefined,
        };
      })
      .filter((it) => {
        if (it.priceValue == null) return true;
        if (minPrice && it.priceValue < minPrice) return false;
        if (maxPrice && it.priceValue > maxPrice) return false;
        return true;
      })
      .slice(0, 6);
  }

  const ttsSummary =
    items.length > 0
      ? sanitizeTextForTts(
          `Tìm thấy ${items.length} sản phẩm "${query}", giá từ ${items
            .slice(0, 2)
            .map((i) => `${i.title} giá ${i.priceText}`)
            .join(', ')}.`,
          340
        ) + (tikiResponse.fromCache ? ' Lưu ý: kết quả lấy từ bộ nhớ đệm; giá và tình trạng hàng có thể đã thay đổi.' : '')
      : sanitizeTextForTts(
          `Đã chuẩn bị trang tìm kiếm "${query}" trên Shopee, Lazada, Tiki và TikTok Shop để anh bấm xem trực tiếp.`,
          260
        );

  return {
    ok: items.length > 0,
    query,
    items,
    fallbackLinks,
    ttsSummary,
    fromCache: tikiResponse.fromCache,
  };
}

/* ============================================================================
 * OPEN KNOWLEDGE + PUBLIC RSS NEWS (NO API KEY)
 * ============================================================================ */

export interface PublicNewsItem {
  title: string;
  description: string;
  url: string;
  publishedAt?: string;
  source: string;
}

export interface PublicNewsLookupResult {
  ok: boolean;
  query: string;
  items: PublicNewsItem[];
  sourceErrors: string[];
  fromCache?: boolean;
}

function extractXmlTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s+[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  return match ? decodeHtmlAndEntities(match[1].replace(/<[^>]+>/g, ' ').trim()) : '';
}

export async function lookupNewsRss(query = ''): Promise<PublicNewsLookupResult> {
  const feeds = [
    { source: 'Công báo Chính phủ – Văn bản mới ban hành', url: 'https://congbao.chinhphu.vn/cac-van-ban-moi-ban-hanh.rss' },
    { source: 'VnExpress – Tin mới nhất', url: 'https://vnexpress.net/rss/tin-moi-nhat.rss' },
  ];
  const errors: string[] = [];
  const q = normalizeLookupAccents(query);
  const merged: PublicNewsItem[] = [];
  let usedCache = false;

  for (const feed of feeds) {
    const response = await fetchPublicText(feed.url, {
      timeoutMs: 7000,
      accept: 'application/rss+xml, application/xml, text/xml, */*',
      preferNativeOnAndroid: true,
    });
    if (!response.ok || !response.body) {
      errors.push(`${feed.source}: ${response.error || 'không lấy được RSS'}`);
      continue;
    }
    usedCache = usedCache || Boolean(response.fromCache);
    const itemBlocks = response.body.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    for (const block of itemBlocks) {
      const title = extractXmlTag(block, 'title');
      const description = sanitizeTextForTts(extractXmlTag(block, 'description'), 260);
      const link = extractXmlTag(block, 'link') || (block.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] || '');
      const publishedAt = extractXmlTag(block, 'pubDate');
      if (!title || !/^https?:\/\//i.test(link)) continue;
      const searchable = normalizeLookupAccents(`${title} ${description}`);
      if (q && !searchable.includes(q)) continue;
      merged.push({ title, description, url: link, publishedAt, source: feed.source });
    }
  }

  const unique = Array.from(new Map(merged.map((item) => [item.url, item])).values()).slice(0, 8);
  return { ok: unique.length > 0, query, items: unique, sourceErrors: errors, fromCache: usedCache };
}

export interface OpenKnowledgeResult {
  ok: boolean;
  title: string;
  summary: string;
  url: string;
  source: 'Wikipedia' | 'Wikidata' | 'none';
  fromCache?: boolean;
  error?: string;
}

export async function lookupOpenKnowledge(query: string): Promise<OpenKnowledgeResult> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return { ok: false, title: '', summary: '', url: 'https://vi.wikipedia.org/', source: 'none', error: 'Chưa có từ khóa tra cứu.' };

  const wikiUrl = `https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanQuery.replace(/\s+/g, '_'))}`;
  const wikiResponse = await fetchPublicJsonWithMeta<{ title?: string; extract?: string; content_urls?: { desktop?: { page?: string } }; type?: string }>(wikiUrl, { timeoutMs: 7000, preferNativeOnAndroid: true, cacheTtlMs: 7 * 24 * 60 * 60 * 1000 });
  const wiki = wikiResponse.data;
  if (wiki?.extract) {
    return {
      ok: true,
      title: wiki.title || cleanQuery,
      summary: sanitizeTextForTts(wiki.extract, 650),
      url: wiki.content_urls?.desktop?.page || `https://vi.wikipedia.org/wiki/${encodeURIComponent(cleanQuery.replace(/\s+/g, '_'))}`,
      source: 'Wikipedia',
      fromCache: wikiResponse.fromCache,
    };
  }

  const wdUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanQuery)}&language=vi&uselang=vi&format=json&origin=*`;
  const wdResponse = await fetchPublicJsonWithMeta<{ search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string }> }>(wdUrl, { timeoutMs: 7000, preferNativeOnAndroid: true, cacheTtlMs: 7 * 24 * 60 * 60 * 1000 });
  const wd = wdResponse.data;
  const first = wd?.search?.find((item) => item.id && (item.label || item.description));
  if (first) {
    return {
      ok: true,
      title: first.label || cleanQuery,
      summary: sanitizeTextForTts(first.description || `Đã tìm thấy mục dữ liệu ${first.id} trên Wikidata.`, 420),
      url: first.concepturi || `https://www.wikidata.org/wiki/${first.id}`,
      source: 'Wikidata',
      fromCache: wdResponse.fromCache,
    };
  }

  return {
    ok: false,
    title: cleanQuery,
    summary: '',
    url: `https://vi.wikipedia.org/w/index.php?search=${encodeURIComponent(cleanQuery)}`,
    source: 'none',
    error: 'Không lấy được bài phù hợp từ Wikipedia hoặc Wikidata lúc này.',
  };
}

/* ============================================================================
 * 5. PLACES PUBLIC LOOKUP (OSM Nominatim + Photon + Unique Category Visuals)
 * ============================================================================ */

function computeDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/**
 * Generates a unique, crisp SVG card illustration matched to the specific place category
 * and row index (never repeating the shop logo).
 */
export function getPlaceCategoryImage(
  placeName: string,
  hintQuery = '',
  index = 0
): string {
  const norm = normalizeLookupAccents(`${placeName} ${hintQuery}`);
  const palettes: Array<[string, string, string]> = [
    ['#0ea5e9', '#2563eb', '#e0f2fe'],
    ['#f97316', '#dc2626', '#ffedd5'],
    ['#10b981', '#059669', '#d1fae5'],
    ['#8b5cf6', '#6d28d9', '#ede9fe'],
    ['#ec4899', '#be185d', '#fce7f3'],
  ];
  const [c1, c2, badgeBg] = palettes[Math.abs(index) % palettes.length];

  let iconPath =
    '<path d="M24 10c-5.5 0-10 4.5-10 10 0 7.5 10 18 10 18s10-10.5 10-18c0-5.5-4.5-10-10-10zm0 13.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" fill="#fff"/>';
  let tag = 'ĐỊA ĐIỂM';

  if (norm.includes('ca phe') || norm.includes('coffee') || norm.includes('tra sua')) {
    tag = 'CÀ PHÊ';
    iconPath =
      '<path d="M13 17h16v9a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-9zm16 2h3a3 3 0 0 1 0 6h-3v-6zm-17 15h18v2H12v-2z" fill="#fff"/>';
  } else if (norm.includes('xang') || norm.includes('petrolimex') || norm.includes('tram dau')) {
    tag = 'CÂY XĂNG';
    iconPath =
      '<path d="M14 12h12v22H14V12zm3 3v6h6v-6h-6zm11 2 4 4v10a2 2 0 1 1-4 0v-6h-2v-2h2v-6z" fill="#fff"/>';
  } else if (norm.includes('gara') || norm.includes('sua xe') || norm.includes('rua xe') || norm.includes('o to')) {
    tag = 'GARA / XE';
    iconPath =
      '<path d="M31.5 23.5a7 7 0 0 1-9.6 6.5l-7.2 7.2-3.4-3.4 7.2-7.2a7 7 0 0 1 6.5-9.6 6.8 6.8 0 0 1 2.7.5l-4 4 3 3 4-4c.5.9.8 2 .8 3z" fill="#fff"/>';
  } else if (
    norm.includes('oc') ||
    norm.includes('lau') ||
    norm.includes('nuong') ||
    norm.includes('de') ||
    norm.includes('pho') ||
    norm.includes('com') ||
    norm.includes('quan') ||
    norm.includes('nha hang')
  ) {
    tag = 'ẨM THỰC';
    iconPath =
      '<path d="M16 11v11a3 3 0 0 0 2 2.8V36h3V24.8A3 3 0 0 0 23 22V11h-2v8h-1.5v-8h-1.5v8H16.5v-8H16zm12 0c-2.5 0-4 2.7-4 6v7h2.5v12H30V11h-2z" fill="#fff"/>';
  } else if (norm.includes('benh vien') || norm.includes('nha thuoc') || norm.includes('phong kham')) {
    tag = 'Y TẾ';
    iconPath =
      '<path d="M21 12h6v9h9v6h-9v9h-6v-9h-9v-6h9v-9z" fill="#fff"/>';
  }

  const initial = (placeName.trim()[0] || 'V').toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120" viewBox="0 0 160 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="160" height="120" rx="18" fill="url(#g)"/><circle cx="132" cy="24" r="28" fill="#ffffff" fill-opacity="0.14"/><circle cx="24" cy="105" r="24" fill="#ffffff" fill-opacity="0.12"/><g transform="translate(56,22)">${iconPath}</g><rect x="14" y="84" width="76" height="22" rx="11" fill="${badgeBg}" fill-opacity="0.92"/><text x="52" y="99" text-anchor="middle" font-family="sans-serif" font-size="10" font-weight="800" fill="${c2}">${tag}</text><circle cx="132" cy="95" r="13" fill="#ffffff" fill-opacity="0.25"/><text x="132" y="99" text-anchor="middle" font-family="sans-serif" font-size="12" font-weight="800" fill="#ffffff">${initial}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export async function lookupPlacesPublic(
  rawQuery: string,
  userCoords?: { lat: number; lon: number } | null
): Promise<{
  places: AssistantPlaceCard[];
  googleMapsSearchUrl: string;
  googleMapsDirUrl: string;
  ttsSummary: string;
  fromCache?: boolean;
}> {
  const query = rawQuery
    .replace(/^(?:tìm|gợi ý|cho\s+tôi\s+tìm)\s+/i, '')
    .trim() || rawQuery.trim();
  const normalizedFoodQuery = normalizeLookupAccents(query);
  const isFoodQuery = /\b(quan an|nha hang|an uong|mon an|cafe|ca phe|coffee|fast food|do an|bun|pho|com tam|quan nhau)\b/.test(normalizedFoodQuery);
  const foodAmenityTypes = new Set(['restaurant', 'cafe', 'fast_food', 'food_court']);
  const encodedQ = encodeURIComponent(query);
  const googleMapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodedQ}`;
  const googleMapsDirUrl = userCoords
    ? `https://www.google.com/maps/dir/?api=1&origin=${userCoords.lat},${userCoords.lon}&destination=${encodedQ}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodedQ}`;

  const viewboxParam = userCoords
    ? `&viewbox=${(userCoords.lon - 0.08).toFixed(4)},${(userCoords.lat + 0.08).toFixed(4)},${(
        userCoords.lon + 0.08
      ).toFixed(4)},${(userCoords.lat - 0.08).toFixed(4)}`
    : '';

  const nomResponse = await fetchPublicJsonWithMeta<
    Array<{
      display_name?: string;
      name?: string;
      lat?: string;
      lon?: string;
      type?: string;
      class?: string;
      category?: string;
      extratags?: { phone?: string; 'contact:phone'?: string; opening_hours?: string; website?: string; amenity?: string };
    }>
  >(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=20&countrycodes=vn${viewboxParam}&bounded=${userCoords ? '1' : '0'}&q=${encodedQ}`,
    { timeoutMs: 7500, preferNativeOnAndroid: isNativeAndroid(), cacheTtlMs: 24 * 60 * 60 * 1000 }
  );
  const nomRes = nomResponse.data;
  let usedCache = Boolean(nomResponse.fromCache);
  let cards: AssistantPlaceCard[] = [];

  if (Array.isArray(nomRes) && nomRes.length > 0) {
    cards = nomRes
      .filter((item) => {
        const lat = Number(item.lat);
        const lon = Number(item.lon);
        const inRadius = isWithinPlaceRadius(userCoords, lat, lon);
        if (!inRadius) return false;
        if (!isFoodQuery) return true;
        const amenity = (item.extratags?.amenity || (item.class === 'amenity' ? item.type : '') || '').toLowerCase();
        return item.class === 'amenity' && foodAmenityTypes.has(amenity);
      })
      .sort((a, b) => {
        if (!userCoords) return 0;
        return computeDistanceKm(userCoords.lat, userCoords.lon, Number(a.lat), Number(a.lon)) - computeDistanceKm(userCoords.lat, userCoords.lon, Number(b.lat), Number(b.lon));
      })
      .slice(0, 5)
      .map((item, idx) => {
      const displayParts = (item.display_name || query).split(',').map((s) => s.trim()).filter(Boolean);
      const name = (item.name || displayParts[0] || query).trim();
      const address = displayParts.slice(0, 4).join(', ');
      const lat = Number(item.lat);
      const lon = Number(item.lon);
      let distLabel = 'Địa điểm công khai OpenStreetMap';
      if (userCoords && Number.isFinite(lat) && Number.isFinite(lon)) {
        const km = computeDistanceKm(userCoords.lat, userCoords.lon, lat, lon);
        distLabel = km < 1 ? `Cách ~${Math.round(km * 1000)} m` : `Cách ~${km.toFixed(1)} km`;
      }
      const hours = item.extratags?.opening_hours;
      return {
        name,
        status: hours ? `${distLabel} · Giờ mở cửa: ${hours}` : distLabel,
        address: address || 'Việt Nam',
        image: getPlaceCategoryImage(name, query, idx),
        phone: item.extratags?.['contact:phone'] || item.extratags?.phone,
        website:
          item.extratags?.website ||
          (Number.isFinite(lat) && Number.isFinite(lon)
            ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
            : googleMapsSearchUrl),
        directionsQuery: Number.isFinite(lat) && Number.isFinite(lon) ? `${lat},${lon}` : `${name} ${address}`,
      };
    });
  }

  // Photon does not reliably expose OSM amenity tags; never use its untyped
  // geocoder results for food searches, otherwise offices/courts can leak in.
  // For non-food searches retain the existing Photon fallback.
  if (cards.length === 0 && !isFoodQuery) {
    const photonUrl = userCoords
      ? `https://photon.komoot.io/api/?q=${encodedQ}&lat=${userCoords.lat}&lon=${userCoords.lon}&limit=20`
      : `https://photon.komoot.io/api/?q=${encodedQ}&limit=20`;
    const photonResponse = await fetchPublicJsonWithMeta<{
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: { name?: string; street?: string; district?: string; city?: string; country?: string };
      }>;
    }>(photonUrl, { timeoutMs: 7000, cacheTtlMs: 24 * 60 * 60 * 1000 });
    const photon = photonResponse.data;
    usedCache = usedCache || Boolean(photonResponse.fromCache);

    if (Array.isArray(photon?.features) && photon.features.length > 0) {
      cards = photon.features
        .filter((f) => {
          const coords = f.geometry?.coordinates;
          return Array.isArray(coords) && isWithinPlaceRadius(userCoords, Number(coords[1]), Number(coords[0]));
        })
        .sort((a, b) => {
          if (!userCoords) return 0;
          const ac = a.geometry?.coordinates || [0, 0];
          const bc = b.geometry?.coordinates || [0, 0];
          return computeDistanceKm(userCoords.lat, userCoords.lon, Number(ac[1]), Number(ac[0])) - computeDistanceKm(userCoords.lat, userCoords.lon, Number(bc[1]), Number(bc[0]));
        })
        .slice(0, 5)
        .map((f, idx) => {
        const p = f.properties || {};
        const name = (p.name || query).trim();
        const addrParts = [p.street, p.district, p.city].filter(Boolean);
        const lon = f.geometry?.coordinates?.[0];
        const lat = f.geometry?.coordinates?.[1];
        let distLabel = 'Gợi ý từ bản đồ mở';
        if (userCoords && typeof lat === 'number' && typeof lon === 'number') {
          const km = computeDistanceKm(userCoords.lat, userCoords.lon, lat, lon);
          distLabel = km < 1 ? `Cách ~${Math.round(km * 1000)} m` : `Cách ~${km.toFixed(1)} km`;
        }
        return {
          name,
          status: distLabel,
          address: addrParts.join(', ') || 'Việt Nam',
          image: getPlaceCategoryImage(name, query, idx),
          website:
            typeof lat === 'number' && typeof lon === 'number'
              ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`
              : googleMapsSearchUrl,
          directionsQuery:
            typeof lat === 'number' && typeof lon === 'number'
              ? `${lat},${lon}`
              : `${name} ${addrParts.join(' ')}`,
        };
      });
    }
  }

  const ttsSummary =
    cards.length > 0
      ? sanitizeTextForTts(
          `Tìm thấy ${cards.length} địa điểm cho "${query}": ${cards
            .slice(0, 3)
            .map((c) => `${c.name}, ${c.address}`)
            .join('; ')}. Anh bấm mở Google Maps để xem đường đi nhé.`,
          360
        ) + (usedCache ? ' Lưu ý: một phần kết quả lấy từ bộ nhớ đệm, địa chỉ hoặc tình trạng hoạt động có thể đã thay đổi.' : '')
      : sanitizeTextForTts(
          `Chưa lấy được danh sách chi tiết cho "${query}", em đã gắn sẵn nút mở tìm kiếm và chỉ đường trên Google Maps bên dưới.`,
          240
        );

  return {
    places: cards,
    googleMapsSearchUrl,
    googleMapsDirUrl,
    ttsSummary,
    fromCache: usedCache,
  };
}
