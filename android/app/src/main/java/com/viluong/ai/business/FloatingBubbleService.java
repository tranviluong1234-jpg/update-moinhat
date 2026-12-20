package com.viluong.ai.business;

import android.Manifest;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.SpeechRecognizer;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Dedicated Liquid Glass 3D Floating Assistant Overlay Service.
 *
 * Key guarantees:
 * 1. Strictly checks Settings.canDrawOverlays(context) before adding TYPE_APPLICATION_OVERLAY.
 *    If permission is missing or denied, falls back safely to a tap-to-open notification without crashing.
 * 2. Connected directly to real assistant states (IDLE, LISTENING, THINKING, SPEAKING, ERROR) and
 *    real microphone RMS amplitude from AudioCoordinator's single shared SpeechRecognizer.
 * 3. Every wake session gets a unique monotonic sessionId (AtomicLong). Per-session silence timeout
 *    (default 7,000 ms, configurable 4,000-15,000 ms), active-speech cap (18s), processing watchdog (22s),
 *    and exit animations are strictly gated by sessionId so stale callbacks NEVER hang or dismiss a new session.
 * 4. Smoothly remembers user-dragged (x, y) coordinates in SharedPreferences and clamps to screen bounds.
 * 5. Handles WebView-dead/backgrounded delivery cleanly with ACK verification, basic offline time/date
 *    fallback, Activity launch when allowed, and honest native TTS status if Android suspended the WebView.
 */
public class FloatingBubbleService extends Service {
    private static final String TAG = "FloatingBubbleService";
    private static final String PREFS_NAME = "vl_floating_bubble_prefs";
    private static final String KEY_POS_X = "bubble_pos_x";
    private static final String KEY_POS_Y = "bubble_pos_y";
    private static final String WAKE_ALERT_CHANNEL_ID = "viluong_ai_wake_alert";
    private static final int WAKE_ALERT_NOTIFICATION_ID = 1009;

    public static final long DEFAULT_SILENCE_TIMEOUT_MS = 7000L;
    private static final long MIN_SILENCE_TIMEOUT_MS = 4000L;
    private static final long MAX_SILENCE_TIMEOUT_MS = 15000L;
    private static final long ACTIVE_SPEECH_MAX_MS = 18000L;
    private static final long BRIDGE_ACK_TIMEOUT_MS = 2200L;
    private static final long BRIDGE_COLD_BOOT_WAIT_MS = 2400L;
    private static final long PROCESSING_WATCHDOG_MS = 22000L;
    private static final long SPEAKING_WATCHDOG_MS = 32000L;
    private static final long ERROR_DISPLAY_MS = 2500L;
    private static final long POST_SPEECH_LINGER_MS = 1400L;
    private static final long WAKE_RESUME_COOLDOWN_MS = 450L;

    public static final String ACTION_START_WAKE_SESSION = "com.viluong.ai.business.BUBBLE_START_WAKE";
    public static final String ACTION_UPDATE_STATE = "com.viluong.ai.business.BUBBLE_UPDATE_STATE";
    public static final String ACTION_DISMISS = "com.viluong.ai.business.BUBBLE_DISMISS";

    public static final String EXTRA_SESSION_ID = "bubble_session_id";
    public static final String EXTRA_REMAINDER = "bubble_remainder";
    public static final String EXTRA_IS_LOCKED = "bubble_is_locked";
    public static final String EXTRA_TRIGGER = "bubble_trigger";
    public static final String EXTRA_STATE = "bubble_state";
    public static final String EXTRA_TEXT = "bubble_text";
    public static final String EXTRA_START_LISTENING = "bubble_start_listening";

    public enum BubbleState {
        IDLE,
        LISTENING,
        THINKING,
        SPEAKING,
        ERROR
    }

    private static volatile FloatingBubbleService activeService;
    private static final ExecutorService ACTION_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicLong sessionCounter = new AtomicLong(0L);
    private static volatile long currentSessionId = 0L;
    private static volatile BubbleState currentState = BubbleState.IDLE;
    private static volatile String currentCaption = "";
    private static volatile boolean overlayAttached = false;
    private static volatile boolean hiddenForMediaFullscreen = false;
    private static volatile boolean sessionAcknowledgedByJs = false;
    private static volatile boolean nativeOwnedSpeechForSession = false;

    private Handler mainHandler;
    private WindowManager windowManager;
    private WindowManager.LayoutParams layoutParams;
    private LinearLayout rootLayout;
    private LiquidGlassBubbleView orbView;
    private TextView captionView;
    private TextView stopListeningView;
    // Drag-to-hide overlay shown while the floating bubble is dragged near the bottom edge.
    private TextView trashDropTarget;
    private boolean trashDropTargetAttached = false;
    private ValueAnimator hideAnimator;
    private BroadcastReceiver screenPowerReceiver;

    private Runnable silenceTimeoutRunnable;
    private Runnable processingWatchdogRunnable;
    private Runnable bridgeAckTimeoutRunnable;
    private Runnable autoDismissRunnable;
    private Runnable resumeWakeRunnable;

    private volatile boolean speechDetectedInSession = false;
    private volatile boolean currentSessionLocked = false;
    private volatile String currentTriggerSource = "wake_word";

    // -------------------------------------------------------------------------
    // Public Static Control API
    // -------------------------------------------------------------------------

    public static boolean isSessionActive() {
        BubbleState st = currentState;
        return currentSessionId > 0L && (
            st == BubbleState.LISTENING
                || st == BubbleState.THINKING
                || st == BubbleState.SPEAKING
        );
    }

    public static boolean isOverlayVisible() {
        return overlayAttached && activeService != null;
    }

    public static void setHiddenForMediaFullscreen(boolean hidden) {
        hiddenForMediaFullscreen = hidden;
        FloatingBubbleService service = activeService;
        if (service == null || service.mainHandler == null) return;
        service.mainHandler.post(() -> {
            try {
                if (service.rootLayout != null) {
                    service.rootLayout.setVisibility(hidden ? View.INVISIBLE : View.VISIBLE);
                }
                if (service.trashDropTarget != null) {
                    service.trashDropTarget.setVisibility(hidden ? View.INVISIBLE : View.VISIBLE);
                }
            } catch (Throwable ignored) { }
        });
    }

    public static long getCurrentSessionId() {
        return currentSessionId;
    }

    public static BubbleState getCurrentState() {
        return currentState;
    }

    public static String getCurrentCaption() {
        return currentCaption != null ? currentCaption : "";
    }

    public static long clampSilenceTimeout(long ms) {
        if (ms <= 0L) return DEFAULT_SILENCE_TIMEOUT_MS;
        return Math.max(MIN_SILENCE_TIMEOUT_MS, Math.min(MAX_SILENCE_TIMEOUT_MS, ms));
    }

    public static boolean canDrawOverlaySafely(Context context) {
        if (context == null) return false;
        try {
            return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context);
        } catch (Exception ignored) {
            return false;
        }
    }

    public static long startWakeSession(
        Context context,
        String remainder,
        boolean isLocked,
        String triggerSource
    ) {
        if (context == null) return 0L;
        final long sessionId = sessionCounter.incrementAndGet();
        final String cleanRem = remainder != null ? remainder.trim() : "";
        final String cleanTrigger = (triggerSource != null && !triggerSource.trim().isEmpty())
            ? triggerSource.trim()
            : "wake_word";

        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> svc.beginWakeSessionOnMain(sessionId, cleanRem, isLocked, cleanTrigger, true));
            return sessionId;
        }

        try {
            Intent intent = new Intent(context.getApplicationContext(), FloatingBubbleService.class);
            intent.setAction(ACTION_START_WAKE_SESSION);
            intent.putExtra(EXTRA_SESSION_ID, sessionId);
            intent.putExtra(EXTRA_REMAINDER, cleanRem);
            intent.putExtra(EXTRA_IS_LOCKED, isLocked);
            intent.putExtra(EXTRA_TRIGGER, cleanTrigger);
            intent.putExtra(EXTRA_START_LISTENING, true);
            context.getApplicationContext().startService(intent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to start FloatingBubbleService from background: " + e.getMessage());
            postWakeTapNotification(context, cleanRem, "Chạm để nói lệnh với Trợ lý Vĩ Lương");
            AiForegroundService.syncWakePauseFromSavedState();
        }
        return sessionId;
    }

    public static void acknowledgeJsCommand(long sessionId) {
        if (sessionId <= 0L || sessionId != currentSessionId) return;
        sessionAcknowledgedByJs = true;
        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> {
                if (currentSessionId == sessionId && svc.bridgeAckTimeoutRunnable != null) {
                    svc.mainHandler.removeCallbacks(svc.bridgeAckTimeoutRunnable);
                    svc.bridgeAckTimeoutRunnable = null;
                }
            });
        }
    }

    public static void updateStateFromJs(long sessionId, String stateName, String text) {
        FloatingBubbleService svc = activeService;
        if (svc == null || svc.mainHandler == null) return;
        svc.mainHandler.post(() -> {
            long activeId = currentSessionId;
            if (activeId <= 0L) return;
            if (sessionId > 0L && sessionId != activeId) return;

            BubbleState parsed = parseState(stateName);
            String caption = text != null ? text.trim() : "";

            if (parsed == BubbleState.IDLE) {
                svc.scheduleAutoDismissOnMain(activeId, POST_SPEECH_LINGER_MS);
                return;
            }
            if (parsed == BubbleState.THINKING) {
                sessionAcknowledgedByJs = true;
                svc.cancelBridgeAckTimerOnMain();
                svc.cancelAutoDismissOnMain();
                svc.applyVisualStateOnMain(BubbleState.THINKING, caption.isEmpty() ? "Đang xử lý..." : truncateCaption(caption));
                svc.armProcessingWatchdogOnMain(activeId, PROCESSING_WATCHDOG_MS);
                return;
            }
            if (parsed == BubbleState.SPEAKING) {
                sessionAcknowledgedByJs = true;
                svc.cancelBridgeAckTimerOnMain();
                svc.cancelAutoDismissOnMain();
                svc.applyVisualStateOnMain(BubbleState.SPEAKING, caption.isEmpty() ? "Đang trả lời..." : truncateCaption(caption));
                svc.armProcessingWatchdogOnMain(activeId, SPEAKING_WATCHDOG_MS);
                return;
            }
            if (parsed == BubbleState.LISTENING) {
                svc.beginWakeSessionOnMain(activeId, "", svc.currentSessionLocked, "continue", true);
                return;
            }
            if (parsed == BubbleState.ERROR) {
                svc.cancelAllSessionTimersOnMain();
                svc.applyVisualStateOnMain(BubbleState.ERROR, caption.isEmpty() ? "Không thể xử lý lúc này" : truncateCaption(caption));
                svc.scheduleAutoDismissOnMain(activeId, ERROR_DISPLAY_MS);
            }
        });
    }

    public static void onNativeAssistantTtsStateChanged(boolean speaking, String textSnippet) {
        FloatingBubbleService svc = activeService;
        if (svc == null || svc.mainHandler == null) return;
        svc.mainHandler.post(() -> {
            long activeId = currentSessionId;
            if (activeId <= 0L || !overlayAttached) return;
            if (speaking) {
                if (currentState == BubbleState.THINKING || currentState == BubbleState.SPEAKING) {
                    svc.cancelAutoDismissOnMain();
                    String label = (textSnippet != null && !textSnippet.trim().isEmpty())
                        ? truncateCaption(textSnippet.trim())
                        : "Đang trả lời...";
                    svc.applyVisualStateOnMain(BubbleState.SPEAKING, label);
                    svc.armProcessingWatchdogOnMain(activeId, SPEAKING_WATCHDOG_MS);
                }
            } else {
                if (currentState == BubbleState.SPEAKING && !nativeOwnedSpeechForSession) {
                    svc.scheduleAutoDismissOnMain(activeId, POST_SPEECH_LINGER_MS);
                }
            }
        });
    }

    public static void dismissSession(Context context, long sessionId) {
        FloatingBubbleService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> svc.finishAndHideSessionOnMain(sessionId, true));
            return;
        }
        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        overlayAttached = false;
        AiForegroundService.syncWakePauseFromSavedState();
        if (context != null) {
            try {
                context.getApplicationContext().stopService(new Intent(context.getApplicationContext(), FloatingBubbleService.class));
            } catch (Exception ignored) {
            }
        }
    }

    private static BubbleState parseState(String raw) {
        if (raw == null) return BubbleState.IDLE;
        String lower = raw.trim().toLowerCase(Locale.ROOT);
        if ("listening".equals(lower)) return BubbleState.LISTENING;
        if ("thinking".equals(lower) || "processing".equals(lower)) return BubbleState.THINKING;
        if ("speaking".equals(lower) || "replying".equals(lower)) return BubbleState.SPEAKING;
        if ("error".equals(lower)) return BubbleState.ERROR;
        return BubbleState.IDLE;
    }

    private static String truncateCaption(String text) {
        if (text == null) return "";
        String clean = text.replaceAll("\\s+", " ").trim();
        return clean.length() > 78 ? clean.substring(0, 75) + "..." : clean;
    }

    // -------------------------------------------------------------------------
    // Service Lifecycle
    // -------------------------------------------------------------------------

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        mainHandler = new Handler(Looper.getMainLooper());
        try {
            windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        } catch (Exception ignored) {
        }
        screenPowerReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (intent == null) return;
                String action = intent.getAction();
                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    if (orbView != null) orbView.stopAnimationLoop();
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    if (overlayAttached && orbView != null) orbView.startAnimationLoop();
                }
            }
        };
        try {
            IntentFilter powerFilter = new IntentFilter();
            powerFilter.addAction(Intent.ACTION_SCREEN_OFF);
            powerFilter.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(screenPowerReceiver, powerFilter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenPowerReceiver, powerFilter);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not register screen power receiver: " + e.getMessage());
            screenPowerReceiver = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        activeService = this;
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_START_WAKE_SESSION.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            if (sid <= 0L) {
                sid = sessionCounter.incrementAndGet();
            }
            final long finalSid = sid;
            final String remainder = intent.getStringExtra(EXTRA_REMAINDER);
            final boolean isLocked = intent.getBooleanExtra(EXTRA_IS_LOCKED, false);
            final String trigger = intent.getStringExtra(EXTRA_TRIGGER);
            final boolean startListening = intent.getBooleanExtra(EXTRA_START_LISTENING, true);
            mainHandler.post(() -> beginWakeSessionOnMain(
                finalSid,
                remainder != null ? remainder.trim() : "",
                isLocked,
                trigger != null ? trigger : "wake_word",
                startListening
            ));
        } else if (ACTION_UPDATE_STATE.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            String st = intent.getStringExtra(EXTRA_STATE);
            String txt = intent.getStringExtra(EXTRA_TEXT);
            updateStateFromJs(sid, st, txt);
        } else if (ACTION_DISMISS.equals(action)) {
            long sid = intent.getLongExtra(EXTRA_SESSION_ID, 0L);
            mainHandler.post(() -> finishAndHideSessionOnMain(sid, true));
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (hideAnimator != null) {
            try { hideAnimator.cancel(); } catch (Exception ignored) { }
            hideAnimator = null;
        }
        if (screenPowerReceiver != null) {
            try { unregisterReceiver(screenPowerReceiver); } catch (Exception ignored) { }
            screenPowerReceiver = null;
        }
        cancelAllSessionTimersOnMain();
        cancelResumeWakeTimerOnMain();
        AudioCoordinator.getInstance(this).stopBackgroundCommandRecognition();
        removeOverlayImmediatelyOnMain();
        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        overlayAttached = false;
        ViLuongBridgePlugin.emitFloatingBubbleState(0L, "idle", "");
        activeService = null;
        AiForegroundService.syncWakePauseFromSavedState();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // -------------------------------------------------------------------------
    // Core Wake Session State Machine (Main Thread Only)
    // -------------------------------------------------------------------------

    private void beginWakeSessionOnMain(
        long sessionId,
        String remainder,
        boolean isLocked,
        String triggerSource,
        boolean startListening
    ) {
        // Ignore superseded wake requests
        if (sessionId < currentSessionId) {
            return;
        }

        // Cancel any previous session's timers, hide animation, and background mic cleanly
        cancelAllSessionTimersOnMain();
        cancelResumeWakeTimerOnMain();
        if (hideAnimator != null) {
            hideAnimator.cancel();
            hideAnimator = null;
        }

        currentSessionId = sessionId;
        currentSessionLocked = isLocked;
        currentTriggerSource = triggerSource;
        speechDetectedInSession = false;
        sessionAcknowledgedByJs = false;
        nativeOwnedSpeechForSession = false;

        AiForegroundService.setWakeListenerPaused(true);

        boolean hasOverlay = canDrawOverlaySafely(this);
        if (!hasOverlay) {
            Log.w(TAG, "Overlay permission not granted; posting safe tap-to-open wake notification.");
            postWakeTapNotification(
                this,
                remainder,
                "Chưa cấp quyền bong bóng nổi. Chạm để mở Trợ lý Vĩ Lương."
            );
            ViLuongBridgePlugin.emitFloatingBubbleState(sessionId, "overlay_permission_required", "Chưa cấp quyền hiển thị trên ứng dụng khác");
            if (!remainder.isEmpty()) {
                dispatchTranscriptOnMain(sessionId, remainder);
                return;
            }
            // If app is not showing over lock screen, release wake listener cleanly so it doesn't stay stuck paused
            if (!isLocked) {
                currentSessionId = 0L;
                currentState = BubbleState.IDLE;
                scheduleResumeWakeOnMain();
            }
            return;
        }

        ensureOverlayAttachedOnMain();
        if (!overlayAttached) {
            postWakeTapNotification(this, remainder, "Chạm để gọi Trợ lý Vĩ Lương");
            currentSessionId = 0L;
            currentState = BubbleState.IDLE;
            scheduleResumeWakeOnMain();
            return;
        }

        // Immediate inline command captured right after the wake phrase (e.g. "OK trợ lý mấy giờ rồi")
        if (!remainder.isEmpty()) {
            if (AiForegroundService.isEndConversationCommand(remainder)) {
                applyVisualStateOnMain(BubbleState.IDLE, "Đã đóng trợ lý");
                scheduleAutoDismissOnMain(sessionId, 600L);
                return;
            }
            dispatchTranscriptOnMain(sessionId, remainder);
            return;
        }

        if (!startListening) {
            applyVisualStateOnMain(BubbleState.IDLE, "Chạm để nói lệnh...");
            scheduleAutoDismissOnMain(sessionId, clampSilenceTimeout(AiForegroundService.bubbleSilenceTimeoutMs));
            return;
        }

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            applyVisualStateOnMain(BubbleState.ERROR, "Chưa cấp quyền micro");
            scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
            return;
        }

        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            applyVisualStateOnMain(BubbleState.ERROR, "Máy chưa có dịch vụ nhận giọng nói");
            scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
            return;
        }

        applyVisualStateOnMain(BubbleState.LISTENING, "Đang nghe anh nói...");
        long silenceTimeoutMs = clampSilenceTimeout(AiForegroundService.bubbleSilenceTimeoutMs);
        armSilenceTimeoutOnMain(sessionId, silenceTimeoutMs);

        AudioCoordinator.getInstance(this).startBackgroundCommandRecognition(new AudioCoordinator.CommandSpeechCallback() {
            @Override
            public void onReady() {
                if (currentSessionId != sessionId) return;
                applyVisualStateOnMain(BubbleState.LISTENING, "Đang nghe lệnh...");
            }

            @Override
            public void onBeginningOfSpeech() {
                if (currentSessionId != sessionId) return;
                speechDetectedInSession = true;
                // User is speaking: replace initial 6-8s silence timeout with generous active-speech safety cap
                armSilenceTimeoutOnMain(sessionId, ACTIVE_SPEECH_MAX_MS);
            }

            @Override
            public void onRmsChanged(float rmsdB) {
                if (currentSessionId != sessionId || orbView == null) return;
                float normalized = Math.max(0f, Math.min(1f, (rmsdB + 2f) / 12f));
                orbView.setAudioLevel(normalized);
            }

            @Override
            public void onPartial(String text) {
                if (currentSessionId != sessionId) return;
                String clean = text != null ? text.trim() : "";
                if (!clean.isEmpty()) {
                    speechDetectedInSession = true;
                    armSilenceTimeoutOnMain(sessionId, ACTIVE_SPEECH_MAX_MS);
                    applyVisualStateOnMain(
                        BubbleState.LISTENING,
                        currentSessionLocked ? "Đang nghe..." : truncateCaption(clean)
                    );
                }
            }

            @Override
            public void onResult(String text) {
                if (currentSessionId != sessionId) return;
                cancelSilenceTimeoutOnMain();
                if (orbView != null) orbView.setAudioLevel(0f);

                String raw = text != null ? text.trim() : "";
                String stripped = AiForegroundService.extractAfterWakeWord(raw);
                String command = !stripped.isEmpty() ? stripped : raw;

                if (command.isEmpty()) {
                    finishAndHideSessionOnMain(sessionId, true);
                    return;
                }
                if (AiForegroundService.isEndConversationCommand(raw) || AiForegroundService.isEndConversationCommand(command)) {
                    applyVisualStateOnMain(BubbleState.IDLE, "Đã đóng trợ lý");
                    scheduleAutoDismissOnMain(sessionId, 550L);
                    return;
                }
                dispatchTranscriptOnMain(sessionId, command);
            }

            @Override
            public void onError(int errorCode) {
                if (currentSessionId != sessionId) return;
                cancelSilenceTimeoutOnMain();
                if (orbView != null) orbView.setAudioLevel(0f);

                // No speech / timeout -> hide cleanly without lingering
                if (errorCode == SpeechRecognizer.ERROR_NO_MATCH
                    || errorCode == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    finishAndHideSessionOnMain(sessionId, true);
                    return;
                }

                String errMsg = mapSpeechErrorToVietnamese(errorCode);
                applyVisualStateOnMain(BubbleState.ERROR, errMsg);
                scheduleAutoDismissOnMain(sessionId, ERROR_DISPLAY_MS);
            }

            @Override
            public void onEnded() {
                // Result/error already transitioned state
            }
        });
    }

    private void dispatchTranscriptOnMain(long sessionId, String command) {
        if (currentSessionId != sessionId) return;
        cancelSilenceTimeoutOnMain();
        cancelAutoDismissOnMain();

        String shownText = currentSessionLocked ? "Đang xử lý câu lệnh..." : truncateCaption(command);
        applyVisualStateOnMain(BubbleState.THINKING, shownText);
        armProcessingWatchdogOnMain(sessionId, PROCESSING_WATCHDOG_MS);

        boolean isLockedNow = isDeviceLocked();
        currentSessionLocked = isLockedNow;

        // Always route to the live WebView AI engine when available (handles Gemini, orders, maps, media, history)
        boolean dispatchedToLiveBridge = ViLuongBridgePlugin.emitNativeVoiceCommand(
            sessionId,
            command,
            isLockedNow,
            currentTriggerSource
        );

        cancelBridgeAckTimerOnMain();
        bridgeAckTimeoutRunnable = () -> {
            if (currentSessionId != sessionId || sessionAcknowledgedByJs) return;

            // 1. Offline time/date fast answer
            String offlineReply = tryInstantLocalTimeDateAnswer(command);
            if (offlineReply != null) {
                speakNativeBubbleReplyOnMain(sessionId, offlineReply);
                return;
            }

            // 2. Native immediate actions (Phone calls & Music playback) even when WebView is paused/killed
            if (tryExecuteNativeVoiceActionOnMain(sessionId, command, isLockedNow)) {
                return;
            }

            // 3. If WebView was not alive or suspended, attempt launching MainActivity with the pending command
            if (!dispatchedToLiveBridge || !ViLuongBridgePlugin.isWebViewBridgeAlive()) {
                boolean launched = tryLaunchMainActivityForPendingCommand(sessionId, command, isLockedNow);
                if (launched) {
                    bridgeAckTimeoutRunnable = () -> {
                        if (currentSessionId != sessionId || sessionAcknowledgedByJs) return;
                        handleUnreachableWebViewFallbackOnMain(sessionId, command);
                    };
                    mainHandler.postDelayed(bridgeAckTimeoutRunnable, BRIDGE_COLD_BOOT_WAIT_MS);
                    return;
                }
            }

            handleUnreachableWebViewFallbackOnMain(sessionId, command);
        };
        mainHandler.postDelayed(bridgeAckTimeoutRunnable, BRIDGE_ACK_TIMEOUT_MS);
    }

    private boolean tryExecuteNativeVoiceActionOnMain(long sessionId, String command, boolean isLockedNow) {
        if (command == null || command.trim().isEmpty()) return false;
        String trimmed = command.trim();
        String norm = Normalizer.normalize(trimmed, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .replaceAll("\\s+", " ")
            .trim();

        // Exclude informational queries about music/calls
        if (norm.startsWith("tim ") && !norm.contains("mo ")) {
            // Let "mở nhạc" work, not pure search questions
        }

        // Basic device controls can run natively even when the WebView is paused
        // or was not recreated from the lock-screen wake flow.
        String deviceReply = ViLuongBridgePlugin.tryExecuteNativeLockSafeDeviceCommand(
            getApplicationContext(), trimmed
        );
        if (deviceReply != null) {
            speakNativeBubbleReplyOnMain(sessionId, deviceReply);
            return true;
        }

        // Check CALL intent: "gọi điện cho...", "gọi cho...", "gọi số...", "gọi tới..."
        Pattern callPattern = Pattern.compile(
            "^(?:hay\\s+)?(?:goi\\s+dien|goi\\s+ngay|goi)\\s*(?:thoai\\s*)?(?:cho|toi|den|so)?\\s+(.+)$",
            Pattern.CASE_INSENSITIVE
        );
        Matcher callMatcher = callPattern.matcher(norm);
        if (callMatcher.find()) {
            String rawTarget = trimmed.replaceFirst(
                "(?i)^(?:hãy\\s+)?(?:gọi\\s+điện|gọi\\s+ngay|gọi)\\s*(?:thoại\\s*)?(?:cho|tới|đến|số)?\\s+",
                ""
            ).replaceAll("(?i)\\b(?:giúp\\s+tôi|cho\\s+tôi|nhé|nha|đi)\\b", "").trim();
            String normTarget = callMatcher.group(1) != null ? callMatcher.group(1).trim() : "";
            if (!rawTarget.isEmpty() && !normTarget.contains("tro ly") && !normTarget.contains("vi luong")) {
                if (isLockedNow) {
                    speakNativeBubbleReplyOnMain(sessionId, "Để thực hiện cuộc gọi, anh mở khóa màn hình trước giúp em nhé.");
                    return true;
                }
                cancelBridgeAckTimerOnMain();
                armProcessingWatchdogOnMain(sessionId, PROCESSING_WATCHDOG_MS);
                applyVisualStateOnMain(BubbleState.THINKING, truncateCaption("Đang tìm " + rawTarget + "..."));
                final Context appCtx = getApplicationContext();
                ACTION_EXECUTOR.execute(() -> {
                    ViLuongBridgePlugin.ContactLookupResult res =
                        ViLuongBridgePlugin.findBestContactPhone(appCtx, rawTarget, "");
                    boolean dialed = res.found && ViLuongBridgePlugin.dialPhoneNumberInternal(appCtx, res.phone);
                    final String reply;
                    if (dialed) {
                        String display = !res.name.isEmpty() ? res.name : res.phone;
                        reply = "Đang gọi cho " + display + ".";
                    } else if (!res.hasPermission) {
                        reply = "Ứng dụng chưa được cấp quyền Danh bạ hoặc Gọi điện để thực hiện cuộc gọi.";
                    } else {
                        reply = "Chưa tìm thấy số của " + rawTarget + " trong danh bạ.";
                    }
                    if (mainHandler != null) {
                        mainHandler.post(() -> speakNativeBubbleReplyOnMain(sessionId, reply));
                    }
                });
                return true;
            }
        }

        // Check MUSIC intent: "mở nhạc...", "nghe nhạc...", "mở bài...", "phát bài...", "bật nhạc...", "mở youtube..."
        boolean isMusicIntent =
            norm.startsWith("mo nhac") || norm.startsWith("nghe nhac") || norm.startsWith("phat nhac") || norm.startsWith("bat nhac")
            || norm.startsWith("mo bai") || norm.startsWith("nghe bai") || norm.startsWith("phat bai") || norm.startsWith("bat bai")
            || norm.startsWith("mo ca khuc") || norm.startsWith("nghe ca khuc") || norm.startsWith("phat ca khuc")
            || norm.startsWith("mo youtube") || norm.startsWith("bat youtube")
            || norm.contains(" mo nhac ") || norm.contains(" mo bai ") || norm.contains(" nghe nhac ") || norm.contains(" phat nhac ");
        if (isMusicIntent) {
            if (isLockedNow) {
                speakNativeBubbleReplyOnMain(sessionId, "Để mở nhạc, anh mở khóa màn hình trước giúp em nhé.");
                return true;
            }
            cancelBridgeAckTimerOnMain();
            armProcessingWatchdogOnMain(sessionId, PROCESSING_WATCHDOG_MS);
            applyVisualStateOnMain(BubbleState.THINKING, "Đang mở trình phát nhạc...");
            final Context appCtx = getApplicationContext();
            ACTION_EXECUTOR.execute(() -> {
                ViLuongBridgePlugin.MusicLaunchResult res =
                    ViLuongBridgePlugin.launchMusicPlaybackNative(appCtx, trimmed);
                final String reply = res.opened
                    ? ("Đang mở " + (!res.title.isEmpty() ? res.title : "nhạc theo yêu cầu") + ".")
                    : "Chưa mở được trình phát nhạc cho yêu cầu này.";
                if (mainHandler != null) {
                    mainHandler.post(() -> speakNativeBubbleReplyOnMain(sessionId, reply));
                }
            });
            return true;
        }

        return false;
    }

    private void handleUnreachableWebViewFallbackOnMain(long sessionId, String command) {
        if (currentSessionId != sessionId) return;
        String msg = "Ứng dụng đang bị hệ thống tạm dừng nền. Anh chạm vào thông báo để mở trợ lý xử lý lệnh này.";
        postWakeTapNotification(this, command, "Chạm để trả lời: " + truncateCaption(command));
        speakNativeBubbleReplyOnMain(sessionId, msg);
    }

    private void speakNativeBubbleReplyOnMain(long sessionId, String replyText) {
        if (currentSessionId != sessionId) return;
        cancelBridgeAckTimerOnMain();
        nativeOwnedSpeechForSession = true;
        applyVisualStateOnMain(BubbleState.SPEAKING, truncateCaption(replyText));
        armProcessingWatchdogOnMain(sessionId, SPEAKING_WATCHDOG_MS);
        AudioCoordinator.getInstance(this).enqueueAssistantSpeech(replyText, true, () -> {
            if (mainHandler != null) {
                mainHandler.post(() -> {
                    nativeOwnedSpeechForSession = false;
                    if (currentSessionId == sessionId) {
                        scheduleAutoDismissOnMain(sessionId, POST_SPEECH_LINGER_MS);
                    }
                });
            }
        });
    }

    private boolean tryLaunchMainActivityForPendingCommand(long sessionId, String command, boolean isLocked) {
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            intent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, false);
            intent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, true);
            intent.putExtra(MainActivity.EXTRA_PENDING_VOICE_COMMAND, command);
            intent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
            intent.putExtra(MainActivity.EXTRA_ASSISTANT_TRIGGER, currentTriggerSource);
            intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(intent);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Background activity launch restricted by Android: " + e.getMessage());
            return false;
        }
    }

    private String tryInstantLocalTimeDateAnswer(String transcript) {
        if (transcript == null) return null;
        String norm = Normalizer.normalize(transcript, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
        if (norm.contains("may gio") || norm.equals("bay gio la may gio") || norm.contains("gio hien tai")) {
            SimpleDateFormat sdf = new SimpleDateFormat("HH 'giờ' mm 'phút'", new Locale("vi", "VN"));
            return "Bây giờ là " + sdf.format(new Date()) + " anh nhé.";
        }
        if (norm.contains("hom nay ngay may") || norm.contains("hom nay thu may") || norm.equals("ngay hom nay")) {
            SimpleDateFormat sdf = new SimpleDateFormat("EEEE, 'ngày' dd 'tháng' MM 'năm' yyyy", new Locale("vi", "VN"));
            return "Hôm nay là " + sdf.format(new Date()) + " anh nhé.";
        }
        return null;
    }

    private String mapSpeechErrorToVietnamese(int errorCode) {
        switch (errorCode) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "Chưa cấp quyền micro";
            case SpeechRecognizer.ERROR_AUDIO:
                return "Không thu được âm thanh micro";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                return "Micro đang bận, thử gọi lại";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "Lỗi mạng khi nhận giọng nói";
            case SpeechRecognizer.ERROR_SERVER:
                return "Dịch vụ giọng nói tạm lỗi";
            default:
                return "Không bật được micro (mã " + errorCode + ")";
        }
    }

    // -------------------------------------------------------------------------
    // Per-Session Timers & Safe Dismissal (Zero Stale Callback Leaks)
    // -------------------------------------------------------------------------

    private void armSilenceTimeoutOnMain(long sessionId, long delayMs) {
        cancelSilenceTimeoutOnMain();
        silenceTimeoutRunnable = () -> {
            if (currentSessionId != sessionId) return;
            if (currentState != BubbleState.LISTENING) return;
            Log.d(TAG, "Silence timeout (" + delayMs + "ms) reached for session " + sessionId);
            AudioCoordinator.getInstance(FloatingBubbleService.this).stopBackgroundCommandRecognition();
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(silenceTimeoutRunnable, delayMs);
    }

    private void armProcessingWatchdogOnMain(long sessionId, long delayMs) {
        cancelProcessingWatchdogOnMain();
        processingWatchdogRunnable = () -> {
            if (currentSessionId != sessionId) return;
            Log.w(TAG, "Watchdog expired for session " + sessionId + " in state " + currentState);
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(processingWatchdogRunnable, delayMs);
    }

    private void scheduleAutoDismissOnMain(long sessionId, long delayMs) {
        cancelAutoDismissOnMain();
        autoDismissRunnable = () -> {
            if (currentSessionId != sessionId) return;
            finishAndHideSessionOnMain(sessionId, true);
        };
        mainHandler.postDelayed(autoDismissRunnable, delayMs);
    }

    private void cancelSilenceTimeoutOnMain() {
        if (silenceTimeoutRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(silenceTimeoutRunnable);
            silenceTimeoutRunnable = null;
        }
    }

    private void cancelProcessingWatchdogOnMain() {
        if (processingWatchdogRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(processingWatchdogRunnable);
            processingWatchdogRunnable = null;
        }
    }

    private void cancelBridgeAckTimerOnMain() {
        if (bridgeAckTimeoutRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(bridgeAckTimeoutRunnable);
            bridgeAckTimeoutRunnable = null;
        }
    }

    private void cancelAutoDismissOnMain() {
        if (autoDismissRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(autoDismissRunnable);
            autoDismissRunnable = null;
        }
    }

    private void cancelResumeWakeTimerOnMain() {
        if (resumeWakeRunnable != null && mainHandler != null) {
            mainHandler.removeCallbacks(resumeWakeRunnable);
            resumeWakeRunnable = null;
        }
    }

    private void cancelAllSessionTimersOnMain() {
        cancelSilenceTimeoutOnMain();
        cancelProcessingWatchdogOnMain();
        cancelBridgeAckTimerOnMain();
        cancelAutoDismissOnMain();
    }

    private void finishAndHideSessionOnMain(long sessionId, boolean resumeWakeListener) {
        // Ignore stale dismissal targeting an older session (sessionId <= 0 forces immediate dismiss)
        if (sessionId > 0L && currentSessionId != sessionId) {
            return;
        }
        final long closingSessionId = currentSessionId;
        cancelAllSessionTimersOnMain();
        AudioCoordinator.getInstance(this).stopBackgroundCommandRecognition();

        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        currentCaption = "";
        speechDetectedInSession = false;
        sessionAcknowledgedByJs = false;
        nativeOwnedSpeechForSession = false;

        if (rootLayout != null && overlayAttached) {
            if (hideAnimator != null) {
                hideAnimator.cancel();
            }
            final View target = rootLayout;
            hideAnimator = ValueAnimator.ofFloat(1f, 0f);
            hideAnimator.setDuration(220L);
            hideAnimator.setInterpolator(new AccelerateInterpolator());
            hideAnimator.addUpdateListener(anim -> {
                float v = (float) anim.getAnimatedValue();
                target.setAlpha(v);
                float scale = 0.28f + 0.72f * v;
                target.setScaleX(scale);
                target.setScaleY(scale);
            });
            hideAnimator.addListener(new AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(Animator animation) {
                    hideAnimator = null;
                    // Only remove if no newer wake session started during the 220ms fade-out
                    if (currentSessionId == 0L && rootLayout == target) {
                        removeOverlayImmediatelyOnMain();
                        // Tell WebView only after the native window is gone; otherwise its
                        // React bubble appears during the native fade and both overlap.
                        ViLuongBridgePlugin.emitFloatingBubbleState(closingSessionId, "idle", "");
                    }
                }
            });
            hideAnimator.start();
        } else {
            removeOverlayImmediatelyOnMain();
            ViLuongBridgePlugin.emitFloatingBubbleState(closingSessionId, "idle", "");
        }

        if (resumeWakeListener) {
            scheduleResumeWakeOnMain();
        }
    }

    private void scheduleResumeWakeOnMain() {
        cancelResumeWakeTimerOnMain();
        resumeWakeRunnable = () -> {
            if (currentSessionId == 0L) {
                AiForegroundService.syncWakePauseFromSavedState();
            }
        };
        mainHandler.postDelayed(resumeWakeRunnable, WAKE_RESUME_COOLDOWN_MS);
    }

    private void applyVisualStateOnMain(BubbleState state, String caption) {
        currentState = state;
        currentCaption = caption != null ? caption : "";
        if (orbView != null) {
            orbView.setBubbleState(state);
        }
        if (stopListeningView != null) {
            stopListeningView.setVisibility(state == BubbleState.LISTENING ? View.VISIBLE : View.GONE);
        }
        if (captionView != null) {
            if (currentCaption.isEmpty()) {
                captionView.setVisibility(View.GONE);
            } else {
                captionView.setText(currentCaption);
                captionView.setVisibility(View.VISIBLE);
                int borderColor;
                if (state == BubbleState.ERROR) {
                    borderColor = Color.argb(210, 248, 113, 113);
                } else if (state == BubbleState.THINKING) {
                    borderColor = Color.argb(210, 167, 139, 250);
                } else if (state == BubbleState.SPEAKING) {
                    borderColor = Color.argb(210, 45, 212, 191);
                } else {
                    borderColor = Color.argb(210, 56, 189, 248);
                }
                GradientDrawable bg = new GradientDrawable(
                    GradientDrawable.Orientation.LEFT_RIGHT,
                    new int[]{Color.argb(228, 15, 23, 42), Color.argb(222, 30, 41, 59)}
                );
                bg.setCornerRadius(dp(18));
                bg.setStroke(dp(1), borderColor);
                captionView.setBackground(bg);
            }
        }
        if (overlayAttached && rootLayout != null && windowManager != null && layoutParams != null) {
            try {
                windowManager.updateViewLayout(rootLayout, layoutParams);
            } catch (Exception ignored) {
            }
        }
        String eventState = state == BubbleState.IDLE && overlayAttached
            ? "standby"
            : state.name().toLowerCase(Locale.ROOT);
        ViLuongBridgePlugin.emitFloatingBubbleState(currentSessionId, eventState, currentCaption);
    }

    /**
     * Stops only the current command-capture window. The one native orb remains
     * visible in standby so the user can still close it or wait for the next wake word.
     */
    private void stopListeningKeepBubbleOnMain() {
        if (currentState != BubbleState.LISTENING) return;
        cancelAllSessionTimersOnMain();
        AudioCoordinator.getInstance(this).stopBackgroundCommandRecognition();
        currentSessionId = 0L;
        currentState = BubbleState.IDLE;
        speechDetectedInSession = false;
        sessionAcknowledgedByJs = false;
        nativeOwnedSpeechForSession = false;
        applyVisualStateOnMain(BubbleState.IDLE, "Đang chờ OK Trợ lý");
        scheduleResumeWakeOnMain();
    }

    // -------------------------------------------------------------------------
    // Overlay View Construction (Compact Liquid Glass 3D Orb + Caption Pill)
    // -------------------------------------------------------------------------

    @SuppressLint("ClickableViewAccessibility")
    private void ensureOverlayAttachedOnMain() {
        if (windowManager == null) return;
        if (!canDrawOverlaySafely(this)) return;

        if (overlayAttached && rootLayout != null) {
            rootLayout.setAlpha(1f);
            rootLayout.setScaleX(1f);
            rootLayout.setScaleY(1f);
            if (orbView != null) orbView.startAnimationLoop();
            return;
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setClipChildren(false);
        root.setClipToPadding(false);
        root.setPadding(dp(4), dp(4), dp(4), dp(4));

        int orbContainerSize = dp(100);
        FrameLayout orbWrapper = new FrameLayout(this);
        orbWrapper.setClipChildren(false);
        orbWrapper.setClipToPadding(false);

        LiquidGlassBubbleView orb = new LiquidGlassBubbleView(this);
        FrameLayout.LayoutParams orbLp = new FrameLayout.LayoutParams(orbContainerSize, orbContainerSize);
        orbLp.gravity = Gravity.CENTER;
        orbWrapper.addView(orb, orbLp);

        int closeSize = dp(28);
        GradientDrawable closeBg = new GradientDrawable();
        closeBg.setShape(GradientDrawable.OVAL);
        closeBg.setColor(Color.argb(235, 15, 23, 42));
        closeBg.setStroke(dp(1), Color.argb(220, 226, 232, 240));

        TextView closeBtn = new TextView(this);
        closeBtn.setText("×");
        closeBtn.setContentDescription("Đóng bong bóng Trợ lý");
        closeBtn.setTextColor(Color.WHITE);
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        closeBtn.setTypeface(Typeface.DEFAULT_BOLD);
        closeBtn.setGravity(Gravity.CENTER);
        closeBtn.setBackground(closeBg);
        closeBtn.setElevation(dp(10));
        closeBtn.setClickable(true);
        closeBtn.setFocusable(false);
        closeBtn.setOnClickListener(v -> finishAndHideSessionOnMain(0L, true));

        FrameLayout.LayoutParams closeLp = new FrameLayout.LayoutParams(closeSize, closeSize);
        closeLp.gravity = Gravity.TOP | Gravity.END;
        closeLp.topMargin = 0;
        closeLp.rightMargin = 0;
        orbWrapper.addView(closeBtn, closeLp);
        closeBtn.bringToFront();

        root.addView(orbWrapper, new LinearLayout.LayoutParams(orbContainerSize, orbContainerSize));

        TextView caption = new TextView(this);
        caption.setTextColor(Color.parseColor("#F8FAFC"));
        caption.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        caption.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        caption.setMaxLines(2);
        caption.setEllipsize(TextUtils.TruncateAt.END);
        caption.setMaxWidth(dp(160));
        caption.setPadding(dp(12), dp(8), dp(12), dp(8));
        caption.setElevation(dp(6));
        caption.setContentDescription("Mở tab Trợ lý");
        caption.setOnClickListener(v -> {
            // Tapping the caption pill opens the main assistant UI smoothly
            try {
                Intent open = new Intent(this, MainActivity.class);
                open.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, isDeviceLocked());
                open.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, isSessionActive());
                open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(open);
            } catch (Exception ignored) {
            }
        });

        LinearLayout.LayoutParams capLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        capLp.leftMargin = dp(6);
        root.addView(caption, capLp);

        TextView stopListeningBtn = new TextView(this);
        stopListeningBtn.setText("Dừng nghe");
        stopListeningBtn.setTextColor(Color.WHITE);
        stopListeningBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        stopListeningBtn.setTypeface(Typeface.DEFAULT_BOLD);
        stopListeningBtn.setGravity(Gravity.CENTER);
        stopListeningBtn.setPadding(dp(7), dp(7), dp(7), dp(7));
        GradientDrawable stopBg = new GradientDrawable();
        stopBg.setShape(GradientDrawable.RECTANGLE);
        stopBg.setCornerRadius(dp(18));
        stopBg.setColor(Color.argb(225, 88, 28, 135));
        stopBg.setStroke(dp(1), Color.argb(235, 216, 180, 254));
        stopListeningBtn.setBackground(stopBg);
        stopListeningBtn.setContentDescription("Dừng nghe trợ lý");
        stopListeningBtn.setVisibility(View.GONE);
        stopListeningBtn.setOnClickListener(v -> stopListeningKeepBubbleOnMain());
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, dp(34));
        stopLp.leftMargin = dp(5);
        root.addView(stopListeningBtn, stopLp);

        int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;

        @SuppressWarnings("deprecation")
        // Keep the overlay compact and touchable without forcing the display awake.
        // FLAG_NOT_TOUCH_MODAL lets taps outside the bubble reach the underlying app/lock UI.
        int flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
            | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED;

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayType,
            flags,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;

        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int defaultX = dp(14);
        int defaultY = Math.max(dp(90), dm.heightPixels / 5);
        params.x = clampX(prefs.getInt(KEY_POS_X, defaultX), dm.widthPixels, orbContainerSize);
        params.y = clampY(prefs.getInt(KEY_POS_Y, defaultY), dm.heightPixels, orbContainerSize);

        orb.setOnTouchListener(new View.OnTouchListener() {
            private int initX;
            private int initY;
            private float downRawX;
            private float downRawY;
            private boolean dragged;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        initX = params.x;
                        initY = params.y;
                        downRawX = event.getRawX();
                        downRawY = event.getRawY();
                        dragged = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(event.getRawX() - downRawX);
                        int dy = Math.round(event.getRawY() - downRawY);
                        if (Math.hypot(dx, dy) > 10) {
                            dragged = true;
                        }
                        if (dragged && overlayAttached && rootLayout != null && windowManager != null) {
                            DisplayMetrics curDm = getResources().getDisplayMetrics();
                            params.x = clampX(initX + dx, curDm.widthPixels, orbContainerSize);
                            params.y = clampY(initY + dy, curDm.heightPixels, orbContainerSize);
                            showTrashDropTargetOnMain(params.y > curDm.heightPixels - dp(170) || event.getRawY() > curDm.heightPixels - dp(140));
                            try {
                                windowManager.updateViewLayout(rootLayout, params);
                            } catch (Exception ignored) {
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (dragged && params.y > getResources().getDisplayMetrics().heightPixels - dp(170)) {
                            showTrashDropTargetOnMain(false);
                            finishAndHideSessionOnMain(0L, true);
                            return true;
                        }
                        showTrashDropTargetOnMain(false);
                        if (dragged) {
                            prefs.edit()
                                .putInt(KEY_POS_X, params.x)
                                .putInt(KEY_POS_Y, params.y)
                                .apply();
                        } else {
                            // The one orb is also the visible Dừng nghe control while a command is active.
                            if (currentState == BubbleState.LISTENING) {
                                stopListeningKeepBubbleOnMain();
                            } else {
                                long nextSid = sessionCounter.incrementAndGet();
                                beginWakeSessionOnMain(nextSid, "", isDeviceLocked(), "bubble_tap", true);
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_CANCEL:
                        showTrashDropTargetOnMain(false);
                        return true;
                    default:
                        return false;
                }
            }
        });

        try {
            root.setVisibility(hiddenForMediaFullscreen ? View.INVISIBLE : View.VISIBLE);
            root.setAlpha(0f);
            root.setScaleX(0.35f);
            root.setScaleY(0.35f);
            windowManager.addView(root, params);
            rootLayout = root;
            orbView = orb;
            captionView = caption;
            stopListeningView = stopListeningBtn;
            layoutParams = params;
            overlayAttached = true;
            orb.startAnimationLoop();
            root.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(260L)
                .setInterpolator(new OvershootInterpolator(1.15f))
                .start();
        } catch (Exception e) {
            Log.e(TAG, "Failed to add floating bubble overlay", e);
            orb.stopAnimationLoop();
            rootLayout = null;
            orbView = null;
            captionView = null;
            stopListeningView = null;
            layoutParams = null;
            overlayAttached = false;
        }
    }

    private void showTrashDropTargetOnMain(boolean show) {
        if (windowManager == null) return;
        if (show && !trashDropTargetAttached) {
            TextView target = new TextView(this);
            target.setText("🗑  Thả để ẩn bong bóng");
            target.setTextColor(Color.WHITE);
            target.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            target.setTypeface(Typeface.DEFAULT_BOLD);
            target.setGravity(Gravity.CENTER);
            target.setPadding(dp(20), dp(12), dp(20), dp(12));
            GradientDrawable bg = new GradientDrawable();
            bg.setShape(GradientDrawable.RECTANGLE);
            bg.setCornerRadius(dp(28));
            bg.setColor(Color.argb(235, 190, 24, 93));
            bg.setStroke(dp(1), Color.argb(230, 253, 164, 175));
            target.setBackground(bg);
            target.setElevation(dp(16));
            int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, dp(54), type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
            lp.y = dp(30);
            try { windowManager.addView(target, lp); trashDropTarget = target; trashDropTargetAttached = true; } catch (Exception ignored) { }
        } else if (!show && trashDropTargetAttached && trashDropTarget != null) {
            try { windowManager.removeView(trashDropTarget); } catch (Exception ignored) { }
            trashDropTarget = null; trashDropTargetAttached = false;
        }
    }

    private void removeOverlayImmediatelyOnMain() {
        if (orbView != null) {
            orbView.stopAnimationLoop();
        }
        if (rootLayout != null && windowManager != null) {
            try {
                rootLayout.animate().cancel();
                if (rootLayout.isAttachedToWindow()) {
                    windowManager.removeViewImmediate(rootLayout);
                }
            } catch (Exception ignored) {
            }
        }
        rootLayout = null;
        orbView = null;
        captionView = null;
        stopListeningView = null;
        layoutParams = null;
        overlayAttached = false;
    }

    private int clampX(int x, int screenW, int viewSize) {
        return Math.max(dp(4), Math.min(Math.max(dp(4), screenW - viewSize - dp(4)), x));
    }

    private int clampY(int y, int screenH, int viewSize) {
        return Math.max(dp(36), Math.min(Math.max(dp(36), screenH - viewSize - dp(48)), y));
    }

    private boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    public static void postWakeTapNotification(Context context, String remainder, String bodyText) {
        if (context == null) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    WAKE_ALERT_CHANNEL_ID,
                    "Kích hoạt Trợ lý Vĩ Lương",
                    NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("Hiển thị lối tắt chạm mở nhanh khi Android giới hạn bong bóng nổi hoặc mở từ nền.");
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }

            Intent wakeIntent = new Intent(context, MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, remainder == null || remainder.isEmpty());
            if (remainder != null && !remainder.isEmpty()) {
                wakeIntent.putExtra(MainActivity.EXTRA_PENDING_VOICE_COMMAND, remainder);
                wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, true);
            }
            wakeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);

            PendingIntent pi = PendingIntent.getActivity(
                context,
                4019,
                wakeIntent,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                    ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                    : PendingIntent.FLAG_UPDATE_CURRENT
            );

            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, WAKE_ALERT_CHANNEL_ID)
                : new Notification.Builder(context);

            Notification n = b
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Trợ lý Vĩ Lương đang sẵn sàng")
                .setContentText(bodyText != null ? bodyText : "Chạm để mở trợ lý giọng nói")
                .setAutoCancel(true)
                .setTimeoutAfter(9000L)
                .setContentIntent(pi)
                .build();

            nm.notify(WAKE_ALERT_NOTIFICATION_ID, n);
        } catch (Exception ignored) {
        }
    }

    // -------------------------------------------------------------------------
    // Custom Liquid Glass 3D Sphere View (Blue · Cyan/Teal · Violet)
    // -------------------------------------------------------------------------

    private static final class LiquidGlassBubbleView extends View {
        private final Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint spherePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint rimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint highlightPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint pedestalPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint pedestalRimPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint orbitPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint wavePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint notePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint lightningPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint logoPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final Bitmap logoBitmap;
        private final RectF sphereRect = new RectF();
        private final RectF pedestalRect = new RectF();
        private final RectF highlightRect = new RectF();
        private final Path lightningPath = new Path();
        private final Path sphereClipPath = new Path();
        private final int[] rainbow = new int[] {
            Color.rgb(255, 70, 115), Color.rgb(255, 147, 54), Color.rgb(255, 220, 65),
            Color.rgb(85, 235, 125), Color.rgb(40, 220, 235), Color.rgb(65, 135, 255),
            Color.rgb(190, 105, 255)
        };
        private ValueAnimator loopAnimator;
        private float phase = 0f;
        private float targetLevel = 0f;
        private float smoothLevel = 0f;
        private BubbleState state = BubbleState.IDLE;
        private long entranceAtMs = SystemClock.uptimeMillis();
        private long lastInvalidateAtMs = 0L;

        private float dp(float value) {
            return TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            );
        }

        LiquidGlassBubbleView(Context context) {
            super(context);
            Bitmap loaded = null;
            try (java.io.InputStream in = context.getAssets().open("viluong_assistant_mark.png")) {
                loaded = BitmapFactory.decodeStream(in);
            } catch (Exception e) {
                Log.w("FloatingBubbleService", "Assistant logo asset unavailable: " + e.getMessage());
            }
            logoBitmap = loaded;
            setLayerType(View.LAYER_TYPE_HARDWARE, null);
            rimPaint.setStyle(Paint.Style.STROKE);
            rimPaint.setStrokeWidth(dp(1.8f));
            rimPaint.setColor(Color.argb(235, 235, 248, 255));
            pedestalRimPaint.setStyle(Paint.Style.STROKE);
            pedestalRimPaint.setStrokeWidth(dp(1.5f));
            pedestalRimPaint.setColor(Color.argb(225, 216, 180, 254));
            orbitPaint.setStyle(Paint.Style.STROKE);
            orbitPaint.setStrokeWidth(dp(1.35f));
            orbitPaint.setStrokeCap(Paint.Cap.ROUND);
            wavePaint.setStyle(Paint.Style.STROKE);
            wavePaint.setStrokeCap(Paint.Cap.ROUND);
            notePaint.setTypeface(Typeface.create("sans-serif", Typeface.BOLD));
            notePaint.setTextAlign(Paint.Align.CENTER);
            lightningPaint.setStyle(Paint.Style.STROKE);
            lightningPaint.setStrokeCap(Paint.Cap.ROUND);
            lightningPaint.setStrokeJoin(Paint.Join.ROUND);
            logoPaint.setFilterBitmap(true);
        }

        void setBubbleState(BubbleState next) {
            this.state = next != null ? next : BubbleState.IDLE;
            if (this.state != BubbleState.LISTENING) this.targetLevel = 0f;
            if (loopAnimator != null) {
                loopAnimator.setDuration((this.state == BubbleState.LISTENING || this.state == BubbleState.SPEAKING) ? 5200L : 8200L);
            }
            setContentDescription(this.state == BubbleState.LISTENING
                ? "Trợ lý đang nghe. Chạm quả cầu để Dừng nghe."
                : "Bong bóng Trợ lý Vĩ Lương. Chạm để nói lệnh.");
            invalidate();
        }

        void setAudioLevel(float level01) {
            this.targetLevel = Math.max(0f, Math.min(1f, level01));
        }

        void startAnimationLoop() {
            if (loopAnimator != null && loopAnimator.isRunning()) return;
            if (entranceAtMs <= 0L) entranceAtMs = SystemClock.uptimeMillis();
            loopAnimator = ValueAnimator.ofFloat(0f, (float) (Math.PI * 2.0));
            loopAnimator.setDuration(state == BubbleState.LISTENING ? 5200L : 8200L);
            loopAnimator.setRepeatCount(ValueAnimator.INFINITE);
            loopAnimator.setInterpolator(new LinearInterpolator());
            loopAnimator.addUpdateListener(anim -> {
                phase = (float) anim.getAnimatedValue();
                smoothLevel += (targetLevel - smoothLevel) * 0.22f;
                long now = SystemClock.uptimeMillis();
                // Cap active animation to ~30 FPS and idle/standby to ~18 FPS.
                long minFrameIntervalMs = (state == BubbleState.LISTENING || state == BubbleState.SPEAKING) ? 33L : 56L;
                if (now - lastInvalidateAtMs >= minFrameIntervalMs) {
                    lastInvalidateAtMs = now;
                    invalidate();
                }
            });
            loopAnimator.start();
        }

        void stopAnimationLoop() {
            if (loopAnimator != null) {
                loopAnimator.cancel();
                loopAnimator = null;
            }
        }

        @Override
        protected void onAttachedToWindow() {
            super.onAttachedToWindow();
            entranceAtMs = SystemClock.uptimeMillis();
            if (getDisplay() == null || getDisplay().getState() == android.view.Display.STATE_ON) startAnimationLoop();
        }

        @Override
        protected void onDetachedFromWindow() {
            stopAnimationLoop();
            super.onDetachedFromWindow();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth(), h = getHeight();
            if (w <= 0f || h <= 0f) return;
            float cx = w * 0.5f;
            float cy = h * 0.405f;
            float r = Math.min(w * 0.345f, h * 0.345f);
            boolean active = state == BubbleState.LISTENING || state == BubbleState.SPEAKING;
            float idlePulse = 1f + 0.008f * (float) Math.sin(phase * 1.7f);
            float listenPulse = 1f + (0.012f + smoothLevel * 0.018f) * (0.5f + 0.5f * (float) Math.sin(phase * 3f));
            float radius = r * (state == BubbleState.LISTENING ? listenPulse : idlePulse);

            // Purple circuit pedestal below the transparent crystal.
            pedestalRect.set(cx - r * 1.08f, cy + r * 0.91f, cx + r * 1.08f, cy + r * 1.50f);
            pedestalPaint.setShader(new LinearGradient(
                0f, pedestalRect.top, 0f, pedestalRect.bottom,
                new int[]{Color.argb(235, 211, 170, 255), Color.argb(245, 109, 47, 207), Color.argb(250, 21, 15, 65)},
                new float[]{0f, 0.42f, 1f}, Shader.TileMode.CLAMP));
            pedestalPaint.setShadowLayer(dp(7), 0f, dp(2), Color.argb(190, 147, 51, 234));
            canvas.drawRoundRect(pedestalRect, dp(15), dp(15), pedestalPaint);
            pedestalPaint.clearShadowLayer();
            pedestalPaint.setShader(null);
            canvas.drawOval(cx - r * 1.07f, cy + r * 0.82f, cx + r * 1.07f, cy + r * 1.10f, pedestalRimPaint);
            canvas.drawOval(cx - r * 0.84f, cy + r * 0.99f, cx + r * 0.84f, cy + r * 1.19f, pedestalRimPaint);

            // Soft electric aura and crystal glass body.
            glowPaint.setShader(new RadialGradient(cx, cy, radius * 1.42f,
                new int[]{Color.argb(active ? 100 : 62, 125, 211, 252), Color.argb(36, 168, 85, 247), Color.TRANSPARENT},
                null, Shader.TileMode.CLAMP));
            canvas.drawCircle(cx, cy, radius * 1.42f, glowPaint);
            glowPaint.setShader(null);

            // Back half of the rainbow music bars travels behind the sphere.
            drawOrbitingWave(canvas, cx, cy, radius, false);

            sphereRect.set(cx - radius, cy - radius, cx + radius, cy + radius);
            spherePaint.setShader(new RadialGradient(cx - radius * 0.28f, cy - radius * 0.36f, radius * 1.55f,
                new int[]{Color.argb(42, 255, 255, 255), Color.argb(23, 125, 211, 252), Color.argb(37, 91, 33, 182), Color.argb(15, 15, 23, 42)},
                new float[]{0f, 0.42f, 0.78f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(cx, cy, radius, spherePaint);
            spherePaint.setShader(null);
            rimPaint.setStrokeWidth(dp(2.0f));
            rimPaint.setShadowLayer(dp(4), 0f, 0f, Color.argb(180, 125, 211, 252));
            canvas.drawCircle(cx, cy, radius - dp(1), rimPaint);
            rimPaint.clearShadowLayer();
            rimPaint.setStrokeWidth(dp(0.9f));
            rimPaint.setColor(Color.argb(125, 255, 255, 255));
            canvas.drawCircle(cx, cy, radius * 0.91f, rimPaint);
            rimPaint.setColor(Color.argb(235, 235, 248, 255));

            // Actual Vĩ Lương logo mark, clipped inside the glass ball.
            if (logoBitmap != null && !logoBitmap.isRecycled()) {
                canvas.save();
                sphereClipPath.reset();
                sphereClipPath.addCircle(cx, cy, radius * 0.79f, Path.Direction.CW);
                canvas.clipPath(sphereClipPath);
                RectF logoRect = new RectF(cx - radius * 0.73f, cy - radius * 0.72f, cx + radius * 0.73f, cy + radius * 0.51f);
                logoPaint.setAlpha(246);
                canvas.drawBitmap(logoBitmap, null, logoRect, logoPaint);
                canvas.restore();
            }

            // Rainbow audio ribbon/equalizer inside the lower glass hemisphere.
            int innerBars = 15;
            float totalWidth = radius * 1.52f;
            float innerY = cy + radius * 0.43f;
            float barW = Math.max(dp(1.2f), radius * 0.055f);
            float gap = (totalWidth - innerBars * barW) / (innerBars - 1);
            for (int i = 0; i < innerBars; i++) {
                float wave = 0.5f + 0.5f * (float) Math.sin(phase * (state == BubbleState.SPEAKING ? 5.1f : 3.8f) + i * 0.82f);
                float strength = state == BubbleState.LISTENING ? (0.12f + 0.42f * wave + 0.22f * smoothLevel)
                    : state == BubbleState.SPEAKING ? (0.14f + 0.52f * wave) : (0.08f + 0.18f * wave);
                float bh = radius * strength;
                wavePaint.setColor(rainbow[i % rainbow.length]);
                wavePaint.setStrokeWidth(barW);
                wavePaint.setShadowLayer(dp(2), 0f, 0f, rainbow[i % rainbow.length]);
                float x = cx - totalWidth * 0.5f + i * (barW + gap);
                canvas.drawLine(x, innerY - bh * 0.5f, x, innerY + bh * 0.5f, wavePaint);
            }
            wavePaint.clearShadowLayer();

            // Front half of the orbit completes the circular/elliptical rotation around the sphere.
            drawOrbitingWave(canvas, cx, cy, radius, true);
            drawOrbitRing(canvas, cx, cy, radius);
            drawOrbitingNotes(canvas, cx, cy, radius);
            drawEntranceLightning(canvas, cx, cy, radius);

            // Crystal highlight glints.
            highlightRect.set(cx - radius * 0.73f, cy - radius * 0.83f, cx + radius * 0.05f, cy - radius * 0.38f);
            highlightPaint.setShader(new LinearGradient(highlightRect.left, highlightRect.top, highlightRect.right, highlightRect.bottom,
                Color.argb(175, 255, 255, 255), Color.argb(8, 255, 255, 255), Shader.TileMode.CLAMP));
            canvas.drawOval(highlightRect, highlightPaint);
            highlightPaint.setShader(null);
        }

        private void drawOrbitingWave(Canvas canvas, float cx, float cy, float r, boolean frontHalf) {
            int count = 28;
            float rx = r * 1.12f, ry = r * 0.58f;
            for (int i = 0; i < count; i++) {
                float a = phase * (state == BubbleState.LISTENING ? 1.35f : 0.72f) + (float) (Math.PI * 2.0 * i / count);
                boolean isFront = Math.sin(a) >= 0f;
                if (isFront != frontHalf) continue;
                float wave = 0.5f + 0.5f * (float) Math.sin(phase * 3.8f + i * 0.91f);
                float amp = state == BubbleState.LISTENING ? dp(2.2f) + dp(6.2f) * wave + dp(3f) * smoothLevel
                    : state == BubbleState.SPEAKING ? dp(2.5f) + dp(7f) * wave : dp(2f) + dp(2.8f) * wave;
                float x = cx + rx * (float) Math.cos(a);
                float y = cy + ry * (float) Math.sin(a);
                float nx = (float) Math.cos(a), ny = (float) Math.sin(a);
                wavePaint.setColor(rainbow[i % rainbow.length]);
                wavePaint.setStrokeWidth(dp(1.8f) + (state == BubbleState.LISTENING ? dp(0.35f) : 0f));
                wavePaint.setShadowLayer(dp(3), 0f, 0f, rainbow[i % rainbow.length]);
                canvas.drawLine(x - nx * amp * 0.5f, y - ny * amp * 0.5f, x + nx * amp * 0.5f, y + ny * amp * 0.5f, wavePaint);
            }
            wavePaint.clearShadowLayer();
        }

        private void drawOrbitRing(Canvas canvas, float cx, float cy, float r) {
            orbitPaint.setShader(new SweepGradient(cx, cy,
                new int[]{Color.CYAN, Color.BLUE, Color.MAGENTA, Color.YELLOW, Color.GREEN, Color.CYAN}, null));
            canvas.save();
            canvas.rotate((float) Math.toDegrees(phase * 0.55f), cx, cy);
            RectF orbit = new RectF(cx - r * 1.13f, cy - r * 0.57f, cx + r * 1.13f, cy + r * 0.57f);
            canvas.drawOval(orbit, orbitPaint);
            canvas.restore();
            orbitPaint.setShader(null);
        }

        private void drawOrbitingNotes(Canvas canvas, float cx, float cy, float r) {
            String[] notes = new String[]{"♪", "♫", "♬", "♪", "♫"};
            int[] colors = new int[]{Color.CYAN, Color.rgb(74, 222, 128), Color.YELLOW, Color.rgb(244, 114, 182), Color.rgb(192, 132, 252)};
            for (int i = 0; i < notes.length; i++) {
                float a = phase * (state == BubbleState.LISTENING ? 0.82f : 0.42f) + (float) (Math.PI * 2.0 * i / notes.length);
                float x = cx + r * 1.22f * (float) Math.cos(a);
                float y = cy + r * 0.77f * (float) Math.sin(a);
                int alpha = 115 + (int) (140 * (0.5f + 0.5f * Math.sin(phase * 2.1f + i)));
                notePaint.setColor(Color.argb(Math.min(255, alpha), Color.red(colors[i]), Color.green(colors[i]), Color.blue(colors[i])));
                notePaint.setTextSize(dp(10f + (i % 2) * 2f));
                notePaint.setShadowLayer(dp(4), 0f, 0f, colors[i]);
                canvas.save();
                canvas.rotate((float) Math.toDegrees(a) + (float) Math.sin(phase + i) * 18f, x, y);
                canvas.drawText(notes[i], x, y, notePaint);
                canvas.restore();
            }
            notePaint.clearShadowLayer();
        }

        private void drawEntranceLightning(Canvas canvas, float cx, float cy, float r) {
            long elapsed = SystemClock.uptimeMillis() - entranceAtMs;
            float progress = Math.max(0f, 1f - elapsed / 1650f);
            if (progress <= 0f && state != BubbleState.LISTENING) return;
            float flicker = 0.52f + 0.48f * (float) Math.sin(phase * 8.5f);
            int alpha = Math.round(255f * (progress > 0f ? progress * flicker : 0.20f * flicker));
            if (state == BubbleState.LISTENING) alpha = Math.max(alpha, (int) (55f + 80f * flicker));
            lightningPaint.setColor(Color.argb(Math.min(255, alpha), 125, 211, 252));
            lightningPaint.setStrokeWidth(dp(1.35f));
            lightningPaint.setShadowLayer(dp(4), 0f, 0f, Color.rgb(34, 211, 238));
            lightningPath.reset();
            lightningPath.moveTo(cx - r * 0.62f, cy - r * 0.69f);
            lightningPath.lineTo(cx - r * 0.86f, cy - r * 0.97f);
            lightningPath.lineTo(cx - r * 0.77f, cy - r * 1.02f);
            lightningPath.lineTo(cx - r * 0.94f, cy - r * 1.30f);
            lightningPath.lineTo(cx - r * 0.60f, cy - r * 1.08f);
            lightningPath.lineTo(cx - r * 0.70f, cy - r * 0.94f);
            lightningPath.moveTo(cx + r * 0.60f, cy - r * 0.62f);
            lightningPath.lineTo(cx + r * 0.84f, cy - r * 0.93f);
            lightningPath.lineTo(cx + r * 0.72f, cy - r * 0.98f);
            lightningPath.lineTo(cx + r * 1.01f, cy - r * 1.24f);
            lightningPath.lineTo(cx + r * 0.91f, cy - r * 0.88f);
            canvas.drawPath(lightningPath, lightningPaint);
            lightningPaint.setColor(Color.argb(alpha / 2, 196, 181, 253));
            lightningPaint.setStrokeWidth(dp(1f));
            lightningPath.reset();
            lightningPath.moveTo(cx - r * 0.9f, cy + r * 0.1f);
            lightningPath.lineTo(cx - r * 1.22f, cy + r * 0.23f);
            lightningPath.lineTo(cx - r * 1.08f, cy + r * 0.30f);
            lightningPath.lineTo(cx - r * 1.26f, cy + r * 0.52f);
            lightningPath.moveTo(cx + r * 0.88f, cy + r * 0.08f);
            lightningPath.lineTo(cx + r * 1.18f, cy + r * 0.18f);
            lightningPath.lineTo(cx + r * 1.08f, cy + r * 0.27f);
            lightningPath.lineTo(cx + r * 1.25f, cy + r * 0.48f);
            canvas.drawPath(lightningPath, lightningPaint);
            lightningPaint.clearShadowLayer();
        }
    }

}
