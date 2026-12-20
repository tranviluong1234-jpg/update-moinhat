import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ExternalLink,
  Download,
  Film,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Music2,
  Navigation,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AssistantPlaceCard } from '../types/app';
import { audioTaskManager, MediaPlaybackController } from '../services/audioTaskManager';
import {
  _updateChannelTelemetry,
  getMediaPlayerState,
  markChannelPlaybackEnded,
  MediaPlayerState,
  nextVideoTrack,
  openChannelInExternal,
  playMusicTrackList,
  playVideoTrackList,
  prevMusicTrack,
  prevVideoTrack,
  nextMusicTrack,
  seekMusicTo,
  seekVideoTo,
  stopMusic,
  stopVideo,
  subscribeMediaPlayerCommands,
  subscribeMediaPlayerState,
  toggleMusicPlayPause,
  toggleVideoPlayPause,
} from '../services/mediaPlayerStore';
import { openMediaExternalOption } from '../services/mediaSearchService';
import { bestAvailableYouTubeQuality, loadMediaQualityPreference, MediaQualityMode, qualityLabel, saveMediaQualityPreference, VIDEO_QUALITY_OPTIONS, youtubeQualityForMode } from '../services/mediaQuality';
import { registerFullscreenPlayerCloser, showFloatingToast } from '../services/toastBus';
import { openDeepLink } from '../utils/assistantEngine';
import { nativeDownloadDirectMediaUrl, nativeGetVideoScreenBrightness, nativeSetImmersiveVideoMode, nativeSetMediaFullscreenActive, nativeSetVideoOrientation, nativeSetVideoScreenBrightness } from '../utils/capacitorBridge';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  AssistantMiniBrowser,
  AssistantMiniBrowserHandle,
} from './AssistantMiniBrowser';
import { Icon3D } from './Icon3D';
import {
  formatMediaClock,
  loadYouTubeIframeApi,
  YTPlayerInstance,
} from './LiquidMediaPlayer';

export interface ActiveEmbedState {
  type: 'maps_search' | 'maps_directions' | 'youtube';
  title: string;
  embedUrl: string;
  externalUrl: string;
  deepLinkUrl?: string;
  videoId?: string;
  placeCards?: AssistantPlaceCard[];
  expanded: boolean;
  gpsCoords?: { lat: number; lon: number };
  gpsStatusNote?: string;
}

interface TabWebProps {
  isTabActive: boolean;
  showMiniBrowser: boolean;
  onOpenMiniBrowser: (query?: string) => void;
  onCloseMiniBrowser: () => void;
  miniBrowserRef: React.RefObject<AssistantMiniBrowserHandle | null>;
  activeEmbed: ActiveEmbedState | null;
  onSetActiveEmbed: React.Dispatch<React.SetStateAction<ActiveEmbedState | null>>;
  showMediaPlayer?: boolean;
  bottomNavHidden?: boolean;
  onUserScroll?: () => void;
}

const AUTO_HIDE_AFTER_END_MS = 10_000;

export const TabWeb: React.FC<TabWebProps> = ({
  isTabActive,
  showMiniBrowser,
  onOpenMiniBrowser,
  onCloseMiniBrowser,
  miniBrowserRef,
  activeEmbed,
  onSetActiveEmbed,
  showMediaPlayer = true,
  bottomNavHidden = false,
  onUserScroll,
}) => {
  const [playerState, setPlayerState] = useState<MediaPlayerState>(() =>
    getMediaPlayerState()
  );
  const [savedVolume, setSavedVolume] = useState<number>(() =>
    audioTaskManager.getSavedMediaVolume()
  );
  const [isDucked, setIsDucked] = useState<boolean>(() =>
    audioTaskManager.isDucked()
  );
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const [videoFitMode, setVideoFitMode] = useState<'contain' | 'cover'>('contain');
  const [videoOrientationMode, setVideoOrientationMode] = useState<'landscape' | 'auto'>('landscape');
  const [videoHud, setVideoHud] = useState<{ text: string; kind: 'seek' | 'brightness' | 'volume'; value?: number } | null>(null);
  const [videoBrightness, setVideoBrightness] = useState(100);
  const [videoQuality, setVideoQuality] = useState<MediaQualityMode>(() => loadMediaQualityPreference('video'));
  const [videoAvailableQualities, setVideoAvailableQualities] = useState<string[]>([]);
  const [videoQualityNote, setVideoQualityNote] = useState('');
  const gestureRef = useRef<{ startX: number; startY: number; lastX: number; lastY: number; mode: 'pending' | 'seek' | 'brightness' | 'volume'; startTime: number; startBrightness: number; startVolume: number; moved: boolean }>({ startX: 0, startY: 0, lastX: 0, lastY: 0, mode: 'pending', startTime: 0, startBrightness: 100, startVolume: 70, moved: false });
  const lastVideoTapRef = useRef<{ at: number; x: number } | null>(null);
  const lastBrightnessNativeUpdateRef = useRef(0);
  const videoHudTimerRef = useRef<number | null>(null);
  const [musicHideCountdownSec, setMusicHideCountdownSec] = useState<number | null>(null);
  const [videoHideCountdownSec, setVideoHideCountdownSec] = useState<number | null>(null);
  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const [mapLoadState, setMapLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [mapRetryKey, setMapRetryKey] = useState(0);

  const videoYtHostRef = useRef<HTMLDivElement | null>(null);
  const videoPlaceholderRef = useRef<HTMLDivElement | null>(null);
  const videoPortalHostRef = useRef<HTMLDivElement | null>(null);
  const videoPortalPlaceholderRef = useRef<Comment | null>(null);
  const previousBodyOverflowRef = useRef<string>('');
  const [videoPortalHost, setVideoPortalHost] = useState<HTMLDivElement | null>(null);
  const videoYtPlayerRef = useRef<YTPlayerInstance | null>(null);
  const videoYtReadyRef = useRef(false);
  const videoQualityRef = useRef<MediaQualityMode>(videoQuality);
  videoQualityRef.current = videoQuality;

  // A stable React portal host keeps the YouTube iframe instance mounted while
  // moving the fullscreen surface outside transformed/overflow-clipped ancestors.
  useLayoutEffect(() => {
    const host = document.createElement('div');
    host.className = 'w-full min-w-0';
    host.dataset.vlVideoPortalHost = 'true';
    videoPortalHostRef.current = host;
    videoPlaceholderRef.current?.appendChild(host);
    setVideoPortalHost(host);

    return () => {
      videoPortalPlaceholderRef.current?.parentNode?.removeChild(videoPortalPlaceholderRef.current);
      videoPortalPlaceholderRef.current = null;
      host.remove();
      videoPortalHostRef.current = null;
      document.body.classList.remove('vl-video-portal-active');
      document.body.style.overflow = previousBodyOverflowRef.current;
    };
  }, []);

  useLayoutEffect(() => {
    const host = videoPortalHostRef.current;
    const placeholder = videoPlaceholderRef.current;
    if (!host || !placeholder) return;

    if (videoFullscreen) {
      if (host.parentNode === document.body) return;
      const marker = document.createComment('vl-video-player-inline-position');
      placeholder.insertBefore(marker, host);
      videoPortalPlaceholderRef.current = marker;
      previousBodyOverflowRef.current = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      document.body.classList.add('vl-video-portal-active');
      document.body.appendChild(host);
      return () => {
        if (marker.parentNode) marker.parentNode.insertBefore(host, marker);
        marker.parentNode?.removeChild(marker);
        if (videoPortalPlaceholderRef.current === marker) videoPortalPlaceholderRef.current = null;
        document.body.classList.remove('vl-video-portal-active');
        document.body.style.overflow = previousBodyOverflowRef.current;
      };
    }

    const marker = videoPortalPlaceholderRef.current;
    if (marker?.parentNode) {
      marker.parentNode.insertBefore(host, marker);
      marker.parentNode.removeChild(marker);
      videoPortalPlaceholderRef.current = null;
    }
    document.body.classList.remove('vl-video-portal-active');
    document.body.style.overflow = previousBodyOverflowRef.current;
  }, [videoFullscreen, videoPortalHost]);

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { addEventListener?: (name: string, cb: () => void) => void; removeEventListener?: (name: string, cb: () => void) => void } }).connection;
    const refreshPreference = () => setVideoQuality(loadMediaQualityPreference('video'));
    connection?.addEventListener?.('change', refreshPreference);
    return () => connection?.removeEventListener?.('change', refreshPreference);
  }, []);
  const activeVideoTrackRef = useRef(playerState.video.currentTrack);
  const isVideoPlayingRef = useRef(false);

  activeVideoTrackRef.current = playerState.video.currentTrack;
  isVideoPlayingRef.current = playerState.video.isPlaying;

  useEffect(() => {
    const unsubState = subscribeMediaPlayerState(setPlayerState);
    const unsubAudio = audioTaskManager.subscribe((snap) => {
      setSavedVolume(snap.savedMediaVolume);
      setIsDucked(snap.isDucked);
    });
    return () => {
      unsubState();
      unsubAudio();
    };
  }, []);

  // Render maps locally with Leaflet; never navigate the WebView to OSM's export/embed page.
  // Standard OpenStreetMap raster tiles; no API key or third-party token required.
  useEffect(() => {
    if (!activeEmbed || activeEmbed.type === 'youtube' || !mapHostRef.current) return;

    setMapLoadState('loading');
    const host = mapHostRef.current;
    const gps = activeEmbed.gpsCoords;
    const center: [number, number] = gps ? [gps.lat, gps.lon] : [10.7626, 106.6022];
    const map = L.map(host, { zoomControl: true, attributionControl: true }).setView(center, 14);
    mapInstanceRef.current = map;
    let settled = false;
    let tileErrors = 0;
    const failTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setMapLoadState('failed');
      }
    }, 5600);

    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
      crossOrigin: true,
    });
    tiles.on('tileload', () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(failTimer);
        setMapLoadState('ready');
      }
    });
    tiles.on('tileerror', () => {
      tileErrors += 1;
      if (tileErrors >= 3 && !settled) {
        settled = true;
        window.clearTimeout(failTimer);
        setMapLoadState('failed');
      }
    });
    tiles.addTo(map);

    if (gps) {
      L.marker(center, { icon: L.divIcon({
        className: 'vl-web-map-marker',
        html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 5px rgba(37,99,235,.25),0 3px 10px rgba(15,23,42,.35)"></span>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      }) }).addTo(map).bindPopup('Vị trí GPS hiện tại');
    }
    (activeEmbed.placeCards || []).forEach((place) => {
      const match = place.directionsQuery.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (!match) return;
      const lat = Number(match[1]);
      const lon = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        L.marker([lat, lon], { icon: L.divIcon({
          className: 'vl-web-map-marker',
          html: '<span style="display:block;width:22px;height:22px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:linear-gradient(135deg,#9333ea,#db2777);border:2px solid #fff;box-shadow:0 3px 10px rgba(15,23,42,.35)"></span>',
          iconSize: [22, 22],
          iconAnchor: [11, 20],
        }) }).addTo(map).bindPopup(place.name);
      }
    });

    const resizeTimer = window.setTimeout(() => map.invalidateSize(), 120);
    return () => {
      window.clearTimeout(failTimer);
      window.clearTimeout(resizeTimer);
      map.remove();
      if (mapInstanceRef.current === map) mapInstanceRef.current = null;
    };
  }, [activeEmbed?.type, activeEmbed?.title, activeEmbed?.gpsCoords?.lat, activeEmbed?.gpsCoords?.lon, activeEmbed?.placeCards, mapRetryKey]);

  // Ensure default full-screen browser is open whenever Tab Web is shown
  useEffect(() => {
    if (isTabActive && !showMiniBrowser) {
      onOpenMiniBrowser();
    }
  }, [isTabActive, showMiniBrowser, onOpenMiniBrowser]);

  // 10-second auto-hide timer when Music finishes and receives no new command
  useEffect(() => {
    const endedAt = playerState.music.endedAtMs;
    if (!endedAt || !playerState.music.currentTrack || playerState.music.isPlaying || playerState.music.isLoading) {
      setMusicHideCountdownSec(null);
      return;
    }

    const updateCountdown = () => {
      const elapsed = Date.now() - endedAt;
      const remainMs = AUTO_HIDE_AFTER_END_MS - elapsed;
      if (remainMs <= 0) {
        setMusicHideCountdownSec(null);
        stopMusic(true);
        return true;
      }
      setMusicHideCountdownSec(Math.ceil(remainMs / 1000));
      return false;
    };

    if (updateCountdown()) return;
    const interval = window.setInterval(() => {
      if (updateCountdown()) {
        window.clearInterval(interval);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [playerState.music.endedAtMs, playerState.music.currentTrack, playerState.music.isPlaying, playerState.music.isLoading]);

  // 10-second auto-hide timer when Video finishes and receives no new command
  useEffect(() => {
    const endedAt = playerState.video.endedAtMs;
    if (!endedAt || !playerState.video.currentTrack || playerState.video.isPlaying || playerState.video.isLoading) {
      setVideoHideCountdownSec(null);
      return;
    }

    const updateCountdown = () => {
      const elapsed = Date.now() - endedAt;
      const remainMs = AUTO_HIDE_AFTER_END_MS - elapsed;
      if (remainMs <= 0) {
        setVideoHideCountdownSec(null);
        stopVideo(true);
        return true;
      }
      setVideoHideCountdownSec(Math.ceil(remainMs / 1000));
      return false;
    };

    if (updateCountdown()) return;
    const interval = window.setInterval(() => {
      if (updateCountdown()) {
        window.clearInterval(interval);
      }
    }, 500);
    return () => window.clearInterval(interval);
  }, [playerState.video.endedAtMs, playerState.video.currentTrack, playerState.video.isPlaying, playerState.video.isLoading]);

  // Allow diagnostics/settings to dismiss fullscreen before opening a blocking layer.
  useEffect(() => {
    if (!videoFullscreen) return;
    return registerFullscreenPlayerCloser(() => setVideoFullscreen(false));
  }, [videoFullscreen]);

  // Back hardware support for video fullscreen in Tab Web (clean exit without black screen)
  useEffect(() => {
    if (!videoFullscreen || !isTabActive) return;
    return registerBackModalHandler('tab-web-video-fullscreen', () => {
      setVideoFullscreen(false);
      return true;
    });
  }, [videoFullscreen, isTabActive]);

  // Exit and restore the in-page player before paint when leaving Web or when its track stops.
  useLayoutEffect(() => {
    if (!isTabActive || !playerState.video.currentTrack) {
      setVideoFullscreen(false);
    }
  }, [isTabActive, playerState.video.currentTrack]);

  // Immersive system UI and screen brightness are restored when the player exits.
  useEffect(() => {
    if (!videoFullscreen) {
      try { void screen.orientation?.unlock?.(); } catch { /* unsupported */ }
      return;
    }
    document.documentElement.classList.add('vl-video-immersive');
    document.body.classList.add('vl-video-immersive');
    void nativeSetImmersiveVideoMode(true);
    void nativeSetMediaFullscreenActive(true);
    void nativeGetVideoScreenBrightness().then((value) => { if (value !== null) setVideoBrightness(value); });
    return () => {
      document.documentElement.classList.remove('vl-video-immersive');
      document.body.classList.remove('vl-video-immersive');
      void nativeSetImmersiveVideoMode(false);
      void nativeSetMediaFullscreenActive(false);
      void nativeSetVideoScreenBrightness(-1);
      try { void screen.orientation?.unlock?.(); } catch { /* unsupported */ }
    };
  }, [videoFullscreen]);

  useEffect(() => {
    if (!videoFullscreen) {
      void nativeSetVideoOrientation('auto');
      try { void screen.orientation?.unlock?.(); } catch { /* unsupported */ }
      return;
    }
    if (videoOrientationMode === 'landscape') {
      // Native request is the reliable path on Capacitor Android; browser lock is fallback.
      void nativeSetVideoOrientation('landscape');
      try { void screen.orientation?.lock?.('landscape')?.catch(() => {}); } catch { /* unsupported */ }
    } else {
      void nativeSetVideoOrientation('auto');
      try { void screen.orientation?.unlock?.(); } catch { /* unsupported */ }
    }
  }, [videoFullscreen, videoOrientationMode]);

  useEffect(() => () => {
    if (videoHudTimerRef.current !== null) window.clearTimeout(videoHudTimerRef.current);
  }, []);

  const showVideoHud = (text: string, kind: 'seek' | 'brightness' | 'volume', value?: number) => {
    setVideoHud({ text, kind, value });
    if (videoHudTimerRef.current !== null) window.clearTimeout(videoHudTimerRef.current);
    videoHudTimerRef.current = window.setTimeout(() => setVideoHud(null), 850);
  };

  const handleVideoGestureStart = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!videoFullscreen || !event.touches.length) return;
    const touch = event.touches[0];
    gestureRef.current = {
      startX: touch.clientX, startY: touch.clientY, lastX: touch.clientX, lastY: touch.clientY,
      mode: 'pending', startTime: video.currentTimeSec || 0, startBrightness: videoBrightness,
      startVolume: audioTaskManager.getSavedMediaVolume(), moved: false,
    };
  };

  const handleVideoGestureMove = (event: React.TouchEvent<HTMLDivElement>) => {
    if (!videoFullscreen || !event.touches.length) return;
    const touch = event.touches[0];
    const g = gestureRef.current;
    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;
    if (g.mode === 'pending' && (Math.abs(dx) > 12 || Math.abs(dy) > 12)) {
      g.mode = Math.abs(dx) > Math.abs(dy) ? 'seek' : (g.startX < window.innerWidth / 2 ? 'brightness' : 'volume');
      g.moved = true;
    }
    if (g.mode === 'seek') {
      const delta = Math.round(dx / Math.max(1, window.innerWidth) * 180);
      const next = Math.max(0, Math.min(video.durationSec || Number.MAX_SAFE_INTEGER, g.startTime + delta));
      seekVideoTo(next);
      showVideoHud(`${delta >= 0 ? '+' : ''}${delta}s`, 'seek');
    } else if (g.mode === 'brightness') {
      const next = Math.max(10, Math.min(100, Math.round(g.startBrightness - dy / Math.max(1, window.innerHeight) * 100)));
      setVideoBrightness(next);
      if (Date.now() - lastBrightnessNativeUpdateRef.current > 90) {
        lastBrightnessNativeUpdateRef.current = Date.now();
        void nativeSetVideoScreenBrightness(next);
      }
      showVideoHud(`Độ sáng ${next}%`, 'brightness', next);
    } else if (g.mode === 'volume') {
      const next = Math.max(0, Math.min(100, Math.round(g.startVolume - dy / Math.max(1, window.innerHeight) * 100)));
      audioTaskManager.setUserMediaVolume(next);
      applyVolumeToVideoEngine(audioTaskManager.getEffectiveMediaVolume());
      showVideoHud(`Âm lượng media ${next}%`, 'volume', next);
    }
    g.lastX = touch.clientX;
    g.lastY = touch.clientY;
  };

  const handleVideoGestureEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g.moved && event.changedTouches.length) {
      const x = event.changedTouches[0].clientX;
      const now = Date.now();
      const last = lastVideoTapRef.current;
      if (last && now - last.at < 320) {
        const delta = x < window.innerWidth / 2 ? -10 : 10;
        const current = videoYtPlayerRef.current && videoYtReadyRef.current ? videoYtPlayerRef.current.getCurrentTime() : video.currentTimeSec;
        const next = Math.max(0, Math.min(video.durationSec || Number.MAX_SAFE_INTEGER, current + delta));
        seekVideoTo(next);
        showVideoHud(`${delta > 0 ? '+' : ''}${delta}s`, 'seek');
        lastVideoTapRef.current = null;
      } else {
        lastVideoTapRef.current = { at: now, x };
      }
    }
    gestureRef.current.mode = 'pending';
  };

  const handleVideoQualityChange = (mode: MediaQualityMode) => {
    setVideoQuality(mode);
    saveMediaQualityPreference('video', mode);
    const player = videoYtPlayerRef.current;
    if (!player || !videoYtReadyRef.current) {
      setVideoQualityNote('Đã lưu lựa chọn; sẽ áp dụng khi nguồn phát hỗ trợ.');
      return;
    }
    try {
      const levels = player.getAvailableQualityLevels?.() || videoAvailableQualities;
      const requested = youtubeQualityForMode(mode);
      const selected = requested && levels.includes(requested) ? requested : bestAvailableYouTubeQuality(levels);
      if (mode === 'auto-max') {
        setVideoQualityNote('Auto (Max): để YouTube tự điều chỉnh thích ứng lên mức cao nhất ổn định theo băng thông.');
      } else if (selected) {
        player.setPlaybackQuality?.(selected);
        setVideoQualityNote(requested && selected !== requested ? `Nguồn hiện tại chỉ hỗ trợ tối đa ${qualityLabel(selected)}.` : `Đang yêu cầu ${qualityLabel(selected)}. YouTube có thể tự điều chỉnh lại nếu cần.`);
      } else {
        setVideoQualityNote('Player không cung cấp danh sách chất lượng; lựa chọn đã lưu nhưng chưa thể ép mức phát.');
      }
    } catch {
      setVideoQualityNote('Nguồn hiện tại không cho phép thay đổi chất lượng thủ công.');
    }
  };

  const handleVideoDownload = () => {
    const track = playerState.video.currentTrack;
    if (!track) return;
    if (track.youtubeVideoId || track.sourceId === 'youtube' || track.sourceId === 'youtube_music') {
      showFloatingToast({ severity: 'warning', title: 'Không thể tải nguồn này', message: 'YouTube/YouTube Live không cung cấp URL tệp trực tiếp. Không thể tải video/stream được bảo vệ hoặc DRM.' });
      return;
    }
    const directUrl = track.audioPreviewUrl;
    if (!directUrl) {
      showFloatingToast({ severity: 'warning', title: 'Không có tệp tải trực tiếp', message: 'Nguồn này không có URL media trực tiếp đã xác minh. Không tải file cache tạm hoặc file giả.' });
      return;
    }
    void nativeDownloadDirectMediaUrl({ url: directUrl, fileName: `${track.title.replace(/[^a-z0-9._-]/gi, '_')}.m4a` }).then((result) => {
      showFloatingToast({ severity: result.started ? 'success' : 'warning', title: result.started ? 'Đang tải media' : 'Không tải được media', message: result.started ? `Đã đưa vào DownloadManager: ${result.fileName || 'media'}` : (result.error || 'Không thể tải media.') });
    });
  };

  const stopVideoYtEngine = () => {
    if (videoYtPlayerRef.current) {
      try {
        videoYtPlayerRef.current.stopVideo();
      } catch {
        // Ignore
      }
      try {
        videoYtPlayerRef.current.destroy();
      } catch {
        // Ignore
      }
      videoYtPlayerRef.current = null;
      videoYtReadyRef.current = false;
    }
    if (videoYtHostRef.current) {
      videoYtHostRef.current.innerHTML = '';
    }
  };

  const applyVolumeToVideoEngine = (vol0To100: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(vol0To100)));
    if (videoYtPlayerRef.current && videoYtReadyRef.current) {
      try {
        videoYtPlayerRef.current.setVolume(clamped);
      } catch {
        // Ignore
      }
    }
  };

  // Mount dedicated Video Player YouTube IFrame engine (completely separate from Music Player)
  useEffect(() => {
    const track = playerState.video.currentTrack;
    if (!track || !track.playableInApp || track.isSearchOnly || !track.youtubeVideoId) {
      stopVideoYtEngine();
      return;
    }

    let cancelled = false;
    stopVideoYtEngine();

    const controller: MediaPlaybackController = {
      kind: 'movie',
      isPlaying: () => isVideoPlayingRef.current,
      pauseForInterrupt: () => {
        if (videoYtPlayerRef.current && videoYtReadyRef.current) {
          try {
            videoYtPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      },
      resumeFromInterrupt: () => {
        if (videoYtPlayerRef.current && videoYtReadyRef.current) {
          try {
            videoYtPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      },
      applyEffectiveVolume: (effectiveVol0To100) => {
        applyVolumeToVideoEngine(effectiveVol0To100);
      },
      stopAndRelease: stopVideoYtEngine,
    };
    audioTaskManager.registerMediaController(controller);

    const mountYt = async () => {
      const YT = await loadYouTubeIframeApi();
      if (cancelled || !videoYtHostRef.current) return;
      if (!YT?.Player) {
        _updateChannelTelemetry('video', {
          isLoading: false,
          isPlaying: false,
          errorMessage: 'Không tải được trình phát YouTube trong ứng dụng. Bấm "Mở trên YouTube" để xem ngay.',
        });
        return;
      }

      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      videoYtHostRef.current.innerHTML = '';
      videoYtHostRef.current.appendChild(mountEl);

      try {
        videoYtPlayerRef.current = new YT.Player(mountEl, {
          videoId: track.youtubeVideoId!,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            enablejsapi: 1,
            rel: 0,
            modestbranding: 1,
            controls: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              videoYtReadyRef.current = true;
              applyVolumeToVideoEngine(audioTaskManager.getEffectiveMediaVolume());
              try {
                const levels = e.target.getAvailableQualityLevels?.() || [];
                setVideoAvailableQualities(levels);
                const preferred = youtubeQualityForMode(videoQualityRef.current);
                const selected = preferred && levels.includes(preferred) ? preferred : bestAvailableYouTubeQuality(levels);
                if (videoQualityRef.current === 'auto-max') {
                  setVideoQualityNote('Auto (Max): YouTube tự điều chỉnh thích ứng theo băng thông.');
                } else if (selected) {
                  e.target.setPlaybackQuality?.(selected);
                  setVideoQualityNote(preferred && selected !== preferred ? `Nguồn hiện tại chỉ hỗ trợ tối đa ${qualityLabel(selected)}.` : `Đang yêu cầu ${qualityLabel(selected)}.`);
                } else {
                  setVideoQualityNote('YouTube chưa công bố các mức chất lượng khả dụng; đang để Auto.');
                }
                const dur = e.target.getDuration();
                if (Number.isFinite(dur) && dur > 0) {
                  _updateChannelTelemetry('video', { durationSec: dur });
                }
                e.target.playVideo();
              } catch {
                // Autoplay blocked
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
              if (e.data === 1) {
                const dur = e.target.getDuration();
                _updateChannelTelemetry('video', {
                  isPlaying: true,
                  isLoading: false,
                  durationSec: Number.isFinite(dur) && dur > 0 ? dur : undefined,
                  errorMessage: null,
                  endedAtMs: null,
                });
              } else if (e.data === 3) {
                _updateChannelTelemetry('video', { isLoading: true });
              } else if (e.data === 2) {
                _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
              } else if (e.data === 0) {
                const curV = getMediaPlayerState().video;
                if (curV.queue.length > 1 && curV.currentIndex < curV.queue.length - 1) {
                  _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
                  nextVideoTrack();
                } else {
                  markChannelPlaybackEnded('video');
                }
              }
            },
            onError: () => {
              if (cancelled) return;
              _updateChannelTelemetry('video', {
                isPlaying: false,
                isLoading: false,
                errorMessage: 'Video này hạn chế nhúng trực tiếp hoặc cần mạng ổn định. Dùng nút "Mở trên YouTube" để xem ngay.',
              });
            },
          },
        });
      } catch {
        _updateChannelTelemetry('video', {
          isLoading: false,
          isPlaying: false,
          errorMessage: 'Không khởi tạo được trình phát video YouTube.',
        });
      }
    };

    void mountYt();

    return () => {
      cancelled = true;
      audioTaskManager.unregisterMediaController(controller);
      stopVideoYtEngine();
    };
  }, [playerState.video.currentTrack?.id]);

  // Poll playback position & duration for Video seek bar
  useEffect(() => {
    const timer = window.setInterval(() => {
      const track = activeVideoTrackRef.current;
      if (!track || !videoYtPlayerRef.current || !videoYtReadyRef.current) return;
      try {
        const cur = videoYtPlayerRef.current.getCurrentTime();
        const dur = videoYtPlayerRef.current.getDuration();
        if (Number.isFinite(cur) && cur >= 0) {
          _updateChannelTelemetry('video', {
            currentTimeSec: cur,
            durationSec: Number.isFinite(dur) && dur > 0 ? dur : undefined,
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 450);
    return () => window.clearInterval(timer);
  }, []);

  // Subscribe to Video channel commands ONLY
  useEffect(() => {
    return subscribeMediaPlayerCommands((cmd) => {
      if (cmd.target !== 'video') return;
      const track = activeVideoTrackRef.current;

      if (cmd.type === 'stop') {
        stopVideoYtEngine();
        return;
      }

      if (!track || !videoYtPlayerRef.current || !videoYtReadyRef.current) return;
      if (cmd.type === 'play') {
        try {
          applyVolumeToVideoEngine(audioTaskManager.getEffectiveMediaVolume());
          videoYtPlayerRef.current.playVideo();
        } catch {
          // Ignore
        }
      } else if (cmd.type === 'pause') {
        try {
          videoYtPlayerRef.current.pauseVideo();
          _updateChannelTelemetry('video', { isPlaying: false, isLoading: false });
        } catch {
          // Ignore
        }
      } else if (cmd.type === 'seek') {
        try {
          videoYtPlayerRef.current.seekTo(cmd.seconds, true);
          _updateChannelTelemetry('video', { currentTimeSec: cmd.seconds });
        } catch {
          // Ignore
        }
      }
    });
  }, []);

  const music = playerState.music;
  const video = playerState.video;
  const musicTrack = music.currentTrack;
  const videoTrack = video.currentTrack;
  const hasMultipleMusic = music.queue.length > 1;
  const hasMultipleVideo = video.queue.length > 1;

  return (
    <div className="space-y-4 pb-3">
      {/* ======================== 1. TRÌNH PHÁT NHẠC (CHỈ HIỆN KHI ĐANG PHÁT / ĐƯỢC MỞ) ======================== */}
      {showMediaPlayer && musicTrack && (
        <section
          aria-label="Trình phát nhạc"
          className="app-card p-4 space-y-3.5 border border-sky-300/60"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow-md shrink-0">
                <Music2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold truncate">
                  Trình phát nhạc
                </h3>
                <p className="text-[11px] app-text-muted truncate">
                  {musicTrack.sourceLabel}
                  {isDucked ? ' · Đang giảm âm nhường giọng Trợ lý' : ''}
                  {musicHideCountdownSec !== null ? ` · Tự ẩn sau ${musicHideCountdownSec}s` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => stopMusic(true)}
              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-600 dark:text-rose-300 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng nhạc</span>
            </button>
          </div>

          <div className="app-card-muted p-3.5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-14 h-14 rounded-2xl overflow-hidden bg-gradient-to-br from-sky-500/30 to-indigo-600/40 border border-white/60 flex items-center justify-center shrink-0 shadow">
                {musicTrack.thumbnailUrl ? (
                  <img
                    src={musicTrack.thumbnailUrl}
                    alt={musicTrack.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className="w-6 h-6 text-sky-600 dark:text-sky-300" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 block truncate">
                  {music.isLoading
                    ? 'Đang tải âm thanh...'
                    : music.isPlaying
                      ? 'Đang phát nhạc'
                      : musicHideCountdownSec !== null
                        ? `Đã phát xong · Tự ẩn sau ${musicHideCountdownSec} giây`
                        : 'Đang tạm dừng'}
                </span>
                <p className="text-sm sm:text-base font-extrabold truncate mt-0.5">
                  {musicTrack.title}
                </p>
                <p className="text-xs app-text-muted truncate">
                  {musicTrack.artist || 'Nhạc trực tuyến'}
                </p>
              </div>
            </div>

            {(music.searchNotice || music.errorMessage) && (
              <p className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                {music.errorMessage || music.searchNotice}
              </p>
            )}

            {/* Seekable Music Progress Bar */}
            <div>
              <input
                type="range"
                min={0}
                max={music.durationSec ?? 0}
                step={0.5}
                value={
                  music.durationSec
                    ? Math.min(music.currentTimeSec, music.durationSec)
                    : 0
                }
                disabled={!music.durationSec}
                onChange={(e) => seekMusicTo(Number(e.target.value))}
                aria-label="Tua tiến trình bài hát"
                className="h-2 w-full cursor-pointer accent-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] font-bold tabular-nums app-text-muted">
                <span>{formatMediaClock(music.currentTimeSec)}</span>
                <span>{formatMediaClock(music.durationSec)}</span>
              </div>
            </div>

            {/* Music Transport Buttons: Lùi bài / Tạm dừng - Phát / Qua bài */}
            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => prevMusicTrack()}
                aria-label="Lùi bài"
                className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <SkipBack className="w-4 h-4" />
                <span>Lùi bài</span>
              </button>

              <button
                type="button"
                onClick={() => toggleMusicPlayPause(true)}
                aria-label={music.isPlaying ? 'Tạm dừng' : 'Phát'}
                className="min-h-[48px] px-5 rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-white font-extrabold text-xs flex items-center gap-2 shadow-lg hover:scale-[1.03] active:scale-95 transition-transform cursor-pointer"
              >
                {music.isLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : music.isPlaying ? (
                  <Pause className="w-5 h-5" />
                ) : (
                  <Play className="w-5 h-5" />
                )}
                <span>{music.isPlaying ? 'Tạm dừng' : 'Phát'}</span>
              </button>

              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => nextMusicTrack()}
                aria-label="Qua bài"
                className="btn-glass-secondary min-h-[44px] px-3.5 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <span>Qua bài</span>
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Volume control */}
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  audioTaskManager.setUserMediaVolume(savedVolume > 0 ? 0 : 75)
                }
                aria-label="Bật hoặc tắt tiếng nhạc"
                className="text-sky-600 dark:text-sky-300 cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center"
              >
                {savedVolume === 0 ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={savedVolume}
                onChange={(e) =>
                  audioTaskManager.setUserMediaVolume(Number(e.target.value))
                }
                aria-label="Âm lượng trình phát nhạc"
                className="h-1.5 flex-1 cursor-pointer accent-sky-500"
              />
              <span className="text-xs font-bold tabular-nums w-9 text-right">
                {savedVolume}%
              </span>
            </div>

            {/* External options + Queue */}
            {musicTrack.externalOptions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/30">
                {musicTrack.externalOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      audioTaskManager.markExternalAppOpened();
                      void openMediaExternalOption(opt);
                    }}
                    className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}

            {music.queue.length > 1 && (
              <div className="pt-1 border-t border-white/30 space-y-1.5 max-h-36 overflow-y-auto pr-1">
                <p className="text-[11px] font-extrabold app-text-muted uppercase tracking-wider">
                  Danh sách bài hát ({music.queue.length})
                </p>
                {music.queue.map((item, idx) => {
                  const active = idx === music.currentIndex;
                  return (
                    <button
                      key={`${item.id}-${idx}`}
                      type="button"
                      onClick={() => playMusicTrackList(music.queue, idx)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? 'bg-sky-500/20 border border-sky-400/60 font-extrabold'
                          : 'hover:bg-white/30 font-semibold'
                      }`}
                    >
                      <span className="truncate">
                        {idx + 1}. {item.title}
                      </span>
                      <span className="text-[10px] app-text-muted shrink-0">
                        {item.artist}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ======================== 2. TRÌNH XEM VIDEO (RIÊNG BIỆT, CHỈ HIỆN KHI ĐANG XEM) ======================== */}
      <div ref={videoPlaceholderRef} className="w-full min-w-0" />
      {videoPortalHost && (showMediaPlayer || videoFullscreen) && (videoTrack || videoFullscreen) ? createPortal(
        <section
          aria-label="Trình xem video"
          className={videoFullscreen ? 'fixed inset-0 z-[2147483000] m-0 flex h-[100dvh] min-h-[100dvh] w-screen max-w-none flex-col justify-center overflow-hidden rounded-none border-0 bg-black p-0 pointer-events-auto' : 'app-card p-4 space-y-3.5 border border-purple-300/60'}
          style={videoFullscreen ? { position: 'fixed', inset: 0, width: '100vw', height: '100dvh', minHeight: '100dvh', maxWidth: 'none', margin: 0, padding: 0, border: 0, borderRadius: 0, background: '#000', zIndex: 2147483000, overflow: 'hidden', pointerEvents: 'auto', transform: 'none', filter: 'none', display: 'flex', flexDirection: 'column' } : undefined}
        >
          {videoTrack ? (<>

          <div className={videoFullscreen ? 'hidden' : 'flex items-center justify-between gap-2'}>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-purple-500 to-rose-600 text-white flex items-center justify-center shadow-md shrink-0">
                <Film className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold truncate">
                  Trình xem video
                </h3>
                <p className="text-[11px] app-text-muted truncate">
                  {videoTrack.sourceLabel} · Tách riêng hoàn toàn với Trình phát nhạc
                  {videoHideCountdownSec !== null ? ` · Tự ẩn sau ${videoHideCountdownSec}s` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => stopVideo(true)}
              className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold text-rose-600 dark:text-rose-300 cursor-pointer flex items-center gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng video</span>
            </button>
          </div>

          <div className={videoFullscreen ? 'flex min-h-0 w-full flex-1 flex-col p-0' : 'app-card-muted p-3.5 space-y-3'}>
            <div
              className={
                videoFullscreen
                  ? 'relative z-[2147483000] flex h-full min-h-0 w-full flex-1 flex-col justify-center overflow-hidden bg-black p-0'
                  : 'relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-white/30 shadow-lg'
              }
            >
              {videoFullscreen && (
                <div className="relative z-[2147483001] pointer-events-auto flex w-full min-w-0 shrink-0 items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 pb-2 pt-[max(8px,env(safe-area-inset-top))] text-white touch-pan-x [scrollbar-width:none] [-webkit-overflow-scrolling:touch]" style={{ pointerEvents: 'auto', touchAction: 'pan-x', WebkitOverflowScrolling: 'touch' }}>
                  <span className="max-w-[42vw] min-w-[110px] shrink-0 truncate text-xs font-extrabold sm:text-sm">{videoTrack.title}</span>
                  <select data-vl-video-quality="true" aria-label="Chất lượng video" value={videoQuality} onChange={(e) => handleVideoQualityChange(e.target.value as MediaQualityMode)} onPointerDown={(e) => e.stopPropagation()} className="min-h-9 max-w-[132px] shrink-0 rounded-xl border border-white/20 bg-white/15 px-2 py-1.5 text-xs font-bold text-white pointer-events-auto">
                    {VIDEO_QUALITY_OPTIONS.map((option) => <option key={option.value} value={option.value} className="text-slate-900">{option.label}</option>)}
                  </select>
                  <button type="button" data-vl-video-action="fit" onClick={() => setVideoFitMode((v) => v === 'contain' ? 'cover' : 'contain')} className="min-h-9 shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white cursor-pointer pointer-events-auto">{videoFitMode === 'contain' ? 'Lấp đầy' : 'Vừa khung'}</button>
                  <button type="button" data-vl-video-action="orientation" onClick={() => setVideoOrientationMode((v) => v === 'landscape' ? 'auto' : 'landscape')} className="min-h-9 shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white cursor-pointer pointer-events-auto">{videoOrientationMode === 'landscape' ? 'Xoay ngang' : 'Tự động xoay'}</button>
                  <button type="button" data-vl-video-action="download" onClick={handleVideoDownload} className="min-h-9 shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white cursor-pointer flex items-center gap-1 pointer-events-auto"><Download className="w-3.5 h-3.5" />Tải về</button>
                  <button type="button" data-vl-video-action="minimize" onClick={() => setVideoFullscreen(false)} className="min-h-9 shrink-0 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-bold text-white cursor-pointer pointer-events-auto">Thu nhỏ</button>
                  <button type="button" data-vl-video-action="close" onClick={() => stopVideo(true)} className="min-h-9 shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white cursor-pointer pointer-events-auto">Đóng video</button>
                </div>
              )}
              {videoFullscreen && videoQualityNote && <p className="px-2 pb-1 text-[10px] text-white/65 shrink-0">{videoQualityNote}</p>}
              <div
                className={
                  videoFullscreen
                    ? 'relative min-h-0 w-full h-full flex-1 overflow-hidden bg-black'
                    : 'w-full h-full'
                }
              >
                <div ref={videoYtHostRef} className="w-full h-full overflow-hidden" style={{ filter: videoFullscreen ? `brightness(${videoBrightness}%)` : undefined, transform: videoFitMode === 'cover' ? 'scale(1.2)' : 'none', transformOrigin: 'center center' }} />
                {videoFullscreen && (
                  <div data-vl-video-gesture="true" className="absolute inset-0 z-20 touch-none select-none" onTouchStart={handleVideoGestureStart} onTouchMove={handleVideoGestureMove} onTouchEnd={handleVideoGestureEnd} onTouchCancel={() => { gestureRef.current.mode = 'pending'; }}>
                    {videoHud && <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 min-w-36 rounded-2xl bg-black/80 text-white px-5 py-3 text-lg font-extrabold shadow-xl pointer-events-none text-center">{videoHud.text}{videoHud.value !== undefined && <div className="mt-2 h-1.5 w-full rounded-full bg-white/25 overflow-hidden"><div className="h-full rounded-full bg-white" style={{ width: `${videoHud.value}%` }} /></div>}</div>}
                  </div>
                )}
              </div>
            </div>

            <div className={videoFullscreen ? 'hidden' : 'flex items-start justify-between gap-2'}>
              <div className="min-w-0 flex-1">
                <p className="text-sm sm:text-base font-extrabold truncate">
                  {videoTrack.title}
                </p>
                <p className="text-xs app-text-muted truncate">
                  {videoTrack.artist || 'YouTube Video'}
                  {videoHideCountdownSec !== null ? ` · Tự ẩn sau ${videoHideCountdownSec} giây` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVideoFullscreen((v) => !v)}
                aria-label={videoFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}
                className="btn-glass-secondary min-h-[36px] px-2.5 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                {videoFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{videoFullscreen ? 'Thu gọn' : 'Toàn màn hình'}</span>
              </button>
            </div>

            <div className={videoFullscreen ? 'hidden' : 'flex flex-wrap items-center gap-2'}>
              <label className="text-xs font-bold app-text-muted" htmlFor="vl-video-quality">Chất lượng phát</label>
              <select id="vl-video-quality" value={videoQuality} onChange={(e) => handleVideoQualityChange(e.target.value as MediaQualityMode)} className="min-h-[36px] rounded-xl border border-white/30 bg-white/60 dark:bg-slate-900/60 px-3 text-xs font-bold">
                {VIDEO_QUALITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              {videoQualityNote && <span className="text-[11px] app-text-muted">{videoQualityNote}</span>}
            </div>

            {!videoFullscreen && videoQuality === 'hd1080-60' && <p className="text-[10px] app-text-muted">*YouTube IFrame API chỉ công bố mức 1080p, không xác nhận riêng tốc độ 60 fps.</p>}
            {!videoFullscreen && video.errorMessage && (
              <p className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                {video.errorMessage}
              </p>
            )}

            {/* Seekable Video Progress Bar */}
            <div className={videoFullscreen ? 'hidden' : ''}>
              <input
                type="range"
                min={0}
                max={video.durationSec ?? 0}
                step={0.5}
                value={
                  video.durationSec
                    ? Math.min(video.currentTimeSec, video.durationSec)
                    : 0
                }
                disabled={!video.durationSec}
                onChange={(e) => seekVideoTo(Number(e.target.value))}
                aria-label="Tua tiến trình video"
                className="h-2 w-full cursor-pointer accent-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] font-bold tabular-nums app-text-muted">
                <span>{formatMediaClock(video.currentTimeSec)}</span>
                <span>{formatMediaClock(video.durationSec)}</span>
              </div>
            </div>

            {/* Video Transport Buttons: Video trước / Tạm dừng - Phát / Qua video */}
            <div className={videoFullscreen ? 'hidden' : 'flex flex-wrap items-center justify-center gap-3 pt-1'}>
              <button
                type="button"
                disabled={!hasMultipleVideo}
                onClick={() => prevVideoTrack()}
                aria-label="Video trước"
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <SkipBack className="w-4 h-4" />
                <span>Video trước</span>
              </button>

              <button
                type="button"
                onClick={() => toggleVideoPlayPause(true)}
                aria-label={video.isPlaying ? 'Tạm dừng video' : 'Phát video'}
                className="min-h-[48px] px-5 rounded-full bg-gradient-to-br from-purple-500 to-rose-600 text-white font-extrabold text-xs flex items-center gap-2 shadow-lg hover:scale-[1.03] active:scale-95 transition-transform cursor-pointer"
              >
                {video.isLoading ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : video.isPlaying ? (
                  <Pause className="w-5 h-5" />
                ) : (
                  <Play className="w-5 h-5" />
                )}
                <span>{video.isPlaying ? 'Tạm dừng' : 'Phát video'}</span>
              </button>

              <button
                type="button"
                disabled={!hasMultipleVideo}
                onClick={() => nextVideoTrack()}
                aria-label="Qua video"
                className="btn-glass-secondary min-h-[42px] px-3 text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <span>Qua video</span>
                <SkipForward className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void openChannelInExternal('video', 'youtube')}
                className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở trên YouTube</span>
              </button>
              <button type="button" onClick={handleVideoDownload} className="btn-glass-secondary min-h-[40px] px-3 text-xs font-bold flex items-center gap-1 cursor-pointer">
                <Download className="w-3.5 h-3.5" />
                <span>Tải về</span>
              </button>
            </div>

            {video.queue.length > 1 && (
              <div className={`pt-1 border-t border-white/30 space-y-1.5 max-h-36 overflow-y-auto pr-1 ${videoFullscreen ? 'hidden' : ''}`}>
                <p className="text-[11px] font-extrabold app-text-muted uppercase tracking-wider">
                  Danh sách video ({video.queue.length})
                </p>
                {video.queue.map((item, idx) => {
                  const active = idx === video.currentIndex;
                  return (
                    <button
                      key={`${item.id}-${idx}`}
                      type="button"
                      onClick={() => playVideoTrackList(video.queue, idx)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? 'bg-purple-500/20 border border-purple-400/60 font-extrabold'
                          : 'hover:bg-white/30 font-semibold'
                      }`}
                    >
                      <span className="truncate">
                        {idx + 1}. {item.title}
                      </span>
                      <span className="text-[10px] app-text-muted shrink-0">
                        {item.artist}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          </>) : null}
        </section>,
        videoPortalHost
      ) : null}

      {/* ======================== 3. BẢN ĐỒ TÌM ĐƯỜNG GOOGLE MAPS VỚI GPS THỰC ======================== */}
      {activeEmbed && (
        <div
          className={`app-card overflow-hidden flex flex-col transition-all duration-300 ${
            activeEmbed.expanded ? 'min-h-[calc(100dvh-160px)]' : 'min-h-[320px]'
          }`}
        >
          <div className="px-4 py-2.5 border-b border-white/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Icon3D
                name={activeEmbed.type === 'youtube' ? 'music' : 'address'}
                size={28}
              />
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-extrabold truncate block">
                  {activeEmbed.title}
                </span>
                {activeEmbed.gpsStatusNote && (
                  <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1 truncate">
                    <Navigation className="w-3 h-3 shrink-0" />
                    <span>{activeEmbed.gpsStatusNote}</span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openDeepLink(
                    activeEmbed.deepLinkUrl || activeEmbed.externalUrl,
                    activeEmbed.externalUrl
                  )
                }
                className="btn-glass-3d min-h-[34px] px-3 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>
                  {activeEmbed.type === 'youtube'
                    ? 'Mở bằng app YouTube'
                    : 'Mở app Google Maps'}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetActiveEmbed((prev) =>
                    prev ? { ...prev, expanded: !prev.expanded } : null
                  )
                }
                className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold cursor-pointer"
              >
                {activeEmbed.expanded ? 'Thu gọn' : 'Toàn màn hình'}
              </button>
              <button
                type="button"
                onClick={() => onSetActiveEmbed(null)}
                aria-label="Đóng khung xem"
                className="btn-glass-secondary min-h-[34px] px-2.5 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Đóng</span>
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
            {activeEmbed.type !== 'youtube' && (
              <div className={`relative w-full shrink-0 bg-slate-100 dark:bg-slate-900 ${activeEmbed.placeCards ? 'h-64 sm:h-72' : activeEmbed.expanded ? 'h-[60vh] min-h-[420px]' : 'h-64'}`}>
                <div ref={mapHostRef} className="absolute inset-0 z-0" aria-label="Bản đồ vị trí" />
                {mapLoadState === 'loading' && (
                  <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white/70 dark:bg-slate-900/70 pointer-events-none">
                    <span className="rounded-xl bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold shadow">Đang tải bản đồ…</span>
                  </div>
                )}
                {mapLoadState === 'failed' && (
                  <div className="absolute inset-0 z-[600] flex items-center justify-center p-4 bg-slate-100/95 dark:bg-slate-900/95">
                    <div className="max-w-xs text-center space-y-3">
                      <p className="text-sm font-extrabold">Không tải được bản đồ trực tiếp</p>
                      <p className="text-xs app-text-muted">Kết nối máy chủ bản đồ bị gián đoạn. Danh sách địa điểm bên dưới vẫn sử dụng bình thường.</p>
                      <div className="flex flex-wrap justify-center gap-2">
                        <button type="button" onClick={() => setMapRetryKey((v) => v + 1)} className="btn-glass-secondary min-h-[36px] px-3 text-xs font-bold">Thử tải lại</button>
                        <button type="button" onClick={() => {
                          const gps = activeEmbed.gpsCoords;
                          if (gps) {
                            const url = `https://www.google.com/maps/search/?api=1&query=${gps.lat},${gps.lon}`;
                            void openDeepLink(`geo:${gps.lat},${gps.lon}?q=${gps.lat},${gps.lon}`, url);
                          } else {
                            void openDeepLink(activeEmbed.deepLinkUrl || activeEmbed.externalUrl, activeEmbed.externalUrl);
                          }
                        }} className="btn-glass-3d min-h-[36px] px-3 text-xs font-bold">Mở app Google Maps</button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {activeEmbed.placeCards && activeEmbed.placeCards.length > 0 && (
              <div className="p-3 space-y-2.5 overflow-y-auto">
                {activeEmbed.placeCards.map((place, idx) => (
                  <div
                    key={idx}
                    className="app-card-muted p-3 flex flex-col sm:flex-row gap-3"
                  >
                    <img
                      src={place.image}
                      alt={place.name}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-full sm:w-24 h-28 sm:h-24 rounded-2xl object-cover shrink-0 border border-white/70"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <p className="text-sm font-extrabold truncate">{place.name}</p>
                      <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        {place.status}
                      </p>
                      <p className="text-xs app-text-muted truncate">{place.address}</p>

                      <div className="flex flex-wrap gap-1.5 pt-1.5">
                        <a
                          href={`https://www.google.com/search?q=${encodeURIComponent(`menu ${place.name}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold"
                        >
                          Menu
                        </a>
                        {place.phone && (
                          <button
                            type="button"
                            onClick={() =>
                              openDeepLink(`tel:${place.phone}`, `tel:${place.phone}`)
                            }
                            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                          >
                            Gọi
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const lat = activeEmbed.gpsCoords?.lat ?? 10.7626;
                            const lon = activeEmbed.gpsCoords?.lon ?? 106.6022;
                            const pad = 0.035;
                            const dirUrl = `https://www.google.com/maps/@${lat},${lon},14z`; 
                            onSetActiveEmbed({
                              type: 'maps_directions',
                              title: `Chỉ đường tới ${place.name}`,
                              embedUrl: dirUrl,
                              externalUrl: `https://www.google.com/maps/dir/?api=1&${
                                activeEmbed.gpsCoords
                                  ? `origin=${activeEmbed.gpsCoords.lat},${activeEmbed.gpsCoords.lon}&`
                                  : ''
                              }destination=${encodeURIComponent(place.directionsQuery)}`,
                              deepLinkUrl: `comgooglemaps://?daddr=${encodeURIComponent(place.directionsQuery)}`,
                              expanded: true,
                              gpsCoords: activeEmbed.gpsCoords,
                              gpsStatusNote: activeEmbed.gpsStatusNote,
                            });
                          }}
                          className="btn-glass-3d min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                        >
                          Đường đi
                        </button>
                        {place.website && (
                          <a
                            href={place.website}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold"
                          >
                            Trang web
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.share) {
                              navigator
                                .share({
                                  title: place.name,
                                  text: `${place.name} - ${place.address}`,
                                  url: place.website || activeEmbed.externalUrl,
                                })
                                .catch(() => {});
                            } else {
                              openDeepLink('zalo://', 'https://zalo.me/');
                            }
                          }}
                          className="btn-glass-secondary min-h-[30px] px-2.5 text-[11px] font-bold cursor-pointer"
                        >
                          Chia sẻ
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ======================== 4. TRÌNH DUYỆT WEB TOÀN MÀN HÌNH (MẶC ĐỊNH) ======================== */}
      <AssistantMiniBrowser
        ref={miniBrowserRef}
        open={showMiniBrowser}
        isTabActive={isTabActive}
        fullScreenMode
        bottomNavHidden={bottomNavHidden}
        onContentScroll={onUserScroll}
        onClose={onCloseMiniBrowser}
        onStatusToast={(msg) =>
          showFloatingToast({
            severity: 'info',
            title: 'Trình duyệt Web',
            message: msg,
          })
        }
      />
    </div>
  );
};
