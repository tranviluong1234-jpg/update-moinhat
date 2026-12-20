import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  EyeOff,
  Film,
  Loader2,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { audioTaskManager, MediaPlaybackController } from '../services/audioTaskManager';
import {
  _updateChannelTelemetry,
  _applyNativeMusicState,
  _clearNativeMusicState,
  getMediaPlayerState,
  markChannelPlaybackEnded,
  MediaPlayerState,
  nextMusicTrack,
  openChannelInExternal,
  pauseVideo,
  prevMusicTrack,
  seekMusicTo,
  setMediaViewMode,
  stopMusic,
  stopVideo,
  subscribeMediaPlayerCommands,
  subscribeMediaPlayerState,
  toggleMusicPlayPause,
  toggleVideoPlayPause,
} from '../services/mediaPlayerStore';
import { openMediaExternalOption } from '../services/mediaSearchService';
import { showFloatingToast } from '../services/toastBus';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  getBridge,
  isNativeAndroid,
  nativeControlMusicPlayback,
  nativeGetMusicPlaybackState,
  nativeStartMusicPlayback,
} from '../utils/capacitorBridge';
import { TabId } from '../types/app';
import { AUDIO_QUALITY_OPTIONS, bestAvailableYouTubeQuality, loadMediaQualityPreference, MediaQualityMode, qualityLabel, saveMediaQualityPreference } from '../services/mediaQuality';

export interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  setPlaybackQuality?: (quality: string) => void;
  destroy: () => void;
}

export interface YTGlobal {
  Player: new (
    element: HTMLElement,
    config: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
        onError?: (e: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTGlobal;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTGlobal | null> | null = null;

export function loadYouTubeIframeApi(): Promise<YTGlobal | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(window.YT?.Player ? window.YT : null), 9000);
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      try {
        prevReady?.();
      } catch {
        // Ignore
      }
      resolve(window.YT?.Player ? window.YT : null);
    };
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        resolve(null);
      };
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

let nativeMusicControllerTrackId: string | null = null;

export function formatMediaClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface LiquidMediaPlayerProps {
  activeTab?: TabId;
  onNavigateToTab?: (tab: TabId) => void;
}

export const LiquidMediaPlayer: React.FC<LiquidMediaPlayerProps> = ({
  activeTab,
  onNavigateToTab,
}) => {
  const [playerState, setPlayerState] = useState<MediaPlayerState>(() => getMediaPlayerState());
  const [savedVolume, setSavedVolume] = useState<number>(() => audioTaskManager.getSavedMediaVolume());
  const [isDucked, setIsDucked] = useState<boolean>(() => audioTaskManager.isDucked());
  const [musicQuality, setMusicQuality] = useState<MediaQualityMode>(() => loadMediaQualityPreference('music'));
  const [musicQualityNote, setMusicQualityNote] = useState('');
  const [musicAvailableQualities, setMusicAvailableQualities] = useState<string[]>([]);
  const [capsuleCollapsed, setCapsuleCollapsed] = useState(false);
  const musicQualityRef = useRef<MediaQualityMode>(musicQuality);
  musicQualityRef.current = musicQuality;

  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { addEventListener?: (name: string, cb: () => void) => void; removeEventListener?: (name: string, cb: () => void) => void } }).connection;
    const refreshPreference = () => setMusicQuality(loadMediaQualityPreference('music'));
    connection?.addEventListener?.('change', refreshPreference);
    return () => connection?.removeEventListener?.('change', refreshPreference);
  }, []);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const ytReadyRef = useRef(false);
  const activeMusicTrackRef = useRef(playerState.music.currentTrack);
  const isMusicPlayingRef = useRef(false);
  const nativeMusicTrackIdRef = useRef<string | null>(null);
  activeMusicTrackRef.current = playerState.music.currentTrack;
  isMusicPlayingRef.current = playerState.music.isPlaying;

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

  useEffect(() => {
    if (!isNativeAndroid()) return;
    const bridge = getBridge();
    if (!bridge?.addListener) return;
    let disposed = false;
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    bridge.addListener('nativeMusicState', (payload: any) => {
      if (disposed) return;
      if (payload?.stopped || payload?.active === false) {
        _clearNativeMusicState();
        nativeMusicTrackIdRef.current = null;
        isMusicPlayingRef.current = false;
        audioTaskManager.notifyMediaPlaybackState(false, Boolean(payload?.byUser));
        return;
      }
      nativeMusicTrackIdRef.current = payload?.trackId || null;
      nativeMusicControllerTrackId = payload?.trackId || null;
      const wasPlaying = isMusicPlayingRef.current;
      _applyNativeMusicState(payload || {});
      isMusicPlayingRef.current = Boolean(payload?.playing);
      if (wasPlaying !== Boolean(payload?.playing) || Boolean(payload?.byUser)) {
        audioTaskManager.notifyMediaPlaybackState(Boolean(payload?.playing), Boolean(payload?.byUser));
      }
    }).then((handle) => {
      if (disposed) void handle.remove();
      else listenerHandle = handle;
    }).catch(() => {});
    void nativeGetMusicPlaybackState().then((snapshot) => {
      if (!disposed && snapshot?.active) {
        const wasPlaying = isMusicPlayingRef.current;
        _applyNativeMusicState(snapshot);
        nativeMusicTrackIdRef.current = snapshot.trackId || null;
        nativeMusicControllerTrackId = snapshot.trackId || null;
        isMusicPlayingRef.current = Boolean(snapshot.playing);
        if (wasPlaying !== Boolean(snapshot.playing)) {
          audioTaskManager.notifyMediaPlaybackState(Boolean(snapshot.playing), false);
        }
      }
    });
    return () => {
      disposed = true;
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  useEffect(() => {
    if (playerState.musicViewMode !== 'full') return;
    return registerBackModalHandler('liquid-media-player-full', () => {
      setMediaViewMode('mini');
      return true;
    });
  }, [playerState.musicViewMode]);

  const stopMusicEngines = (preserveNativeTrack = false) => {
    if (!preserveNativeTrack && nativeMusicTrackIdRef.current) {
      void nativeControlMusicPlayback('stop', { byUser: false });
      nativeMusicTrackIdRef.current = null;
      nativeMusicControllerTrackId = null;
    }
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {
        // Ignore
      }
    }
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.stopVideo();
      } catch {
        // Ignore
      }
      try {
        ytPlayerRef.current.destroy();
      } catch {
        // Ignore
      }
      ytPlayerRef.current = null;
      ytReadyRef.current = false;
    }
    if (ytHostRef.current) {
      ytHostRef.current.innerHTML = '';
    }
  };

  const applyVolumeToMusicEngine = (effectiveVol0To100: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(effectiveVol0To100)));
    if (nativeMusicTrackIdRef.current) {
      void nativeControlMusicPlayback('volume', { volume: clamped, byUser: false });
      return;
    }
    if (audioRef.current) {
      audioRef.current.volume = clamped / 100;
    }
    if (ytPlayerRef.current && ytReadyRef.current) {
      try {
        ytPlayerRef.current.setVolume(clamped);
      } catch {
        // Ignore
      }
    }
  };

  // Mount / load Music Player engine whenever music.currentTrack.id changes
  useEffect(() => {
    const track = playerState.music.currentTrack;
    if (!track || !track.playableInApp || track.isSearchOnly) {
      stopMusicEngines();
      return;
    }

    let cancelled = false;
    const reuseExistingNativeTrack = Boolean(
      isNativeAndroid() && track.audioPreviewUrl && nativeMusicTrackIdRef.current === track.id
    );
    stopMusicEngines(reuseExistingNativeTrack);

    // Android direct audio streams are played by a dedicated native Foreground Service.
    // YouTube iframe tracks remain on the existing embedded path (subject to YouTube background policy).
    if (isNativeAndroid() && track.audioPreviewUrl) {
      const nativeQueue = playerState.music.queue
        .filter((item) => Boolean(item.audioPreviewUrl && item.audioPreviewUrl.startsWith('https://')))
        .map((item) => ({
          id: item.id,
          title: item.title,
          artist: item.artist,
          audioPreviewUrl: item.audioPreviewUrl as string,
          durationSec: item.durationSec,
        }));
      const nativeIndex = Math.max(0, nativeQueue.findIndex((item) => item.id === track.id));
      nativeMusicTrackIdRef.current = track.id;
      nativeMusicControllerTrackId = track.id;
      setMusicAvailableQualities([]);
      setMusicQualityNote('Đang phát bằng Native Music Player · Foreground Service · MediaSessionCompat (hỗ trợ phát nền).');

      const nativeController: MediaPlaybackController = {
        kind: 'music',
        isPlaying: () => isMusicPlayingRef.current,
        pauseForInterrupt: () => { void nativeControlMusicPlayback('pause', { byUser: false }); },
        resumeFromInterrupt: () => { void nativeControlMusicPlayback('play', { byUser: false }); },
        applyEffectiveVolume: (value) => { void nativeControlMusicPlayback('volume', { volume: Math.max(0, Math.min(100, Math.round(value))), byUser: false }); },
        stopAndRelease: () => {
          // React may remount the visible player while the native service keeps playing.
          // Replacing the bridge controller for the same track must not stop that session.
          if (nativeMusicControllerTrackId === track.id) return;
          void nativeControlMusicPlayback('stop', { byUser: false });
          nativeMusicTrackIdRef.current = null;
        },
      };
      audioTaskManager.registerMediaController(nativeController);

      void (async () => {
        const existing = await nativeGetMusicPlaybackState();
        if (cancelled) return;
        if (existing?.active && existing.trackId === track.id) {
          _applyNativeMusicState(existing);
          nativeMusicTrackIdRef.current = track.id;
          return;
        }
        const result = await nativeStartMusicPlayback({
          tracks: nativeQueue,
          startIndex: nativeIndex,
          volume: audioTaskManager.getEffectiveMediaVolume(),
        });
        if (cancelled) return;
        if (!result.ok) {
          nativeMusicTrackIdRef.current = null;
          nativeMusicControllerTrackId = null;
          _updateChannelTelemetry('music', {
            isPlaying: false,
            isLoading: false,
            errorMessage: result.error || 'Không khởi chạy được Native Music Player.',
          });
          showFloatingToast({
            severity: 'error',
            title: 'Không bật được nhạc nền',
            message: result.error || 'Android không cho khởi chạy dịch vụ phát nhạc nền.',
          });
        }
      })();

      return () => {
        cancelled = true;
        // Deliberately do not stop/release the native player on React component cleanup.
      };
    }

    const controller: MediaPlaybackController = {
      kind: 'music',
      isPlaying: () => isMusicPlayingRef.current,
      pauseForInterrupt: () => {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.pause();
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      },
      resumeFromInterrupt: () => {
        if (track.audioPreviewUrl && audioRef.current) {
          void audioRef.current.play().catch(() => {});
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      },
      applyEffectiveVolume: applyVolumeToMusicEngine,
      stopAndRelease: stopMusicEngines,
    };

    audioTaskManager.registerMediaController(controller);

    let ytStartupTimer: number | null = null;
    if (track.audioPreviewUrl && audioRef.current) {
      const audio = audioRef.current;
      audio.src = track.audioPreviewUrl;
      setMusicAvailableQualities([]);
      setMusicQualityNote('Nguồn AAC preview cố định; nhà cung cấp không có các bản bitrate để chuyển.');
      audio.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
      audio.play().catch(() => {
        if (!cancelled) {
          _updateChannelTelemetry('music', {
            isPlaying: false,
            isLoading: false,
            errorMessage: 'Trình duyệt chặn tự phát. Vui lòng chạm nút Phát.',
          });
        }
      });
    } else if (track.youtubeVideoId) {
      const videoId = track.youtubeVideoId;
      let startedPlayback = false;
      ytStartupTimer = window.setTimeout(() => {
        if (cancelled || startedPlayback || isMusicPlayingRef.current) return;
        _updateChannelTelemetry('music', {
          isPlaying: false,
          isLoading: false,
          errorMessage: 'Không tự phát được nhạc nhúng trong app. Chạm "Mở YouTube" để nghe ngay.',
        });
        audioTaskManager.notifyMediaPlaybackState(false, false);
        showFloatingToast({
          severity: 'warning',
          title: 'Nhạc chưa thể tự phát nhúng',
          message: `Bấm "Mở YouTube" để phát "${track.title}" ngay trong ứng dụng YouTube.`,
          actions: [
            {
              label: 'Mở YouTube',
              primary: true,
              onClick: () => {
                void openChannelInExternal('music', 'youtube');
              },
            },
          ],
        });
      }, 7500);

      void loadYouTubeIframeApi().then((YT) => {
        if (cancelled || !YT?.Player || !ytHostRef.current) {
          if (ytStartupTimer !== null) {
            window.clearTimeout(ytStartupTimer);
            ytStartupTimer = null;
          }
          if (!cancelled && !YT?.Player) {
            _updateChannelTelemetry('music', {
              isPlaying: false,
              isLoading: false,
              errorMessage: 'Không tải được trình phát YouTube nhúng. Hãy bấm "Mở YouTube".',
            });
          }
          return;
        }
        ytHostRef.current.innerHTML = '';
        const mountNode = document.createElement('div');
        mountNode.className = 'h-full w-full';
        ytHostRef.current.appendChild(mountNode);

        ytPlayerRef.current = new YT.Player(mountNode, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              const levels = e.target.getAvailableQualityLevels?.() || [];
              setMusicAvailableQualities(levels);
              const best = bestAvailableYouTubeQuality(levels);
              if (best) {
                setMusicQualityNote(musicQualityRef.current === 'auto-max'
                  ? `Auto: YouTube tự chọn luồng thích ứng; mức cao nhất đang công bố là ${qualityLabel(best)}. Bitrate âm thanh do YouTube tự quyết định.`
                  : `Đã lưu ưu tiên ${AUDIO_QUALITY_OPTIONS.find((x) => x.value === musicQualityRef.current)?.label || 'chất lượng cao'}. YouTube không cho khóa bitrate âm thanh; đang tự chọn luồng phù hợp.`);
              } else {
                setMusicQualityNote('YouTube chưa công bố mức chất lượng; đang dùng Auto.');
              }
              const eff = audioTaskManager.getEffectiveMediaVolume();
              try {
                e.target.setVolume(eff);
                const realDur = e.target.getDuration();
                if (Number.isFinite(realDur) && realDur > 0) {
                  _updateChannelTelemetry('music', { durationSec: realDur });
                }
                e.target.playVideo();
              } catch {
                // Ignore
              }
            },
            onStateChange: (e) => {
              if (cancelled) return;
              if (e.data === 1) {
                startedPlayback = true;
                if (ytStartupTimer !== null) {
                  window.clearTimeout(ytStartupTimer);
                  ytStartupTimer = null;
                }
                const realDur = e.target.getDuration();
                _updateChannelTelemetry('music', {
                  isPlaying: true,
                  isLoading: false,
                  errorMessage: null,
                  durationSec: Number.isFinite(realDur) && realDur > 0 ? realDur : null,
                });
                audioTaskManager.notifyMediaPlaybackState(true, false);
              } else if (e.data === 2) {
                _updateChannelTelemetry('music', { isPlaying: false, isLoading: false });
                audioTaskManager.notifyMediaPlaybackState(false, false);
              } else if (e.data === 3) {
                _updateChannelTelemetry('music', { isLoading: true });
              } else if (e.data === 0) {
                audioTaskManager.notifyMediaPlaybackState(false, false);
                const curM = getMediaPlayerState().music;
                if (curM.queue.length > 1 && curM.currentIndex < curM.queue.length - 1) {
                  nextMusicTrack();
                } else {
                  markChannelPlaybackEnded('music');
                }
              }
            },
            onError: (e) => {
              if (cancelled) return;
              if (ytStartupTimer !== null) {
                window.clearTimeout(ytStartupTimer);
                ytStartupTimer = null;
              }
              const code = e.data;
              const reason =
                code === 101 || code === 150 || code === 152
                  ? 'Chủ sở hữu video không cho phát nhúng trong app. Vui lòng mở trực tiếp trên YouTube.'
                  : `YouTube không phát được bài này (mã ${code}). Hãy mở bằng YouTube.`;
              _updateChannelTelemetry('music', {
                isPlaying: false,
                isLoading: false,
                errorMessage: reason,
              });
              audioTaskManager.notifyMediaPlaybackState(false, false);
            },
          },
        });
      });
    }

    return () => {
      cancelled = true;
      if (ytStartupTimer !== null) {
        window.clearTimeout(ytStartupTimer);
      }
    };
  }, [playerState.music.currentTrack?.id]);

  // Poll real currentTime & duration for Music YT engine
  useEffect(() => {
    const track = playerState.music.currentTrack;
    if (!track?.youtubeVideoId || !playerState.music.isPlaying) return;
    const timer = window.setInterval(() => {
      const yt = ytPlayerRef.current;
      if (!yt || !ytReadyRef.current) return;
      try {
        if (yt.getPlayerState() !== 1) return;
        const t = yt.getCurrentTime();
        const d = yt.getDuration();
        _updateChannelTelemetry('music', {
          currentTimeSec: Number.isFinite(t) && t >= 0 ? t : 0,
          durationSec: Number.isFinite(d) && d > 0 ? d : null,
        });
      } catch {
        // Ignore polling errors
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [playerState.music.currentTrack?.id, playerState.music.currentTrack?.youtubeVideoId, playerState.music.isPlaying]);

  // Handle imperative Music commands from store/TabWeb/voice controls
  useEffect(() => {
    return subscribeMediaPlayerCommands((cmd) => {
      if (cmd.target !== 'music') return;
      const track = activeMusicTrackRef.current;
      if (cmd.type === 'stop') {
        stopMusicEngines();
        return;
      }
      if (!track) return;
      if (nativeMusicTrackIdRef.current === track.id && track.audioPreviewUrl) {
        if (cmd.type === 'play' || cmd.type === 'pause') {
          audioTaskManager.notifyMediaPlaybackState(cmd.type === 'play', cmd.byUser);
          void nativeControlMusicPlayback(cmd.type, { byUser: cmd.byUser });
        } else if (cmd.type === 'seek') {
          void nativeControlMusicPlayback('seek', { positionMs: Math.max(0, Math.round(cmd.seconds * 1000)), byUser: false });
        }
        return;
      }
      if (cmd.type === 'play') {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.volume = audioTaskManager.getEffectiveMediaVolume() / 100;
          audioTaskManager.notifyMediaPlaybackState(true, cmd.byUser);
          void audioRef.current.play().catch(() => {
            _updateChannelTelemetry('music', {
              isPlaying: false,
              errorMessage: 'Không thể tự phát. Vui lòng chạm nút Phát.',
            });
          });
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          audioTaskManager.notifyMediaPlaybackState(true, cmd.byUser);
          try {
            ytPlayerRef.current.setVolume(audioTaskManager.getEffectiveMediaVolume());
            ytPlayerRef.current.playVideo();
          } catch {
            // Ignore
          }
        }
      } else if (cmd.type === 'pause') {
        audioTaskManager.notifyMediaPlaybackState(false, cmd.byUser);
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.pause();
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch {
            // Ignore
          }
        }
      } else if (cmd.type === 'seek') {
        if (track.audioPreviewUrl && audioRef.current) {
          audioRef.current.currentTime = cmd.seconds;
          _updateChannelTelemetry('music', { currentTimeSec: cmd.seconds });
        } else if (ytPlayerRef.current && ytReadyRef.current) {
          try {
            ytPlayerRef.current.seekTo(cmd.seconds, true);
            _updateChannelTelemetry('music', { currentTimeSec: cmd.seconds });
          } catch {
            // Ignore
          }
        }
      }
    });
  }, []);

  const handleMusicQualityChange = (mode: MediaQualityMode) => {
    setMusicQuality(mode);
    saveMediaQualityPreference('music', mode);
    if (audioRef.current?.src) {
      setMusicQualityNote('Nguồn AAC preview chỉ có một luồng cố định; đã lưu lựa chọn cho nguồn hỗ trợ chất lượng thay đổi.');
      return;
    }
    const player = ytPlayerRef.current;
    if (!player || !ytReadyRef.current) {
      setMusicQualityNote('Đã lưu lựa chọn; sẽ áp dụng khi nguồn hỗ trợ.');
      return;
    }
    try {
      const levels = player.getAvailableQualityLevels?.() || musicAvailableQualities;
      const best = bestAvailableYouTubeQuality(levels);
      if (best) {
        setMusicQualityNote(mode === 'auto-max'
          ? `Auto: YouTube tự chọn luồng thích ứng; mức cao nhất đang công bố là ${qualityLabel(best)}.`
          : `YouTube không cung cấp khóa bitrate âm thanh; hiện luồng tối đa là ${qualityLabel(best)}. Không thể bảo đảm mức kbps đã chọn.`);
      } else {
        setMusicQualityNote('Player không cung cấp danh sách chất lượng; không thể ép bitrate thủ công.');
      }
    } catch {
      setMusicQualityNote('Nguồn hiện tại không cho phép thay đổi chất lượng thủ công.');
    }
  };

  const music = playerState.music;
  const video = playerState.video;
  const musicTrack = music.currentTrack;
  const hasMultipleMusic = music.queue.length > 1;
  const hideFloatingInWebTab = activeTab === 'web';

  return (
    <>
      {/* Headless real <audio> element for Music AAC previews */}
      <audio
        ref={audioRef}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          _updateChannelTelemetry('music', {
            durationSec: Number.isFinite(d) && d > 0 ? d : null,
          });
        }}
        onTimeUpdate={(e) => {
          _updateChannelTelemetry('music', { currentTimeSec: e.currentTarget.currentTime || 0 });
        }}
        onPlay={() => {
          pauseVideo(false);
          _updateChannelTelemetry('music', { isPlaying: true, isLoading: false, errorMessage: null });
          audioTaskManager.notifyMediaPlaybackState(true, false);
        }}
        onPause={() => {
          _updateChannelTelemetry('music', { isPlaying: false, isLoading: false });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
        onWaiting={() => _updateChannelTelemetry('music', { isLoading: true })}
        onEnded={() => {
          audioTaskManager.notifyMediaPlaybackState(false, false);
          const curM = getMediaPlayerState().music;
          if (curM.queue.length > 1 && curM.currentIndex < curM.queue.length - 1) {
            nextMusicTrack();
          } else {
            markChannelPlaybackEnded('music');
          }
        }}
        onError={() => {
          _updateChannelTelemetry('music', {
            isPlaying: false,
            isLoading: false,
            errorMessage: 'Không thể tải luồng âm thanh. Vui lòng thử mở trên YouTube.',
          });
          audioTaskManager.notifyMediaPlaybackState(false, false);
        }}
      />

      {/* Off-screen Music YouTube engine host so music continues across all 9 tabs */}
      <div className="pointer-events-none fixed -left-[9999px] -top-[9999px] h-[2px] w-[2px] overflow-hidden opacity-0">
        <div ref={ytHostRef} className="h-full w-full" />
      </div>

      {/* Top Media Capsule: replaces the old bottom overlays so the command box and tab bar stay clear. */}
      {(() => {
        const capsuleIsVideo = playerState.activeChannel === 'video' && !!video.currentTrack;
        const capsuleTrack = capsuleIsVideo ? video.currentTrack : music.currentTrack;
        const capsuleChannel = capsuleIsVideo ? video : music;
        const shouldShowCapsule = !hideFloatingInWebTab && !!capsuleTrack && (
          capsuleIsVideo
            ? (video.isPlaying || !music.isPlaying)
            : playerState.musicViewMode !== 'full'
        );
        if (!shouldShowCapsule || !capsuleTrack) return null;
        const openActivePlayer = () => {
          if (capsuleIsVideo) {
            onNavigateToTab?.('web');
          } else {
            setMediaViewMode('full');
          }
        };
        return (
          <div
            data-no-tab-swipe="true"
            className="fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+8px)] z-[115] -translate-x-1/2 pointer-events-auto"
            style={{ width: capsuleCollapsed ? 'auto' : 'min(94vw, 390px)' }}
          >
            {capsuleCollapsed ? (
              <button
                type="button"
                onClick={() => setCapsuleCollapsed(false)}
                aria-label="Mở viên nang media"
                title="Mở điều khiển media"
                className="flex h-9 items-center gap-2 rounded-full border border-white/35 bg-slate-950/95 px-3 text-white shadow-xl backdrop-blur-2xl"
              >
                <span className={`h-2.5 w-2.5 rounded-full ${capsuleChannel.isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'}`} />
                {capsuleIsVideo ? <Film className="h-4 w-4" /> : <Music2 className="h-4 w-4" />}
              </button>
            ) : (
              <div className="flex min-h-[48px] items-center gap-2 rounded-full border border-white/30 bg-slate-950/95 px-2.5 py-1.5 text-white shadow-2xl shadow-black/30 backdrop-blur-2xl ring-1 ring-black/10">
                <button
                  type="button"
                  onClick={openActivePlayer}
                  aria-label={capsuleIsVideo ? 'Mở lại trình xem video' : 'Mở lại trình phát nhạc'}
                  className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${capsuleIsVideo ? 'bg-gradient-to-br from-fuchsia-500 to-violet-700' : 'bg-gradient-to-br from-sky-400 to-indigo-700'}`}
                >
                  {capsuleIsVideo ? <Film className="h-4 w-4" /> : <Music2 className="h-4 w-4" />}
                  {capsuleChannel.isPlaying && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border border-slate-950 bg-emerald-400" />}
                </button>
                <button
                  type="button"
                  onClick={openActivePlayer}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-[11px] font-bold leading-4">{capsuleTrack.title}</p>
                  <p className="flex items-center gap-1 truncate text-[9px] leading-3 text-slate-300">
                    <span className={capsuleChannel.isPlaying ? 'text-emerald-300' : 'text-slate-400'}>{capsuleChannel.isPlaying ? '♫ Đang phát' : 'Đang tạm dừng'}</span>
                    <span>·</span>
                    <span>{capsuleIsVideo ? 'Video' : 'Nhạc'}</span>
                    <span>·</span>
                    <span className="tabular-nums">{formatMediaClock(capsuleChannel.currentTimeSec)}</span>
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => capsuleIsVideo ? toggleVideoPlayPause(true) : toggleMusicPlayPause(true)}
                  aria-label={capsuleChannel.isPlaying ? 'Tạm dừng media' : 'Phát media'}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${capsuleIsVideo ? 'bg-fuchsia-600' : 'bg-sky-600'} text-white shadow`}
                >
                  {capsuleChannel.isPlaying ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => setCapsuleCollapsed(true)}
                  aria-label="Thu gọn viên nang media"
                  title="Thu gọn"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-white/15"
                >
                  <EyeOff className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => capsuleIsVideo ? stopVideo(true) : stopMusic(true)}
                  aria-label="Đóng media"
                  title="Dừng và đóng"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-rose-500/30 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Optional Full Music Modal if triggered when navigating isn't wired */}
      {musicTrack && playerState.musicViewMode === 'full' && (
        <div
          data-no-tab-swipe="true"
          className="fixed inset-0 z-[80] flex flex-col justify-end bg-slate-950/75 p-3 backdrop-blur-xl sm:items-center sm:justify-center"
          onClick={() => setMediaViewMode('mini')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-y-auto rounded-3xl border border-white/25 bg-gradient-to-b from-slate-900/95 via-slate-900/92 to-slate-950/98 p-4 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 pb-3">
              <button
                type="button"
                onClick={() => setMediaViewMode('mini')}
                className="rounded-xl bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/20"
              >
                Thu nhỏ
              </button>
              <span className="truncate text-[11px] font-bold uppercase tracking-wider text-sky-300">
                Trình phát Nhạc · {musicTrack.sourceLabel}
              </span>
              <button
                type="button"
                onClick={() => stopMusic()}
                aria-label="Dừng nhạc"
                className="rounded-xl bg-white/10 p-1.5 text-slate-200 hover:bg-rose-500/35"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mx-auto my-2 aspect-square w-44 overflow-hidden rounded-3xl border border-white/25 bg-gradient-to-br from-sky-500/35 to-indigo-700/45 shadow-2xl">
              {musicTrack.thumbnailUrl ? (
                <img src={musicTrack.thumbnailUrl} alt={musicTrack.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Music2 className="h-14 w-14 text-sky-200/80" />
                </div>
              )}
            </div>

            <div className="mt-3 text-center">
              <h3 className="line-clamp-2 text-base font-bold text-white">{musicTrack.title}</h3>
              <p className="mt-0.5 truncate text-xs text-slate-300">{musicTrack.artist}</p>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <label htmlFor="vl-music-quality" className="text-xs font-bold text-slate-300">Chất lượng</label>
              <select id="vl-music-quality" value={musicQuality} onChange={(e) => handleMusicQualityChange(e.target.value as MediaQualityMode)} className="min-h-[36px] rounded-xl border border-white/20 bg-slate-800 px-3 text-xs font-bold text-white">
                {AUDIO_QUALITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
            {musicQualityNote && <p className="mt-1 text-center text-[10px] text-slate-400">{musicQualityNote}</p>}

            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={music.durationSec ?? 0}
                step={0.5}
                value={music.durationSec ? Math.min(music.currentTimeSec, music.durationSec) : 0}
                disabled={!music.durationSec}
                onChange={(e) => seekMusicTo(Number(e.target.value))}
                aria-label="Tiến độ nhạc"
                className="h-1.5 w-full cursor-pointer accent-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
              />
              <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
                <span>{formatMediaClock(music.currentTimeSec)}</span>
                <span>{formatMediaClock(music.durationSec)}</span>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-center gap-5">
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => prevMusicTrack()}
                aria-label="Lùi bài"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-40"
              >
                <SkipBack className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => toggleMusicPlayPause(true)}
                aria-label={music.isPlaying ? 'Tạm dừng' : 'Phát'}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-xl"
              >
                {music.isLoading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : music.isPlaying ? (
                  <Pause className="h-6 w-6" />
                ) : (
                  <Play className="h-6 w-6 ml-0.5" />
                )}
              </button>
              <button
                type="button"
                disabled={!hasMultipleMusic}
                onClick={() => nextMusicTrack()}
                aria-label="Qua bài"
                className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-40"
              >
                <SkipForward className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-3 py-2">
              <button
                type="button"
                onClick={() => audioTaskManager.setUserMediaVolume(savedVolume > 0 ? 0 : 75)}
                aria-label="Bật hoặc tắt tiếng nhạc"
                className="text-sky-300 hover:text-white"
              >
                {savedVolume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={savedVolume}
                onChange={(e) => audioTaskManager.setUserMediaVolume(Number(e.target.value))}
                aria-label="Âm lượng nhạc"
                className="h-1.5 flex-1 cursor-pointer accent-sky-400"
              />
              <span className="w-10 text-right text-xs font-bold tabular-nums text-white">
                {savedVolume}%
              </span>
            </div>

            {musicTrack.externalOptions.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {musicTrack.externalOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      audioTaskManager.markExternalAppOpened();
                      void openMediaExternalOption(opt);
                    }}
                    className="flex items-center gap-1 rounded-xl border border-white/15 bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white"
                  >
                    <ExternalLink className="h-3 w-3 text-sky-300" />
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
