import React, { useEffect, useRef, useState } from 'react';
import './FloatingAssistantBubble.css';
import { App as CapacitorApp } from '@capacitor/app';
import { ChevronDown, ChevronUp, Trash2, X } from 'lucide-react';
import { TabId } from '../types/app';
import {
  attachDoubleShakeListener,
  createAmbientNoiseMonitor,
  extractAfterWakeWord,
  getGlobalSelfAudioState,
  isEndConversationCommand,
  isExactWakeWord,
  isSelfAudio,
  isStopMusicCommand,
  playTingSound,
  requestAecMicrophone,
  stripAccentsLower,
} from '../utils/assistantEngine';
import {
  createUnifiedSpeechRecCtor,
  getBrowserSpeechRecCtor,
  getBridge,
  isNativeAndroid,
  nativeStopAssistantSpeechOnly,
} from '../utils/capacitorBridge';
import { audioTaskManager } from '../services/audioTaskManager';

const BUBBLE_POS_STORAGE_KEY = 'vl_assistant_bubble_pos_v1';

interface FloatingAssistantBubbleProps {
  appReady?: boolean;
  microphoneGranted?: boolean;
  assistantEnabled: boolean;
  backgroundEnabled: boolean;
  micPaused?: boolean;
  pocketPaused?: boolean;
  lockScreenEnabled: boolean;
  isScreenLocked: boolean;
  micSensitivityBoostPercent: number;
  noiseFilterMinDb: number;
  shakeAndPowerFallbackEnabled: boolean;
  tingSoundEnabled: boolean;
  antiSelfAudioEnabled: boolean;
  assistantVolume: number;
  activeTab: TabId;
  rainAlertMessage: string | null;
  onDismissRainAlert: () => void;
  onCommandDetected: (commandText: string) => void;
  onOpenAssistantTab: () => void;
  onRequestUnlockFromLockScreen: () => Promise<boolean> | boolean;
  onDismissLockScreen?: () => void;
  onSensitivityChanged?: (nextPercent: number, reason: 'false_trigger' | 'miss_boost') => void;
  onSpeakLockMessage?: (text: string) => void;
  onMicDenied?: () => void;
  triggerWakeTestSignal?: number;
  triggerWakeRemainder?: string;
  hideBubbleVisual?: boolean;
}

interface BrowserSpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: {
    resultIndex: number;
    results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

export function isSensitiveBusinessQuery(text: string): boolean {
  const n = stripAccentsLower(text);
  return (
    n.includes('don hang') ||
    n.includes('len don') ||
    n.includes('tao don') ||
    n.includes('xem don') ||
    n.includes('doanh thu') ||
    n.includes('loi nhuan') ||
    n.includes('so quy') ||
    n.includes('tien') ||
    n.includes('cong no') ||
    n.includes('con no') ||
    n.includes('khach hang') ||
    n.includes('khach ') ||
    n.includes('bao nhieu') ||
    n.includes('ban duoc') ||
    n.includes('ton kho') ||
    n.includes('kho may') ||
    n.includes('bao cao') ||
    n.includes('hoa don') ||
    n.includes('phieu ban') ||
    n.includes('xuat pdf') ||
    n.includes('in phieu') ||
    n.includes('thong bao') ||
    n.includes('tin nhan') ||
    n.includes('zalo') ||
    n.includes('messenger') ||
    n.includes('ngan hang') ||
    n.includes('chuyen khoan') ||
    n.includes('giao dich') ||
    n.includes('so dien thoai') ||
    n.includes('goi cho') ||
    n.includes('goi dien') ||
    n.includes('nhan tin') ||
    n.includes('cai dat') ||
    n.includes('sao luu') ||
    n.includes('api') ||
    n.includes('xoa ')
  );
}

export function getSafeLockScreenAnswer(text: string): string | null {
  const n = stripAccentsLower(text);
  if (n.includes('may gio') || n.includes('gio roi') || n.includes('bao nhieu gio')) {
    const nowStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    return `Bây giờ là ${nowStr} anh Lương nhé.`;
  }
  if (n.includes('ngay may') || n.includes('thu may') || n.includes('hom nay ngay')) {
    const dateStr = new Date().toLocaleDateString('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    return `Hôm nay là ${dateStr}.`;
  }
  return null;
}

type CrystalAssistantOrbProps = {
  size?: 'compact' | 'large';
  listening?: boolean;
  paused?: boolean;
  flashing?: boolean;
  showLabel?: boolean;
};

const CrystalAssistantOrb: React.FC<CrystalAssistantOrbProps> = ({
  size = 'compact', listening = false, paused = false, flashing = false, showLabel = false,
}) => (
  <span
    className={`vl-crystal-orb ${size === 'large' ? 'is-large' : ''} ${listening ? 'is-listening' : 'is-idle'} ${paused ? 'is-paused' : ''} ${flashing ? 'is-flashing' : ''}`}
    aria-hidden="true"
  >
    <span className="vl-crystal-orb__base" />
    <span className="vl-crystal-orb__sphere">
      <img className="vl-crystal-orb__logo" src="/viluong_assistant_mark.png" alt="" draggable={false} />
    </span>
    <span className="vl-crystal-orb__orbit" />
    <span className="vl-crystal-orb__bars">
      {Array.from({ length: 24 }, (_, i) => (
        <i
          key={i}
          className="vl-crystal-orb__bar"
          style={{ '--i': i, '--angle': `${i * 15}deg`, '--hue': `${(i * 360) / 24}` } as React.CSSProperties & { '--i': number; '--angle': string; '--hue': string }}
        />
      ))}
    </span>
    <span className="vl-crystal-orb__note n1">♪</span>
    <span className="vl-crystal-orb__note n2">♫</span>
    <span className="vl-crystal-orb__note n3">♬</span>
    <span className="vl-crystal-orb__note n4">♪</span>
    <span className="vl-crystal-orb__note n5">♫</span>
    <svg className="vl-crystal-orb__lightning" viewBox="0 0 120 110" focusable="false">
      <path d="M17 26 L27 18 L23 32 L35 25 L29 43 L39 39 M100 20 L91 29 L98 33 L84 48 L91 51 L79 64" />
      <path d="M6 62 L18 55 L14 70 L25 65 M110 57 L99 65 L105 72 L93 83" />
    </svg>
    {showLabel && <span className="vl-crystal-orb__mic-label">{listening ? 'ĐANG NGHE' : 'CHỜ LỆNH'}</span>}
  </span>
);

const clampBubblePos = (x: number, y: number) => {
  if (typeof window === 'undefined') return { x, y };
  const maxX = Math.max(12, window.innerWidth - 78);
  const maxY = Math.max(12, window.innerHeight - 78);
  return {
    x: Math.min(Math.max(10, x), maxX),
    y: Math.min(Math.max(12, y), maxY),
  };
};

export const FloatingAssistantBubble: React.FC<FloatingAssistantBubbleProps> = ({
  appReady = true,
  microphoneGranted = false,
  assistantEnabled,
  backgroundEnabled,
  micPaused = false,
  pocketPaused = false,
  lockScreenEnabled,
  isScreenLocked,
  micSensitivityBoostPercent,
  noiseFilterMinDb,
  shakeAndPowerFallbackEnabled,
  tingSoundEnabled,
  antiSelfAudioEnabled,
  assistantVolume,
  activeTab,
  rainAlertMessage,
  onDismissRainAlert,
  onCommandDetected,
  onOpenAssistantTab,
  onRequestUnlockFromLockScreen,
  onDismissLockScreen,
  onSensitivityChanged,
  onSpeakLockMessage,
  onMicDenied,
  triggerWakeTestSignal,
  triggerWakeRemainder,
  hideBubbleVisual = false,
}) => {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 390;
    const h = typeof window !== 'undefined' ? window.innerHeight : 844;
    const fallback = {
      x: Math.max(12, w - 76),
      y: Math.max(84, h - (w >= 1024 ? 92 : 164)),
    };
    if (typeof window === 'undefined') return fallback;
    try {
      const raw = window.localStorage.getItem(BUBBLE_POS_STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as { x?: number; y?: number };
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampBubblePos(parsed.x, parsed.y);
      }
    } catch {
      // Ignore storage read error
    }
    return fallback;
  });

  const [dragging, setDragging] = useState(false);
  const [trashTargetVisible, setTrashTargetVisible] = useState(false);
  const [sessionActive, setSessionActive] = useState(false);
  const [bubbleHiddenByUser, setBubbleHiddenByUser] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickPanelCollapsed, setQuickPanelCollapsed] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [manualText, setManualText] = useState('');
  const [speechUnavailable, setSpeechUnavailable] = useState(false);
  const [lockPrivacyNote, setLockPrivacyNote] = useState<string | null>(null);
  const [backupHint, setBackupHint] = useState<string | null>(null);
  const [holdProgress, setHoldProgress] = useState(false);
  const hideBubbleVisualRef = useRef(hideBubbleVisual);
  hideBubbleVisualRef.current = hideBubbleVisual;

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false });

  const wakeRecRef = useRef<BrowserSpeechRec | null>(null);
  const cmdRecRef = useRef<BrowserSpeechRec | null>(null);
  const wakeRestartTimerRef = useRef<number | null>(null);
  const cmdRestartTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);

  const sessionActiveRef = useRef(false);
  const hasPlayedStartTingRef = useRef(false);
  const isActivelyListeningRef = useRef(false);
  const receivedSpeechRef = useRef(false);
  const ambientDbRef = useRef(45);
  const falseTriggerCountRef = useRef(0);
  const missCountRef = useRef(0);
  const twoStepRef = useRef<{ active: boolean; timer: number | null }>({
    active: false,
    timer: null,
  });
  const prevScreenLockedRef = useRef(isScreenLocked);

  const isForegroundRef = useRef(
    typeof document === 'undefined' ? true : !document.hidden
  );
  const [appIsForeground, setAppIsForeground] = useState(
    typeof document === 'undefined' ? true : !document.hidden
  );

  const persistBubblePos = (next: { x: number; y: number }) => {
    const clamped = clampBubblePos(next.x, next.y);
    setPos(clamped);
    try {
      window.localStorage.setItem(BUBBLE_POS_STORAGE_KEY, JSON.stringify(clamped));
    } catch {
      // Ignore storage write error
    }
  };

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => clampBubblePos(prev.x, prev.y));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const forceStopAllAudioAndTimers = () => {
    if (wakeRestartTimerRef.current) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
    if (cmdRestartTimerRef.current) {
      window.clearTimeout(cmdRestartTimerRef.current);
      cmdRestartTimerRef.current = null;
    }
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (twoStepRef.current.timer) {
      window.clearTimeout(twoStepRef.current.timer);
      twoStepRef.current = { active: false, timer: null };
    }
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    isActivelyListeningRef.current = false;
    hasPlayedStartTingRef.current = false;
    setListening(false);
    try {
      wakeRecRef.current?.stop();
    } catch {
      // Ignore
    }
    wakeRecRef.current = null;
    try {
      cmdRecRef.current?.stop();
    } catch {
      // Ignore
    }
    cmdRecRef.current = null;
    // The native overlay owns AudioCoordinator while it is visible. A WebView
    // page-hide cleanup must not stop the native command recognizer underneath it.
    if (!isNativeAndroid() || !hideBubbleVisualRef.current) {
      getBridge()?.stopNativeSpeechRecognition?.().catch(() => {});
    }
  };

  useEffect(() => {
    const handleVisibility = () => {
      const fg = !document.hidden;
      isForegroundRef.current = fg;
      setAppIsForeground(fg);
      if (!fg) {
        forceStopAllAudioAndTimers();
      }
    };
    const handlePageHide = () => {
      isForegroundRef.current = false;
      setAppIsForeground(false);
      forceStopAllAudioAndTimers();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      isForegroundRef.current = isActive;
      setAppIsForeground(isActive);
      if (!isActive) {
        forceStopAllAudioAndTimers();
      }
    })
      .then((h) => {
        appStateHandle = h;
      })
      .catch(() => {});

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      if (appStateHandle) {
        void appStateHandle.remove().catch(() => {});
      }
      forceStopAllAudioAndTimers();
    };
  }, []);

  // Reset manual hide if user explicitly turns assistant back on
  useEffect(() => {
    if (assistantEnabled) {
      setBubbleHiddenByUser(false);
    }
  }, [assistantEnabled]);

  // Native TYPE_APPLICATION_OVERLAY owns the single assistant bubble while it is active.
  // Hide and clear the WebView panel so it cannot stack on top of the native orb.
  useEffect(() => {
    if (!hideBubbleVisual) return;
    setQuickOpen(false);
    setQuickPanelCollapsed(false);
    setSessionActive(false);
    sessionActiveRef.current = false;
    isActivelyListeningRef.current = false;
    setListening(false);
    if (wakeRestartTimerRef.current) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
  }, [hideBubbleVisual]);

  // Double-shake hardware backup wake
  useEffect(() => {
    if (!assistantEnabled || !shakeAndPowerFallbackEnabled || micPaused || pocketPaused) return;
    return attachDoubleShakeListener(() => {
      if (!isActivelyListeningRef.current && !micPaused && !pocketPaused) {
        setBubbleHiddenByUser(false);
        startQuickListen({ wakeWordDetected: true });
      }
    });
  }, [assistantEnabled, shakeAndPowerFallbackEnabled, isScreenLocked, micPaused, pocketPaused]);

  // External "Thử OK Trợ lý" or native lock-screen "ok trợ lý" wake signal
  useEffect(() => {
    if (!triggerWakeTestSignal || triggerWakeTestSignal <= 0) return;
    if (micPaused || pocketPaused) return;
    setBubbleHiddenByUser(false);
    if (triggerWakeRemainder && triggerWakeRemainder.trim().length > 2) {
      startQuickListen({ prefilled: triggerWakeRemainder.trim(), wakeWordDetected: true });
    } else {
      startQuickListen({ wakeWordDetected: true });
    }
  }, [triggerWakeTestSignal, triggerWakeRemainder, micPaused, pocketPaused]);

  const getSpeechRecCtor = () => createUnifiedSpeechRecCtor();

  const stopListening = (preserveInactivityTimer = false) => {
    void nativeStopAssistantSpeechOnly();
    if (!preserveInactivityTimer && silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (cmdRestartTimerRef.current) {
      window.clearTimeout(cmdRestartTimerRef.current);
      cmdRestartTimerRef.current = null;
    }
    isActivelyListeningRef.current = false;
    hasPlayedStartTingRef.current = false;
    try {
      cmdRecRef.current?.stop();
    } catch {
      // Ignore
    }
    cmdRecRef.current = null;
    setListening(false);
    audioTaskManager.endListening();
  };

  const hideBubbleOnly = () => {
    stopListening(false);
    sessionActiveRef.current = false;
    setSessionActive(false);
    setQuickOpen(false);
    setQuickPanelCollapsed(false);
    setBubbleHiddenByUser(true);
    setTranscript('');
    setManualText('');
    setLockPrivacyNote(null);
    setBackupHint(null);
    setSpeechUnavailable(false);
    getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
  };

  const endAssistantSession = (options?: { dismissLock?: boolean; hideBubble?: boolean }) => {
    stopListening(false);
    sessionActiveRef.current = false;
    setSessionActive(false);
    setQuickOpen(false);
    setQuickPanelCollapsed(false);
    if (options?.hideBubble) {
      setBubbleHiddenByUser(true);
    }
    setTranscript('');
    setManualText('');
    setLockPrivacyNote(null);
    setBackupHint(null);
    setSpeechUnavailable(false);

    if (options?.dismissLock ?? isScreenLocked) {
      getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
      onDismissLockScreen?.();
    }
  };

  useEffect(() => {
    if (!assistantEnabled && sessionActiveRef.current) {
      endAssistantSession({ dismissLock: isScreenLocked });
    }
  }, [assistantEnabled]);

  useEffect(() => {
    if (prevScreenLockedRef.current && !isScreenLocked) {
      if (sessionActiveRef.current && !quickOpen) {
        endAssistantSession({ dismissLock: false });
      }
      getBridge()?.showLockScreenOverlay?.({ visible: false }).catch(() => {});
    }
    prevScreenLockedRef.current = isScreenLocked;
  }, [isScreenLocked, quickOpen]);

  const resetSilenceTimer = () => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
    }
    silenceTimerRef.current = window.setTimeout(() => {
      const missed = !receivedSpeechRef.current;
      endAssistantSession({ dismissLock: isScreenLocked });
      if (missed) {
        const nextMiss = missCountRef.current + 1;
        missCountRef.current = nextMiss;
        if (nextMiss >= 3) {
          missCountRef.current = 0;
          const nextBoost = Math.min(60, micSensitivityBoostPercent + 20);
          onSensitivityChanged?.(nextBoost, 'miss_boost');
          const msg = 'Anh bấm giữ nút nguồn 2 giây để gọi em nhé';
          onSpeakLockMessage?.(msg);
        }
      }
    }, 7500);
  };

  const routeCommandWithLockPrivacy = async (cmd: string) => {
    if (isEndConversationCommand(cmd)) {
      endAssistantSession({ dismissLock: isScreenLocked });
      return;
    }

    if (isScreenLocked) {
      if (!isSensitiveBusinessQuery(cmd)) {
        const safeReply = getSafeLockScreenAnswer(cmd);
        if (safeReply) {
          setLockPrivacyNote(safeReply);
          onSpeakLockMessage?.(safeReply);
          resetSilenceTimer();
          return;
        }
      }

      const warn = isSensitiveBusinessQuery(cmd)
        ? 'Để xem đơn hàng, tin nhắn hoặc tiền bạc, anh mở khóa vân tay / khuôn mặt / mật khẩu trước giúp em nhé.'
        : 'Để mở ứng dụng và thực hiện lệnh này, anh mở khóa màn hình trước giúp em nhé.';
      setLockPrivacyNote(warn);
      onSpeakLockMessage?.(warn);
      const unlocked = await onRequestUnlockFromLockScreen();
      if (unlocked) {
        endAssistantSession({ dismissLock: false });
        onCommandDetected(cmd);
      } else {
        resetSilenceTimer();
      }
      return;
    }

    endAssistantSession({ dismissLock: false });
    onCommandDetected(cmd);
  };

  const startQuickListen = async (opts?: { prefilled?: string; wakeWordDetected?: boolean }) => {
    if (!assistantEnabled || micPaused || pocketPaused || hideBubbleVisual) return;
    if (!isForegroundRef.current || document.hidden) return;
    if (isActivelyListeningRef.current) return;

    setBubbleHiddenByUser(false);
    sessionActiveRef.current = true;
    setSessionActive(true);
    if (!(isScreenLocked && lockScreenEnabled)) {
      setQuickPanelCollapsed(false);
      setQuickOpen(true);
    } else {
      getBridge()?.showLockScreenOverlay?.({ visible: true }).catch(() => {});
    }
    setSpeechUnavailable(false);
    setLockPrivacyNote(null);

    if (opts?.prefilled && isEndConversationCommand(opts.prefilled)) {
      endAssistantSession({ dismissLock: isScreenLocked });
      return;
    }

    const canPlayStartTing = isForegroundRef.current && !document.hidden;
    if (
      !hasPlayedStartTingRef.current &&
      canPlayStartTing &&
      audioTaskManager.canPlayListeningTing('bubble_mic')
    ) {
      hasPlayedStartTingRef.current = true;
      navigator.vibrate?.(30);
      playTingSound(tingSoundEnabled, assistantVolume, 'bắt đầu nghe');
    }

    if (opts?.prefilled && opts.prefilled.trim().length > 2) {
      const cmd = opts.prefilled.trim();
      setTranscript(cmd);
      window.setTimeout(() => {
        stopListening();
        routeCommandWithLockPrivacy(cmd);
      }, 380);
      return;
    }

    const SpeechRec = getSpeechRecCtor();
    if (!SpeechRec) {
      setSpeechUnavailable(true);
      stopListening(true);
      resetSilenceTimer();
      return;
    }

    try {
      wakeRecRef.current?.stop();
    } catch {
      // Ignore
    }

    if (!isNativeAndroid()) {
      await requestAecMicrophone();
    }
    if (!isForegroundRef.current || document.hidden) return;
    audioTaskManager.beginListening(true);

    isActivelyListeningRef.current = true;
    receivedSpeechRef.current = false;
    setListening(true);
    setTranscript(isScreenLocked ? 'Nghe đây anh Lương' : 'Đang lắng nghe lệnh tiếng Việt...');
    resetSilenceTimer();

    const launchQuickRecognizer = () => {
      if (!isActivelyListeningRef.current || !isForegroundRef.current || document.hidden) {
        return;
      }
      try {
        const rec = new SpeechRec();
        rec.lang = 'vi-VN';
        rec.continuous = false;
        rec.interimResults = true;
        cmdRecRef.current = rec;

        let finalCaptured = '';
        rec.onresult = (event) => {
          const selfState = getGlobalSelfAudioState();
          let interim = '';
          let validSpeech = false;

          for (let i = event.resultIndex; i < event.results.length; i++) {
            const piece = event.results[i][0]?.transcript || '';

            if (
              antiSelfAudioEnabled &&
              (selfState.isMusicPlaying || selfState.isSpeakingOutput) &&
              isSelfAudio(piece, { title: selfState.songTitle, artist: selfState.songArtist })
            ) {
              continue;
            }

            validSpeech = true;
            if (event.results[i].isFinal) {
              finalCaptured += ` ${piece}`;
            } else {
              interim += piece;
            }
          }

          if (validSpeech) {
            receivedSpeechRef.current = true;
            missCountRef.current = 0;
            setBackupHint(null);
            resetSilenceTimer();
          }

          const live = (finalCaptured || interim).trim();
          if (live && !isScreenLocked) {
            setTranscript(live);
          }

          if (finalCaptured.trim()) {
            const rawFinal = finalCaptured.trim();
            const cmd = extractAfterWakeWord(rawFinal) || rawFinal;
            if (isEndConversationCommand(rawFinal) || isEndConversationCommand(cmd)) {
              endAssistantSession({ dismissLock: isScreenLocked });
              return;
            }
            stopListening();
            routeCommandWithLockPrivacy(cmd);
          }
        };

        rec.onerror = (ev?: { error?: string; message?: string }) => {
          stopListening(true);
          if (ev?.error === 'unavailable') {
            setSpeechUnavailable(true);
            setTranscript(ev.message || 'Thiết bị chưa bật dịch vụ nhận diện giọng nói Google.');
            resetSilenceTimer();
            return;
          }
          if (ev?.error !== 'no-speech' && ev?.error !== 'aborted') {
            setSpeechUnavailable(true);
          }
          resetSilenceTimer();
          if (ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed') {
            onMicDenied?.();
          }
        };

        rec.onend = () => {
          if (isNativeAndroid()) {
            stopListening(true);
            resetSilenceTimer();
            return;
          }
          if (isActivelyListeningRef.current && isForegroundRef.current && !document.hidden) {
            cmdRestartTimerRef.current = window.setTimeout(() => {
              if (isActivelyListeningRef.current && isForegroundRef.current && !document.hidden) {
                launchQuickRecognizer();
              }
            }, 500);
          } else {
            isActivelyListeningRef.current = false;
            setListening(false);
          }
        };

        rec.start();
      } catch {
        stopListening(true);
        setSpeechUnavailable(true);
        resetSilenceTimer();
      }
    };

    launchQuickRecognizer();
  };

  // Global foreground Wake Word listener ("ok trợ lý") ONLY on Web browsers (Native Android uses AiForegroundService)
  useEffect(() => {
    const shouldListenGlobally =
      !isNativeAndroid() &&
      !micPaused &&
      !pocketPaused &&
      appReady &&
      microphoneGranted &&
      appIsForeground &&
      assistantEnabled &&
      (backgroundEnabled || (isScreenLocked && lockScreenEnabled)) &&
      (activeTab !== 'assistant' || isScreenLocked) &&
      !sessionActive &&
      !quickOpen &&
      !listening;

    if (!shouldListenGlobally) {
      if (wakeRestartTimerRef.current) {
        window.clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.stop();
      } catch {
        // Ignore
      }
      wakeRecRef.current = null;
      return;
    }

    const SpeechRec = getBrowserSpeechRecCtor();
    if (!SpeechRec) return;

    let cancelled = false;
    const effectiveMinDb = Math.max(
      22,
      Math.min(58, noiseFilterMinDb - Math.round(micSensitivityBoostPercent * 0.25))
    );

    const noiseMonitor = createAmbientNoiseMonitor((db) => {
      ambientDbRef.current = db;
    });

    const recordFalseTrigger = () => {
      const nextCount = falseTriggerCountRef.current + 1;
      falseTriggerCountRef.current = nextCount;
      if (nextCount >= 3) {
        falseTriggerCountRef.current = 0;
        const reduced = Math.max(-40, micSensitivityBoostPercent - 20);
        onSensitivityChanged?.(reduced, 'false_trigger');
        const warn = 'Em nghe nhầm nhiều quá, em giảm độ nhạy xuống rồi anh';
        setBackupHint(warn);
        onSpeakLockMessage?.(warn);
      }
    };

    const startSilentBackgroundWake = async () => {
      if (cancelled) return;
      const selfState = getGlobalSelfAudioState();
      if (antiSelfAudioEnabled && selfState.isMusicPlaying && !isNativeAndroid()) {
        await requestAecMicrophone();
      }
      if (cancelled) return;

      try {
        const wake = new SpeechRec();
        wake.lang = 'vi-VN';
        wake.continuous = true;
        wake.interimResults = true;
        wake.onresult = (event) => {
          const currentAudio = getGlobalSelfAudioState();

          for (let i = event.resultIndex; i < event.results.length; i++) {
            const phrase = event.results[i][0]?.transcript || '';
            if (antiSelfAudioEnabled && currentAudio.isSpeakingOutput) {
              continue;
            }
            const exactWake = isExactWakeWord(phrase);

            if (ambientDbRef.current < effectiveMinDb && !exactWake) {
              continue;
            }

            if (antiSelfAudioEnabled && currentAudio.isMusicPlaying) {
              if (isStopMusicCommand(phrase) && event.results[i].isFinal) {
                falseTriggerCountRef.current = 0;
                if (twoStepRef.current.timer) {
                  window.clearTimeout(twoStepRef.current.timer);
                  twoStepRef.current = { active: false, timer: null };
                }
                try {
                  wake.stop();
                } catch {
                  // Ignore
                }
                onCommandDetected('dừng nhạc');
                break;
              }

              if (twoStepRef.current.active && event.results[i].isFinal) {
                const candidate = extractAfterWakeWord(phrase) || phrase.trim();
                if (
                  candidate.length >= 4 &&
                  !isSelfAudio(candidate, {
                    title: currentAudio.songTitle,
                    artist: currentAudio.songArtist,
                  })
                ) {
                  if (twoStepRef.current.timer) window.clearTimeout(twoStepRef.current.timer);
                  twoStepRef.current = { active: false, timer: null };
                  falseTriggerCountRef.current = 0;
                  try {
                    wake.stop();
                  } catch {
                    // Ignore
                  }
                  startQuickListen({ prefilled: candidate, wakeWordDetected: true });
                  break;
                }
                continue;
              }

              if (!exactWake) {
                continue;
              }

              const rem = extractAfterWakeWord(phrase);
              if (!rem && !twoStepRef.current.active) {
                twoStepRef.current.active = true;
                twoStepRef.current.timer = window.setTimeout(() => {
                  twoStepRef.current = { active: false, timer: null };
                  recordFalseTrigger();
                }, 3500);
                continue;
              }
            }

            if (!exactWake) {
              if (event.results[i].isFinal && /\b(ok|o ke|tro ly)\b/i.test(stripAccentsLower(phrase))) {
                recordFalseTrigger();
              }
              continue;
            }

            if (ambientDbRef.current < Math.max(20, effectiveMinDb - 8)) {
              recordFalseTrigger();
              continue;
            }

            falseTriggerCountRef.current = 0;
            missCountRef.current = 0;
            if (twoStepRef.current.timer) {
              window.clearTimeout(twoStepRef.current.timer);
              twoStepRef.current = { active: false, timer: null };
            }

            try {
              wake.stop();
            } catch {
              // Ignore
            }
            const remainder = extractAfterWakeWord(phrase);
            if (remainder && isEndConversationCommand(remainder)) {
              endAssistantSession({ dismissLock: isScreenLocked });
              break;
            }
            if (remainder.length > 3 && event.results[i].isFinal) {
              startQuickListen({ prefilled: remainder, wakeWordDetected: true });
            } else {
              startQuickListen({ wakeWordDetected: true });
            }
            break;
          }
        };
        wake.onerror = () => {};
        wake.onend = () => {
          if (
            !cancelled &&
            shouldListenGlobally &&
            isForegroundRef.current &&
            !document.hidden
          ) {
            wakeRestartTimerRef.current = window.setTimeout(() => {
              try {
                if (
                  !cancelled &&
                  shouldListenGlobally &&
                  isForegroundRef.current &&
                  !document.hidden
                ) {
                  wake.start();
                }
              } catch {
                // Silent restart error
              }
            }, 2500);
          }
        };
        if (isForegroundRef.current && !document.hidden) {
          wake.start();
          wakeRecRef.current = wake;
        }
      } catch {
        // Ignore permission rejection silently
      }
    };

    startSilentBackgroundWake();

    return () => {
      cancelled = true;
      noiseMonitor.stop();
      if (twoStepRef.current.timer) {
        window.clearTimeout(twoStepRef.current.timer);
        twoStepRef.current = { active: false, timer: null };
      }
      if (wakeRestartTimerRef.current) {
        window.clearTimeout(wakeRestartTimerRef.current);
        wakeRestartTimerRef.current = null;
      }
      try {
        wakeRecRef.current?.stop();
      } catch {
        // Ignore
      }
    };
  }, [
    appIsForeground,
    assistantEnabled,
    backgroundEnabled,
    micPaused,
    pocketPaused,
    lockScreenEnabled,
    isScreenLocked,
    micSensitivityBoostPercent,
    noiseFilterMinDb,
    antiSelfAudioEnabled,
    activeTab,
    sessionActive,
    quickOpen,
    listening,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    setDragging(true);
    if (shakeAndPowerFallbackEnabled) {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      setHoldProgress(true);
      holdTimerRef.current = window.setTimeout(() => {
        setHoldProgress(false);
        if (!dragRef.current.moved) {
          dragRef.current.moved = true;
          startQuickListen({ wakeWordDetected: true });
        }
      }, 2000);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 6) {
      dragRef.current.moved = true;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
        setHoldProgress(false);
      }
    }
    const nextY = dragRef.current.origY + dy;
    setTrashTargetVisible(nextY > window.innerHeight - 150 || e.clientY > window.innerHeight - 130);
    persistBubblePos({ x: dragRef.current.origX + dx, y: nextY });
  };

  const handlePointerUp = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      setHoldProgress(false);
    }
    const wasMoved = dragRef.current.moved;
    const dropInTrash = trashTargetVisible || pos.y > window.innerHeight - 150;
    dragRef.current.active = false;
    setDragging(false);
    setTrashTargetVisible(false);
    if (wasMoved && dropInTrash) {
      hideBubbleOnly();
      return;
    }
    if (!wasMoved) {
      startQuickListen({ wakeWordDetected: true });
    }
  };

  // Bong bóng 3D nổi kéo thả được + nút X ẩn gọn; không mở màn hình khóa nội bộ đè giao diện
  const showBubble = assistantEnabled && !bubbleHiddenByUser && !isScreenLocked && !hideBubbleVisual && !quickOpen;

  return (
    <>
      {showBubble && (
        <div
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
          }}
          className="fixed z-40"
        >
          <button
            type="button"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
              setHoldProgress(false);
              dragRef.current.active = false;
              setDragging(false);
              setTrashTargetVisible(false);
            }}
            style={{ touchAction: 'none' }}
            title='Kéo thả tự do • Chạm, giữ 2s, lắc 2 cái hoặc nói "OK Trợ lý"'
            className={`relative w-[82px] h-[82px] rounded-full bg-transparent text-white flex flex-col items-center justify-center select-none ${
              dragging ? 'scale-110 cursor-grabbing shadow-2xl' : 'hover:scale-105 cursor-grab'
            } ${backgroundEnabled ? 'ring-2 ring-cyan-200/90' : ''} ${
              holdProgress ? 'ring-4 ring-amber-300 scale-110' : ''
            }`}
          >
            <CrystalAssistantOrb
              size="compact"
              listening={listening}
              paused={!appIsForeground}
              flashing
              showLabel={false}
            />
          </button>

          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              hideBubbleOnly();
            }}
            aria-label="Ẩn bong bóng 3D"
            title="Ẩn bong bóng 3D"
            className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-slate-900/90 border border-white/75 text-white flex items-center justify-center shadow-lg hover:bg-rose-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showBubble && dragging && trashTargetVisible && (
        <div className="fixed bottom-[max(28px,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[80] rounded-full border border-rose-300/80 bg-rose-600/90 text-white px-5 py-3 shadow-2xl flex items-center gap-2 pointer-events-none animate-pulse">
          <Trash2 className="w-5 h-5" />
          <span className="text-xs font-extrabold">Thả vào đây để ẩn bong bóng</span>
        </div>
      )}

      {/* Compact, non-modal quick assistant panel. The rest of the app remains touchable. */}
      {quickOpen && sessionActive && !isScreenLocked && !hideBubbleVisual && (
        <div className="fixed inset-x-3 bottom-[max(18px,env(safe-area-inset-bottom))] z-[90] flex justify-end items-end pointer-events-none">
          {quickPanelCollapsed ? (
            <div className="pointer-events-auto app-card rounded-full px-3 py-2 flex items-center gap-2 shadow-2xl max-w-[min(92vw,360px)]">
              <CrystalAssistantOrb size="compact" listening={listening} paused={!appIsForeground || quickPanelCollapsed} showLabel={false} />
              <span className="text-[11px] font-extrabold truncate">
                {listening ? 'Trợ lý đang nghe' : backgroundEnabled ? 'Đang chờ OK Trợ lý' : 'Trợ lý sẵn sàng'}
              </span>
              <button type="button" onClick={() => setQuickPanelCollapsed(false)} aria-label="Mở bảng trợ lý" className="btn-glass-secondary w-8 h-8 rounded-full flex items-center justify-center">
                <ChevronUp className="w-4 h-4" />
              </button>
              <button type="button" onClick={() => endAssistantSession()} aria-label="Đóng trợ lý" className="btn-glass-secondary w-8 h-8 rounded-full flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
          <div className="pointer-events-auto w-full max-w-md max-h-[82dvh] overflow-y-auto app-card p-5 space-y-4 text-center relative shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-xl bg-violet-500/20 border border-white/60">
                {backgroundEnabled ? 'Chế độ OK Trợ lý nền đang bật' : 'Nghe lệnh nhanh'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    endAssistantSession();
                    onOpenAssistantTab();
                  }}
                  className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                >
                  Mở tab Trợ lý
                </button>
                <button
                  type="button"
                  onClick={() => setQuickPanelCollapsed(true)}
                  aria-label="Thu gọn về bong bóng"
                  title="Thu gọn về bong bóng"
                  className="btn-glass-secondary w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => endAssistantSession()}
                  aria-label="Đóng bảng nghe nhanh"
                  className="btn-glass-secondary px-2.5 py-1 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>× Đóng</span>
                </button>
              </div>
            </div>

            <div className="relative flex items-center justify-center py-6">
              {listening && (
                <>
                  <span className="absolute w-36 h-36 rounded-full border-2 border-cyan-300/45 animate-ping pointer-events-none" />
                  <span className="absolute w-28 h-28 rounded-full border-2 border-purple-400/55 animate-pulse pointer-events-none" />
                </>
              )}
              <button
                type="button"
                aria-label={listening ? 'Dừng nghe' : 'Bắt đầu nghe'}
                onClick={() => {
                  if (listening) {
                    stopListening(true);
                    resetSilenceTimer();
                  } else {
                    startQuickListen({ wakeWordDetected: true });
                  }
                }}
                className={`group relative z-10 w-32 h-32 rounded-full text-white flex items-center justify-center cursor-pointer transition-transform duration-300 ${
                  listening ? 'scale-105' : 'hover:scale-[1.03]'
                }`}
              >
                <CrystalAssistantOrb size="large" listening={listening} paused={!appIsForeground} flashing showLabel />
              </button>
            </div>

            <div className="app-card-muted p-3 min-h-[54px] flex items-center justify-center">
              <p className="text-xs font-bold leading-relaxed">
                {transcript || 'Hãy nói: "Mở bài Anh Nhớ Em", "Tối nay có mưa không", "Tìm mua giày"...'}
              </p>
            </div>

            {backupHint && (
              <div className="p-2.5 rounded-2xl bg-violet-500/20 border border-violet-300/70 text-xs font-extrabold">
                {backupHint}
              </div>
            )}

            {(speechUnavailable || !listening) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualText.trim()) return;
                  const cmd = manualText.trim();
                  if (isEndConversationCommand(cmd)) {
                    endAssistantSession();
                    return;
                  }
                  endAssistantSession();
                  onCommandDetected(cmd);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={manualText}
                  onChange={(e) => {
                    setManualText(e.target.value);
                    resetSilenceTimer();
                  }}
                  placeholder="Hoặc gõ lệnh nhanh tại đây..."
                  className="flex-1 min-h-[42px] px-3 text-xs app-input"
                />
                <button type="submit" className="btn-glass-3d min-h-[42px] px-3.5 text-xs font-bold cursor-pointer">
                  Chạy
                </button>
              </form>
            )}

            {!isNativeAndroid() && (
              <div className="text-[11px] app-text-muted text-left bg-white/30 dark:bg-white/5 rounded-2xl p-2.5 border border-white/50">
                <strong>Lọc ồn 40dB:</strong> Chỉ nghe đúng &ldquo;OK Trợ lý&rdquo;, tự kiểm tra 2 bước khi đang có nhạc/TV và bảo mật ẩn đơn hàng.
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] font-bold app-text-muted">
                Micro:{' '}
                {micPaused
                  ? 'Đang tạm dừng'
                  : backgroundEnabled
                    ? 'Đang chờ OK Trợ lý'
                    : 'Đang tắt'}
              </span>
              <button
                type="button"
                onClick={() => {
                  endAssistantSession({ dismissLock: false });
                  onOpenAssistantTab();
                }}
                className="btn-glass-secondary px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer"
              >
                Điều khiển Micro ở Tab Trợ lý →
              </button>
            </div>
          </div>
          )}
        </div>
      )}
    </>
  );
};
