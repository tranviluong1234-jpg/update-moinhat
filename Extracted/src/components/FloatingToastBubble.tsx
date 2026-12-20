import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clipboard,
  Info,
  Trash2,
  X,
} from 'lucide-react';
import {
  AiDiagnosticEntry,
  clearAiDiagnostics,
  subscribeAiDiagnostics,
} from '../utils/aiDiagnostics';
import {
  AppErrorHistoryEntry,
  clearErrorHistory,
  closeActiveFullscreenPlayer,
  dismissFloatingToast,
  FloatingToastPayload,
  formatErrorHistoryForCopy,
  registerDiagnosticsDrawerOpener,
  subscribeErrorHistory,
  subscribeFloatingToast,
} from '../services/toastBus';
import { registerBackModalHandler } from '../utils/backNavigation';
import {
  AdaptiveVoiceDiagnosticsSnapshot,
  isNativeAndroid,
  nativeGetAdaptiveVoiceDiagnostics,
} from '../utils/capacitorBridge';

const SEVERITY_STYLES: Record<
  FloatingToastPayload['severity'],
  { shell: string; bar: string; iconWrap: string }
> = {
  info: {
    shell: 'border-sky-300/60 bg-slate-900/86 text-white shadow-sky-900/30',
    bar: 'bg-sky-400',
    iconWrap: 'bg-sky-500/20 text-sky-300',
  },
  success: {
    shell: 'border-emerald-300/60 bg-slate-900/86 text-white shadow-emerald-900/30',
    bar: 'bg-emerald-400',
    iconWrap: 'bg-emerald-500/20 text-emerald-300',
  },
  warning: {
    shell: 'border-amber-300/65 bg-slate-900/88 text-white shadow-amber-900/30',
    bar: 'bg-amber-400',
    iconWrap: 'bg-amber-500/20 text-amber-300',
  },
  error: {
    shell: 'border-rose-400/70 bg-slate-950/90 text-white shadow-rose-950/40',
    bar: 'bg-rose-400',
    iconWrap: 'bg-rose-500/25 text-rose-300',
  },
};

function SeverityIcon({ severity }: { severity: FloatingToastPayload['severity'] }) {
  if (severity === 'success') return <CheckCircle2 className="h-4 w-4" />;
  if (severity === 'warning') return <AlertTriangle className="h-4 w-4" />;
  if (severity === 'error') return <AlertCircle className="h-4 w-4" />;
  return <Info className="h-4 w-4" />;
}

export const FloatingToastBubble: React.FC = () => {
  const [toast, setToast] = useState<FloatingToastPayload | null>(null);
  const [paused, setPaused] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [detailText, setDetailText] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<AiDiagnosticEntry[]>([]);
  const [errorHistory, setErrorHistory] = useState<AppErrorHistoryEntry[]>([]);
  const [voiceDiag, setVoiceDiag] = useState<AdaptiveVoiceDiagnosticsSnapshot | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const remainingRef = useRef<number>(5000);
  const startedAtRef = useRef<number>(0);
  const touchSwipeRef = useRef<{ active: boolean; startX: number; startY: number }>({
    active: false,
    startX: 0,
    startY: 0,
  });

  useEffect(() => {
    const unsub = subscribeFloatingToast((next) => {
      setExiting(false);
      setPaused(false);
      setSwipeOffset({ x: 0, y: 0 });
      setToast(next);
      if (next) {
        remainingRef.current = Math.max(1200, next.durationMs || 5000);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    return registerDiagnosticsDrawerOpener(() => {
      setDetailText(null);
      setDiagOpen(true);
    });
  }, []);

  useEffect(() => {
    return subscribeAiDiagnostics(setDiagnostics);
  }, []);

  useEffect(() => {
    return subscribeErrorHistory(setErrorHistory);
  }, []);

  useEffect(() => {
    if (!diagOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDiagOpen(false);
        setDetailText(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [diagOpen]);

  useEffect(() => {
    if (!diagOpen) return;
    if (isNativeAndroid()) {
      void nativeGetAdaptiveVoiceDiagnostics().then((snap) => {
        if (snap) setVoiceDiag(snap);
      });
    }
    return registerBackModalHandler('ai-diagnostics-modal', () => {
      setDiagOpen(false);
      setDetailText(null);
      return true;
    });
  }, [diagOpen]);

  // Hard max ceiling so no toast banner can ever remain sticky forever even if paused on touch
  useEffect(() => {
    if (!toast) return;
    const hardMaxTimer = window.setTimeout(() => {
      dismissFloatingToast(toast.id);
    }, 5000);
    return () => window.clearTimeout(hardMaxTimer);
  }, [toast]);

  useEffect(() => {
    if (!toast) return;
    if (paused || diagOpen) {
      if (startedAtRef.current > 0) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(400, remainingRef.current - elapsed);
        startedAtRef.current = 0;
      }
      if (progressBarRef.current) {
        const pct = Math.max(0, Math.min(100, (remainingRef.current / toast.durationMs) * 100));
        progressBarRef.current.style.transition = 'none';
        progressBarRef.current.style.width = `${pct}%`;
      }
      return;
    }

    const totalMs = Math.max(1200, toast.durationMs || 5000);
    const waitMs = Math.max(400, remainingRef.current);
    startedAtRef.current = Date.now();

    const rafId = window.requestAnimationFrame(() => {
      const bar = progressBarRef.current;
      if (!bar) return;
      const startPct = Math.max(0, Math.min(100, (waitMs / totalMs) * 100));
      bar.style.transition = 'none';
      bar.style.width = `${startPct}%`;
      void bar.offsetWidth;
      bar.style.transition = `width ${waitMs}ms linear`;
      bar.style.width = '0%';
    });

    const fadeTimer = window.setTimeout(() => {
      setExiting(true);
    }, Math.max(100, waitMs - 220));

    const dismissTimer = window.setTimeout(() => {
      dismissFloatingToast(toast.id);
    }, waitMs);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(fadeTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [toast, paused, diagOpen]);

  const handleCloseToast = () => {
    if (!toast) return;
    setExiting(true);
    const currentId = toast.id;
    window.setTimeout(() => dismissFloatingToast(currentId), 160);
  };

  const handleCopyAllDiagnostics = async () => {
    const errPart = formatErrorHistoryForCopy(errorHistory);
    const aiPart =
      diagnostics.length > 0
        ? diagnostics
            .map(
              (d) =>
                `- [${new Date(d.timestamp).toLocaleString('vi-VN')}] ${d.provider}${
                  d.model ? ` (${d.model})` : ''
                } · ${d.ok ? 'OK' : `${d.category.toUpperCase()} HTTP ${d.httpStatus}`} · ${d.message}`
            )
            .join('\n')
        : 'Chưa có nhật ký AI.';
    const voicePart = voiceDiag
      ? `\n\n=== CHẨN ĐOÁN MIC NỀN & ADAPTIVE VOICE ENGINE ===\nThiết bị: ${voiceDiag.manufacturer} ${voiceDiag.model} (Android SDK ${voiceDiag.sdkInt})\nChế độ hiện tại: ${voiceDiag.activeEngineMode} — ${voiceDiag.activeEngineDetail}\nSoundTrigger API: ${voiceDiag.soundTriggerApiPresent ? 'Có' : 'Không'} | Modules: ${voiceDiag.soundTriggerModulesCount} | DSP hỗ trợ thực: ${voiceDiag.dspHardwareSupported ? 'Có' : 'Không'}\nQuyền Mic: ${voiceDiag.recordAudioGranted ? 'Đã cấp' : 'CHƯA CẤP'} | Default Assistant: ${voiceDiag.isDefaultAssistant ? 'Có' : 'Không'} | AudioRecord OK: ${voiceDiag.audioRecordProbeOk ? 'Có' : 'Lỗi (' + voiceDiag.audioRecordProbeError + ')'}\nLocal KWS (Vosk): ${voiceDiag.kwsAvailable ? 'Sẵn sàng' : 'Chưa sẵn sàng'} (${voiceDiag.kwsStatusReason})\nKết luận: ${voiceDiag.summaryNote}`
      : '';
    const combined = `=== LỊCH SỬ LỖI HỆ THỐNG ===\n${errPart}\n\n=== NHẬT KÝ AI & KẾT NỐI ===\n${aiPart}${voicePart}`;
    try {
      await navigator.clipboard.writeText(combined);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const styles = toast ? SEVERITY_STYLES[toast.severity] : SEVERITY_STYLES.info;

  return (
    <>
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          data-no-tab-swipe="true"
          onTouchStart={(e) => {
            if (e.touches.length !== 1) return;
            touchSwipeRef.current = {
              active: true,
              startX: e.touches[0].clientX,
              startY: e.touches[0].clientY,
            };
          }}
          onTouchMove={(e) => {
            if (!touchSwipeRef.current.active || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - touchSwipeRef.current.startX;
            const dy = e.touches[0].clientY - touchSwipeRef.current.startY;
            setSwipeOffset({
              x: Math.abs(dx) > Math.abs(dy) ? dx : 0,
              y: dy < 0 && Math.abs(dy) > Math.abs(dx) ? dy : 0,
            });
          }}
          onTouchEnd={() => {
            if (!touchSwipeRef.current.active) return;
            touchSwipeRef.current.active = false;
            if (Math.abs(swipeOffset.x) > 56 || swipeOffset.y < -28) {
              handleCloseToast();
            } else {
              setSwipeOffset({ x: 0, y: 0 });
            }
          }}
          style={{
            left: '50%',
            right: 'auto',
            width: 'max-content',
            maxWidth: 'min(92vw, 430px)',
            marginInline: '0',
            transform: `translate(calc(-50% + ${swipeOffset.x}px), ${swipeOffset.y}px)`,
          }}
          onClick={() => {
            if (toast.showDiagnosticsButton || toast.details) {
              const playerWasClosed = closeActiveFullscreenPlayer();
              const openDetails = () => {
                setDetailText(toast.details || toast.message);
                setDiagOpen(true);
                dismissFloatingToast(toast.id);
              };
              if (playerWasClosed) window.requestAnimationFrame(openDetails);
              else openDetails();
            } else {
              // Generic player/download feedback is not a request to open diagnostics.
              handleCloseToast();
            }
          }}
          className={`fixed top-[max(4px,env(safe-area-inset-top))] left-1/2 z-[75] max-w-[92vw] overflow-hidden rounded-full border backdrop-blur-xl shadow-2xl transition-all duration-200 touch-pan-y cursor-pointer ${
            styles.shell
          } ${exiting ? 'opacity-0 -translate-y-2 scale-[0.98]' : 'toast-slide-in opacity-100'}`}
        >
          <div className="flex items-start gap-2.5 px-3.5 py-2.5">
            <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${styles.iconWrap}`}>
              <SeverityIcon severity={toast.severity} />
            </div>
            <div className="min-w-0 flex-1">
              {toast.title && (
                <p className="truncate text-xs font-bold tracking-tight text-white">
                  {toast.title}
                </p>
              )}
              <p className="line-clamp-1 text-xs leading-relaxed text-slate-100/95">
                {toast.message}
              </p>
              {(toast.showDiagnosticsButton || toast.details || (toast.actions && toast.actions.length > 0)) && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {toast.actions?.map((act, idx) => (
                    <button
                      key={`${act.label}-${idx}`}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        act.onClick();
                        handleCloseToast();
                      }}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                        act.primary
                          ? 'bg-white text-slate-900 hover:bg-slate-100'
                          : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {act.label}
                    </button>
                  ))}
                  {(toast.showDiagnosticsButton || toast.details) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const playerWasClosed = closeActiveFullscreenPlayer();
                        const openDetails = () => {
                          setDetailText(toast.details || toast.message);
                          setDiagOpen(true);
                          dismissFloatingToast(toast.id);
                        };
                        if (playerWasClosed) window.requestAnimationFrame(openDetails);
                        else openDetails();
                      }}
                      className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/25 cursor-pointer"
                    >
                      Xem chi tiết
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleCloseToast(); }}
              aria-label="Đóng thông báo"
              className="shrink-0 rounded-lg p-1 text-slate-300 transition hover:bg-white/15 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="h-0.5 w-full bg-white/10">
            <div ref={progressBarRef} className={`h-full w-full ${styles.bar}`} />
          </div>
        </div>
      )}

      {diagOpen && createPortal((
        <div
          data-no-tab-swipe="true"
          role="presentation"
          className="fixed inset-0 z-[2147483001] flex items-end justify-center bg-slate-950/75 p-3 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-md sm:items-center"
          onClick={() => {
            setDiagOpen(false);
            setDetailText(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Lịch sử lỗi và Chẩn đoán hệ thống"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/25 bg-slate-900/95 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold">Lịch sử lỗi &amp; Chẩn đoán hệ thống</h3>
                  <p className="text-[11px] text-slate-400">
                    Tự động ẩn API key và token bảo mật
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {(diagnostics.length > 0 || errorHistory.length > 0) && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyAllDiagnostics()}
                      className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/20 cursor-pointer"
                    >
                      {copiedDiag ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Clipboard className="h-3.5 w-3.5" />}
                      {copiedDiag ? 'Đã chép' : 'Sao chép'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAiDiagnostics();
                        clearErrorHistory();
                      }}
                      className="flex items-center gap-1 rounded-xl bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-rose-500/30 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDiagOpen(false);
                    setDetailText(null);
                  }}
                  aria-label="Đóng chẩn đoán"
                  className="rounded-xl p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {voiceDiag && (
                <div className="rounded-2xl border border-cyan-400/35 bg-cyan-500/10 p-3 text-xs leading-relaxed text-cyan-50 space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">
                    Adaptive Voice Engine &amp; Mic Nền ({voiceDiag.manufacturer} {voiceDiag.model})
                  </p>
                  <p className="text-[11px]">
                    Chế độ: <strong>{voiceDiag.activeEngineMode}</strong> · Local KWS:{' '}
                    <strong>{voiceDiag.kwsAvailable ? 'Sẵn sàng' : 'Fallback'}</strong> · DSP thực:{' '}
                    <strong>{voiceDiag.dspHardwareSupported ? 'Có' : 'Chưa hỗ trợ/quyền'}</strong>
                  </p>
                  <p className="text-[11px]">
                    Quyền Mic: <strong>{voiceDiag.recordAudioGranted ? 'Đã cấp ✓' : 'Chưa cấp ✕'}</strong> ·{' '}
                    AudioRecord: <strong>{voiceDiag.audioRecordProbeOk ? 'OK' : voiceDiag.audioRecordProbeError || 'Lỗi'}</strong> ·{' '}
                    Đọc thông báo: <strong>{voiceDiag.notificationListenerConnected ? 'Đang kết nối' : 'Chờ cấp quyền'}</strong>
                  </p>
                  {voiceDiag.summaryNote && (
                    <p className="text-[10px] text-cyan-100/90 break-words">{voiceDiag.summaryNote}</p>
                  )}
                </div>
              )}

              {detailText && (
                <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
                  <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-300">
                    Chi tiết thông báo gần nhất
                  </p>
                  <p className="break-words">{detailText}</p>
                </div>
              )}

              {errorHistory.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-rose-300">
                    Cảnh báo &amp; Lỗi đã ghi nhận ({errorHistory.length})
                  </p>
                  {errorHistory.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-2xl border p-3 text-xs ${
                        item.severity === 'error'
                          ? 'border-rose-400/35 bg-rose-500/12'
                          : 'border-amber-400/35 bg-amber-500/12'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{item.title}</span>
                        <span className="text-[10px] text-slate-300">
                          {new Date(item.timestamp).toLocaleString('vi-VN')}
                        </span>
                      </div>
                      <p className="mt-1 break-words text-[11px] text-slate-100">{item.message}</p>
                      {item.details && item.details !== item.message && (
                        <p className="mt-1 break-words text-[10px] text-slate-300">{item.details}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-sky-300">
                  Nhật ký kết nối AI ({diagnostics.length})
                </p>
                {diagnostics.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-white/5 p-5 text-center text-xs text-slate-400">
                    Chưa ghi nhận yêu cầu AI nào trong phiên này.
                  </div>
                ) : (
                  diagnostics.map((entry) => (
                    <div
                      key={entry.id}
                      className={`rounded-2xl border p-3 text-xs ${
                        entry.ok
                          ? 'border-emerald-400/25 bg-emerald-500/10'
                          : 'border-rose-400/30 bg-rose-500/10'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-bold text-white">
                          {entry.provider}
                          {entry.model ? ` · ${entry.model}` : ''}
                        </span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            entry.ok
                              ? 'bg-emerald-400/20 text-emerald-200'
                              : 'bg-rose-400/25 text-rose-200'
                          }`}
                        >
                          {entry.ok ? 'OK' : entry.category.toUpperCase()} · HTTP {entry.httpStatus || 0}
                        </span>
                      </div>
                      <p className="mt-1 break-words text-[11px] text-slate-200">{entry.message}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                        <span>{new Date(entry.timestamp).toLocaleTimeString('vi-VN')}</span>
                        <span>{entry.latencyMs} ms</span>
                        <span>Lần thử #{entry.attempt}</span>
                        <span className="truncate max-w-full">{entry.endpoint}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      ), document.body)}
    </>
  );
};
