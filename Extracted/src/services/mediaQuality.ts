export type MediaQualityMode = 'auto-max' | 'hd2160' | 'hd1440' | 'hd1080-60' | 'hd1080' | 'hd720' | 'large' | 'medium' | 'small' | 'audio-lossless' | 'audio-320' | 'audio-256' | 'audio-128';
export type MediaQualityChannel = 'video' | 'music';

export function getMediaNetworkBucket(): 'wifi' | 'mobile' {
  const nav = navigator as Navigator & { connection?: { type?: string; effectiveType?: string } };
  const type = (nav.connection?.type || '').toLowerCase();
  const effective = (nav.connection?.effectiveType || '').toLowerCase();
  if (type === 'wifi') return 'wifi';
  if (type === 'cellular' || ['slow-2g', '2g', '3g', '4g'].includes(effective)) return 'mobile';
  return 'wifi';
}

const STORAGE_KEY = 'vl_media_quality_preferences_v1';
type Preferences = Partial<Record<'wifi' | 'mobile', Partial<Record<MediaQualityChannel, MediaQualityMode>>>>;

export function loadMediaQualityPreference(channel: MediaQualityChannel): MediaQualityMode {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Preferences;
    return all[getMediaNetworkBucket()]?.[channel] || 'auto-max';
  } catch {
    return 'auto-max';
  }
}

export function saveMediaQualityPreference(channel: MediaQualityChannel, mode: MediaQualityMode): void {
  try {
    const all = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Preferences;
    const network = getMediaNetworkBucket();
    all[network] = { ...(all[network] || {}), [channel]: mode };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage may be unavailable in private/embedded contexts; playback remains usable.
  }
}

export const VIDEO_QUALITY_OPTIONS: Array<{ value: MediaQualityMode; label: string; yt?: string }> = [
  { value: 'auto-max', label: 'Auto (Max)' },
  { value: 'hd2160', label: '4K / 2160p', yt: 'hd2160' },
  { value: 'hd1440', label: '1440p', yt: 'hd1440' },
  { value: 'hd1080-60', label: '1080p60*', yt: 'hd1080' },
  { value: 'hd1080', label: '1080p', yt: 'hd1080' },
  { value: 'hd720', label: '720p', yt: 'hd720' },
  { value: 'large', label: '480p', yt: 'large' },
  { value: 'medium', label: '360p', yt: 'medium' },
  { value: 'small', label: '240p', yt: 'small' },
];

export const AUDIO_QUALITY_OPTIONS: Array<{ value: MediaQualityMode; label: string }> = [
  { value: 'auto-max', label: 'Auto (Max)' },
  { value: 'audio-lossless', label: 'Lossless / Hi-Res' },
  { value: 'audio-320', label: '320 kbps' },
  { value: 'audio-256', label: '256 kbps' },
  { value: 'audio-128', label: '128 kbps' },
];

export function youtubeQualityForMode(mode: MediaQualityMode): string | null {
  return VIDEO_QUALITY_OPTIONS.find((item) => item.value === mode)?.yt || null;
}

export function bestAvailableYouTubeQuality(levels: string[]): string | null {
  const rank = ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
  return rank.find((level) => levels.includes(level)) || levels[0] || null;
}

export function qualityLabel(level: string | null | undefined): string {
  const labels: Record<string, string> = {
    hd2160: '2160p (4K)', hd1440: '1440p', hd1080: '1080p', hd720: '720p',
    large: '480p', medium: '360p', small: '240p', tiny: '144p',
  };
  return level ? (labels[level] || level) : 'chưa công bố';
}
