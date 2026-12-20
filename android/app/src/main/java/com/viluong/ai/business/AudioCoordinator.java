package com.viluong.ai.business;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

public final class AudioCoordinator implements TextToSpeech.OnInitListener {
    private static final String TAG = "AudioCoordinator";
    private static final String DIAG_TAG = "ViLuongMicDiag";
    private static final long POST_TTS_ECHO_COOLDOWN_MS = 400L;
    private static final long JS_TTS_WATCHDOG_MS = 28000L;
    private static final long COMMAND_WATCHDOG_MS = 18000L;
    // AudioRecord may need several read/stop cycles to release the hardware input.
    // Never start SpeechRecognizer while the wake recorder still owns the microphone.
    private static final int MAX_WAKE_MIC_RELEASE_RETRIES = 30;
    private static final long WAKE_MIC_RELEASE_RETRY_MS = 60L;
    private static final long DUPLICATE_SPEECH_WINDOW_MS = 1800L;

    public enum MicMode {
        IDLE,
        WAKE_LISTENING,
        COMMAND_LISTENING
    }

    public enum TtsChannel {
        ASSISTANT,
        NOTIFICATION
    }

    public enum AssistantAudioState {
        IDLE,
        LISTENING,
        PROCESSING,
        SPEAKING,
        READING_NOTIFICATION,
        PLAYING_MEDIA,
        ERROR
    }

    public interface CommandSpeechCallback {
        void onReady();
        default void onBeginningOfSpeech() {}
        default void onAudioReceived() {}
        default void onRmsChanged(float rmsdB) {}
        void onPartial(String text);
        void onResult(String text);
        void onError(int errorCode);
        void onEnded();
    }

    public interface WakeWordCallback {
        void onWakeConfirmed(String transcript, String remainder);
        void onFinishedWithoutWake();
    }

    private static final class SpeechItem {
        final TtsChannel channel;
        final String text;
        final String groupToken;
        final boolean isGroupStart;
        final boolean isGroupEnd;
        final Runnable onFinished;
        int retryCount = 0;

        SpeechItem(TtsChannel channel, String text) {
            this(channel, text, null, true, true, null);
        }

        SpeechItem(TtsChannel channel, String text, String groupToken, boolean isGroupStart, boolean isGroupEnd, Runnable onFinished) {
            this.channel = channel;
            this.text = text;
            this.groupToken = groupToken;
            this.isGroupStart = isGroupStart;
            this.isGroupEnd = isGroupEnd;
            this.onFinished = onFinished;
        }
    }

    private static volatile AudioCoordinator instance;

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Queue<SpeechItem> assistantQueue = new ConcurrentLinkedQueue<>();
    private final Queue<SpeechItem> notificationQueue = new ConcurrentLinkedQueue<>();
    private final AtomicLong utteranceCounter = new AtomicLong(0L);
    private final AtomicLong commandSessionCounter = new AtomicLong(0L);
    private final AtomicLong wakeSessionCounter = new AtomicLong(0L);

    private volatile MicMode micMode = MicMode.IDLE;
    private volatile boolean commandMicBusy = false;
    private volatile boolean commandOwnedByBackgroundBubble = false;
    private volatile boolean wakeListenerPaused = false;
    private volatile boolean appInForeground = false;
    private volatile boolean wakeAudioRecordActive = false;
    private volatile boolean wakeReleasePendingForSpeech = false;
    private volatile long wakeReleaseRequestedAtMs = 0L;

    private volatile boolean ttsPrefsLoaded = false;
    private volatile boolean cachedTtsEnabled = true;
    private volatile int cachedTtsVolumePercent = 90;
    private volatile String cachedTtsPersona = "gentle_girl";
    private volatile float cachedSpeechRate = 1.0f;
    private volatile boolean cachedShareRateWithNotifications = true;
    private volatile float cachedCustomPitch = 0.0f;
    private volatile String cachedNativeVoiceName = "";
    private volatile String cachedPreferredEngine = "";

    private SpeechRecognizer activeRecognizer;
    private Runnable activeWakeTimeoutRunnable;

    private TextToSpeech sharedTts;
    private volatile boolean ttsReady = false;
    private volatile boolean ttsInitializing = false;
    private volatile boolean ttsListenerRegistered = false;
    private volatile boolean ttsPausedByUser = false;
    private volatile boolean nativeTtsSpeaking = false;
    private volatile boolean jsTtsSpeaking = false;
    private volatile TtsChannel activeTtsChannel = null;
    private volatile String activeUtteranceId = null;
    private volatile String activeUtteranceGroupToken = null;
    private volatile boolean activeUtteranceIsGroupEnd = true;
    private volatile Runnable activeUtteranceOnFinished = null;
    private final AtomicBoolean activeUtteranceFinished = new AtomicBoolean(false);
    private volatile String lastEnqueuedAssistantText = "";
    private volatile long lastEnqueuedAssistantAtMs = 0L;
    private volatile boolean isReplayBatchActive = false;
    private volatile long lastTtsEndedAtMs = 0L;
    private volatile long lastWakeNoMatchAtMs = 0L;
    private volatile int consecutiveWakeNoMatchCount = 0;

    private Runnable activeTtsWatchdogRunnable;
    private Runnable jsTtsWatchdogRunnable;
    private Runnable ttsInitWatchdogRunnable;
    private Runnable commandWatchdogRunnable;
    private AudioFocusRequest activeAudioFocusRequest;
    private final AudioManager.OnAudioFocusChangeListener audioFocusChangeListener = focusChange -> {};
    private PowerManager.WakeLock speechWakeLock;
    private volatile boolean processingBusy = false;
    private volatile boolean mediaPlayingBusy = false;
    private volatile String lastTtsError = "";
    private volatile int ttsInitRetryCount = 0;
    private final List<String> triedTtsEngines = new ArrayList<>();
    private volatile String currentTtsEnginePackage = "";
    private volatile boolean preferDefaultRecognizerFallback = false;

    private AudioCoordinator(Context context) {
        this.appContext = context.getApplicationContext();
        refreshTtsConfigFromPrefs();
        mainHandler.post(this::ensureTtsInitializedOnMain);
    }

    public static AudioCoordinator getInstance(Context context) {
        if (instance == null) {
            synchronized (AudioCoordinator.class) {
                if (instance == null) {
                    instance = new AudioCoordinator(context);
                }
            }
        }
        return instance;
    }

    public MicMode getMicMode() {
        return micMode;
    }

    public AssistantAudioState getAudioState() {
        if (!lastTtsError.isEmpty() && !ttsReady && !ttsInitializing) {
            return AssistantAudioState.ERROR;
        }
        if (commandMicBusy || micMode == MicMode.COMMAND_LISTENING) {
            return AssistantAudioState.LISTENING;
        }
        if (nativeTtsSpeaking) {
            return activeTtsChannel == TtsChannel.NOTIFICATION
                ? AssistantAudioState.READING_NOTIFICATION
                : AssistantAudioState.SPEAKING;
        }
        if (jsTtsSpeaking) {
            return AssistantAudioState.SPEAKING;
        }
        if (processingBusy) {
            return AssistantAudioState.PROCESSING;
        }
        if (mediaPlayingBusy) {
            return AssistantAudioState.PLAYING_MEDIA;
        }
        return AssistantAudioState.IDLE;
    }

    public void setProcessingState(boolean processing) {
        this.processingBusy = processing;
    }

    public void setMediaPlayingState(boolean playing) {
        this.mediaPlayingBusy = playing;
    }

    public boolean isTtsReady() {
        return ttsReady;
    }

    public String getLastTtsError() {
        return lastTtsError != null ? lastTtsError : "";
    }

    public boolean isCommandMicBusy() {
        return commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
    }

    public boolean isNativeTtsSpeaking() {
        return nativeTtsSpeaking;
    }

    public boolean isJsTtsSpeaking() {
        return jsTtsSpeaking;
    }

    public boolean isAnyTtsSpeaking() {
        return nativeTtsSpeaking || jsTtsSpeaking;
    }

    public boolean isWakeListenerPaused() {
        return wakeListenerPaused;
    }

    public void setWakeListenerPaused(boolean paused) {
        this.wakeListenerPaused = paused;
        if (paused) {
            mainHandler.post(() -> {
                if (micMode == MicMode.WAKE_LISTENING) {
                    cancelWakeTimeoutOnMain();
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    scheduleDrainSpeechQueue();
                }
            });
        }
    }

    public boolean isAppInForeground() {
        return appInForeground;
    }

    public void setAppInForeground(boolean foreground) {
        this.appInForeground = foreground;
        if (foreground) {
            lastWakeNoMatchAtMs = 0L;
            consecutiveWakeNoMatchCount = 0;
            if (!FloatingBubbleService.isSessionActive() && !commandMicBusy) {
                boolean shouldPause = !AiForegroundService.isWakeWordListeningActive();
                wakeListenerPaused = shouldPause;
                AiForegroundService.setWakeListenerPaused(shouldPause);
            }
            mainHandler.post(this::ensureTtsInitializedOnMain);
        } else {
            if (!commandOwnedByBackgroundBubble) {
                stopCommandRecognition();
            }
            setJsTtsSpeaking(false);
        }
    }

    public boolean isBackgroundBubbleMicOwned() {
        return commandOwnedByBackgroundBubble && commandMicBusy;
    }

    public int getNotificationQueueSize() {
        return notificationQueue.size();
    }

    public int getAssistantQueueSize() {
        return assistantQueue.size();
    }

    public boolean isReplayBatchActive() {
        return isReplayBatchActive;
    }

    public boolean isWakeAudioRecordActive() {
        return wakeAudioRecordActive;
    }

    public void setWakeAudioRecordActive(boolean active) {
        this.wakeAudioRecordActive = active;
        if (!active && wakeReleasePendingForSpeech) {
            wakeReleasePendingForSpeech = false;
            if (!assistantQueue.isEmpty() || !notificationQueue.isEmpty()) {
                scheduleDrainSpeechQueue();
            }
        }
    }

    public boolean shouldSuppressWakeAudio() {
        if (wakeListenerPaused
            || !AiForegroundService.isWakeWordListeningActive()
            || commandMicBusy
            || micMode != MicMode.IDLE
            || wakeReleasePendingForSpeech) {
            return true;
        }
        if (isAnyTtsSpeaking()) {
            return true;
        }
        long now = System.currentTimeMillis();
        long elapsedSinceTts = now - lastTtsEndedAtMs;
        if (lastTtsEndedAtMs > 0L && elapsedSinceTts < POST_TTS_ECHO_COOLDOWN_MS) {
            return true;
        }
        return getWakeCooldownRemainingMs(now) > 0L;
    }

    public long getWakeCooldownRemainingMs() {
        return getWakeCooldownRemainingMs(System.currentTimeMillis());
    }

    private long getWakeCooldownRemainingMs(long nowMs) {
        if (lastWakeNoMatchAtMs <= 0L || consecutiveWakeNoMatchCount <= 0) {
            return 0L;
        }
        long elapsed = nowMs - lastWakeNoMatchAtMs;
        if (elapsed > 20000L) {
            return 0L;
        }
        long cooldownMs;
        if (consecutiveWakeNoMatchCount >= 5) {
            cooldownMs = 2800L;
        } else if (consecutiveWakeNoMatchCount >= 2) {
            cooldownMs = 1400L;
        } else {
            cooldownMs = 600L;
        }
        return Math.max(0L, cooldownMs - elapsed);
    }

    public boolean isNotificationTtsPaused() {
        return ttsPausedByUser;
    }

    public void pauseNotificationTts() {
        mainHandler.post(() -> {
            ttsPausedByUser = true;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
                if (assistantQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void resumeNotificationTts() {
        mainHandler.post(() -> {
            ttsPausedByUser = false;
            scheduleDrainSpeechQueue();
        });
    }

    public void setJsTtsSpeaking(boolean speaking) {
        mainHandler.post(() -> {
            if (jsTtsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(jsTtsWatchdogRunnable);
                jsTtsWatchdogRunnable = null;
            }
            boolean changed = jsTtsSpeaking != speaking;
            jsTtsSpeaking = speaking;
            if (speaking) {
                if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                    stopCurrentUtteranceOnlyOnMain();
                }
                jsTtsWatchdogRunnable = () -> {
                    if (jsTtsSpeaking) {
                        jsTtsSpeaking = false;
                        lastTtsEndedAtMs = System.currentTimeMillis();
                        scheduleDrainSpeechQueue();
                    }
                };
                mainHandler.postDelayed(jsTtsWatchdogRunnable, JS_TTS_WATCHDOG_MS);
            } else {
                lastTtsEndedAtMs = System.currentTimeMillis();
                if (changed) {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    private void clearTtsInitWatchdogOnMain() {
        if (ttsInitWatchdogRunnable != null) {
            mainHandler.removeCallbacks(ttsInitWatchdogRunnable);
            ttsInitWatchdogRunnable = null;
        }
    }

    private void ensureTtsInitializedOnMain() {
        if (sharedTts != null && ttsReady) {
            return;
        }
        if (ttsInitializing) {
            return;
        }
        ensureTtsConfigLoaded();
        initTtsInternalOnMain(cachedPreferredEngine.isEmpty() ? null : cachedPreferredEngine);
    }

    private void initTtsInternalOnMain(String preferredEnginePackage) {
        clearTtsInitWatchdogOnMain();
        ttsInitializing = true;
        ttsReady = false;
        ttsListenerRegistered = false;
        String chosenEngine = preferredEnginePackage != null ? preferredEnginePackage.trim() : "";
        currentTtsEnginePackage = chosenEngine;
        if (!chosenEngine.isEmpty() && !triedTtsEngines.contains(chosenEngine)) {
            triedTtsEngines.add(chosenEngine);
        }
        try {
            if (sharedTts != null) {
                try {
                    sharedTts.stop();
                    sharedTts.shutdown();
                } catch (Exception ignored) {
                }
                sharedTts = null;
            }
            if (!chosenEngine.isEmpty()) {
                sharedTts = new TextToSpeech(appContext, this, chosenEngine);
            } else {
                sharedTts = new TextToSpeech(appContext, this);
            }
            ttsInitWatchdogRunnable = () -> {
                if (!ttsInitializing || ttsReady) return;
                ttsInitializing = false;
                String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                if (nextEngine != null && ttsInitRetryCount < 3) {
                    ttsInitRetryCount++;
                    Log.w(TAG, "TTS init timeout, retrying with engine: " + nextEngine);
                    initTtsInternalOnMain(nextEngine);
                } else {
                    lastTtsError = "Bộ đọc giọng nói Android không phản hồi đúng hạn.";
                    Log.e(TAG, "TTS init watchdog expired permanently");
                    flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
                    flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                }
            };
            mainHandler.postDelayed(ttsInitWatchdogRunnable, 4500L);
        } catch (Exception e) {
            clearTtsInitWatchdogOnMain();
            ttsInitializing = false;
            ttsReady = false;
            lastTtsError = "Không khởi tạo được TextToSpeech trên thiết bị.";
            Log.e(TAG, "Failed to create TextToSpeech", e);
            flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
            flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
        }
    }

    private String pickNextCandidateTtsEngineOnMain(TextToSpeech engineRef) {
        if (!triedTtsEngines.contains("com.google.android.tts")) {
            return "com.google.android.tts";
        }
        if (engineRef != null) {
            try {
                List<TextToSpeech.EngineInfo> engines = engineRef.getEngines();
                if (engines != null) {
                    for (TextToSpeech.EngineInfo info : engines) {
                        if (info == null || info.name == null || info.name.trim().isEmpty()) continue;
                        String pkg = info.name.trim();
                        if (!triedTtsEngines.contains(pkg)) {
                            return pkg;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    @Override
    public void onInit(int status) {
        mainHandler.post(() -> {
            clearTtsInitWatchdogOnMain();
            ttsInitializing = false;
            if (status == TextToSpeech.SUCCESS && sharedTts != null) {
                try {
                    String def = currentTtsEnginePackage.isEmpty() ? sharedTts.getDefaultEngine() : currentTtsEnginePackage;
                    if (def != null && !def.trim().isEmpty() && !triedTtsEngines.contains(def.trim())) {
                        triedTtsEngines.add(def.trim());
                    }
                } catch (Exception ignored) {
                }

                int res = sharedTts.setLanguage(new Locale("vi", "VN"));
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    res = sharedTts.setLanguage(new Locale("vi"));
                }
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                    if (nextEngine != null && ttsInitRetryCount < 3) {
                        ttsInitRetryCount++;
                        initTtsInternalOnMain(nextEngine);
                        return;
                    }
                    sharedTts.setLanguage(Locale.getDefault());
                }
                ttsReady = true;
                ttsInitRetryCount = 0;
                triedTtsEngines.clear();
                lastTtsError = "";
                registerTtsListenerOnceOnMain(sharedTts);
                configureTtsEngineOnMain(sharedTts, TtsChannel.ASSISTANT);
                scheduleDrainSpeechQueue();
            } else {
                String nextEngine = pickNextCandidateTtsEngineOnMain(sharedTts);
                if (nextEngine != null && ttsInitRetryCount < 3) {
                    ttsInitRetryCount++;
                    initTtsInternalOnMain(nextEngine);
                    return;
                }
                ttsReady = false;
                lastTtsError = "Thiết bị chưa bật hoặc thiếu gói giọng nói Text-to-Speech (mã " + status + ").";
                flushCallbacksWithFailure(assistantQueue, TtsChannel.ASSISTANT, lastTtsError);
                flushCallbacksWithFailure(notificationQueue, TtsChannel.NOTIFICATION, lastTtsError);
                abandonAudioFocus();
                releaseSpeechWakeLock();
            }
        });
    }

    public synchronized void refreshTtsConfigFromPrefs() {
        try {
            SharedPreferences prefs = appContext.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
            cachedTtsEnabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
            int rawVol = prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90);
            cachedTtsVolumePercent = Math.max(0, Math.min(100, rawVol));
            String savedPersona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
            cachedTtsPersona = (savedPersona != null && !savedPersona.trim().isEmpty()) ? savedPersona.trim() : "gentle_girl";
            float rawRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
            cachedSpeechRate = Math.max(0.6f, Math.min(1.6f, rawRate));
            cachedShareRateWithNotifications = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
            float rawPitch = prefs.getFloat(NotificationReaderService.KEY_TTS_CUSTOM_PITCH, 0.0f);
            cachedCustomPitch = rawPitch > 0.1f ? Math.max(0.6f, Math.min(1.6f, rawPitch)) : 0.0f;
            String savedVoice = prefs.getString(NotificationReaderService.KEY_TTS_NATIVE_VOICE, "");
            cachedNativeVoiceName = savedVoice != null ? savedVoice.trim() : "";
            String savedEngine = prefs.getString(NotificationReaderService.KEY_TTS_ENGINE, "");
            cachedPreferredEngine = savedEngine != null ? savedEngine.trim() : "";
            ttsPrefsLoaded = true;
        } catch (Exception ignored) {
        }
    }

    private void ensureTtsConfigLoaded() {
        if (!ttsPrefsLoaded) {
            refreshTtsConfigFromPrefs();
        }
    }

    public int getConfiguredVolumePercent() {
        ensureTtsConfigLoaded();
        return cachedTtsVolumePercent;
    }

    public void updateLiveTtsConfig(
        boolean enabled,
        int volumePercent,
        String persona,
        float speechRate,
        boolean shareRateWithNotifications
    ) {
        ensureTtsConfigLoaded();
        updateLiveTtsConfig(
            enabled,
            volumePercent,
            persona,
            speechRate,
            shareRateWithNotifications,
            cachedCustomPitch,
            cachedNativeVoiceName,
            cachedPreferredEngine
        );
    }

    public void updateLiveTtsConfig(
        boolean enabled,
        int volumePercent,
        String persona,
        float speechRate,
        boolean shareRateWithNotifications,
        float customPitch,
        String nativeVoiceName,
        String preferredEngine
    ) {
        int clampedVol = Math.max(0, Math.min(100, volumePercent));
        float clampedRate = Math.max(0.6f, Math.min(1.6f, speechRate));
        float clampedPitch = customPitch > 0.1f ? Math.max(0.6f, Math.min(1.6f, customPitch)) : 0.0f;
        String safePersona = (persona != null && !persona.trim().isEmpty()) ? persona.trim() : "gentle_girl";
        String safeVoice = nativeVoiceName != null ? nativeVoiceName.trim() : "";
        String safeEngine = preferredEngine != null ? preferredEngine.trim() : "";
        boolean engineChanged = !safeEngine.equals(cachedPreferredEngine);

        cachedTtsEnabled = enabled;
        cachedTtsVolumePercent = clampedVol;
        cachedTtsPersona = safePersona;
        cachedSpeechRate = clampedRate;
        cachedShareRateWithNotifications = shareRateWithNotifications;
        cachedCustomPitch = clampedPitch;
        cachedNativeVoiceName = safeVoice;
        cachedPreferredEngine = safeEngine;
        ttsPrefsLoaded = true;

        mainHandler.post(() -> {
            if (clampedVol <= 0) {
                if (nativeTtsSpeaking) {
                    stopCurrentUtteranceOnlyOnMain();
                }
                if (assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
            if (engineChanged) {
                triedTtsEngines.clear();
                ttsInitRetryCount = 0;
                initTtsInternalOnMain(safeEngine.isEmpty() ? null : safeEngine);
                return;
            }
            if (sharedTts != null && ttsReady) {
                configureTtsEngineOnMain(sharedTts, activeTtsChannel != null ? activeTtsChannel : TtsChannel.ASSISTANT);
            }
        });
    }

    private static float getPersonaDefaultPitch(String persona) {
        if ("northern_standard".equals(persona)) return 1.02f;
        if ("deep_male".equals(persona)) return 0.78f;
        if ("stephen_chow".equals(persona)) return 1.24f;
        if ("kid_cheerful".equals(persona)) return 1.48f;
        return 1.12f;
    }

    public JSONObject getTtsVoiceCatalogSnapshot() {
        ensureTtsConfigLoaded();
        JSONObject out = new JSONObject();
        JSONArray enginesArr = new JSONArray();
        JSONArray voicesArr = new JSONArray();
        String activeEngine = currentTtsEnginePackage;
        String activeVoice = "";
        try {
            TextToSpeech engine = sharedTts;
            if (engine != null) {
                if (activeEngine == null || activeEngine.isEmpty()) {
                    try {
                        String def = engine.getDefaultEngine();
                        if (def != null) activeEngine = def;
                    } catch (Exception ignored) {
                    }
                }
                try {
                    List<TextToSpeech.EngineInfo> engines = engine.getEngines();
                    if (engines != null) {
                        for (TextToSpeech.EngineInfo info : engines) {
                            if (info == null || info.name == null) continue;
                            JSONObject eObj = new JSONObject();
                            eObj.put("name", info.name);
                            eObj.put("label", info.label != null ? info.label : info.name);
                            enginesArr.put(eObj);
                        }
                    }
                } catch (Exception ignored) {
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    try {
                        Voice curVoice = engine.getVoice();
                        if (curVoice != null && curVoice.getName() != null) {
                            activeVoice = curVoice.getName();
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        Set<Voice> allVoices = engine.getVoices();
                        if (allVoices != null) {
                            List<Voice> sorted = new ArrayList<>(allVoices);
                            Collections.sort(sorted, (a, b) -> {
                                boolean aVi = isVietnameseLocale(a.getLocale());
                                boolean bVi = isVietnameseLocale(b.getLocale());
                                if (aVi != bVi) return aVi ? -1 : 1;
                                String na = a.getName() != null ? a.getName() : "";
                                String nb = b.getName() != null ? b.getName() : "";
                                return na.compareToIgnoreCase(nb);
                            });
                            for (Voice v : sorted) {
                                if (v == null || v.getName() == null) continue;
                                boolean isVi = isVietnameseLocale(v.getLocale());
                                if (!isVi && voicesArr.length() >= 40) continue;
                                JSONObject vObj = new JSONObject();
                                vObj.put("name", v.getName());
                                vObj.put("locale", v.getLocale() != null ? v.getLocale().toLanguageTag() : "");
                                vObj.put("quality", v.getQuality());
                                vObj.put("networkRequired", v.isNetworkConnectionRequired());
                                vObj.put("isVietnamese", isVi);
                                voicesArr.put(vObj);
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
            }
            float effPitch = cachedCustomPitch >= 0.6f
                ? Math.max(0.6f, Math.min(1.6f, cachedCustomPitch))
                : getPersonaDefaultPitch(cachedTtsPersona);
            out.put("ready", ttsReady);
            out.put("currentEngine", activeEngine != null ? activeEngine : "");
            out.put("preferredEngine", cachedPreferredEngine);
            out.put("activeVoiceName", activeVoice);
            out.put("selectedVoiceName", cachedNativeVoiceName);
            out.put("customPitch", cachedCustomPitch);
            out.put("effectivePitch", effPitch);
            out.put("effectiveRate", readEffectiveSpeechRate(TtsChannel.ASSISTANT));
            out.put("engines", enginesArr);
            out.put("voices", voicesArr);
        } catch (Exception ignored) {
        }
        return out;
    }

    private static boolean isVietnameseLocale(Locale locale) {
        if (locale == null) return false;
        String lang = locale.getLanguage();
        return lang != null && lang.toLowerCase(Locale.ROOT).startsWith("vi");
    }

    private Voice findMatchingOrBestVietnameseVoice(TextToSpeech engine, String requestedVoiceName, String persona) {
        if (engine == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) {
            return null;
        }
        try {
            Set<Voice> voices = engine.getVoices();
            if (voices == null || voices.isEmpty()) return null;

            if (requestedVoiceName != null && !requestedVoiceName.isEmpty()) {
                for (Voice v : voices) {
                    if (v != null && requestedVoiceName.equals(v.getName())) {
                        return v;
                    }
                }
            }

            List<Voice> viVoices = new ArrayList<>();
            for (Voice v : voices) {
                if (v != null && isVietnameseLocale(v.getLocale())) {
                    viVoices.add(v);
                }
            }
            if (viVoices.isEmpty()) return null;

            Collections.sort(viVoices, (a, b) -> {
                if (a.isNetworkConnectionRequired() != b.isNetworkConnectionRequired()) {
                    return a.isNetworkConnectionRequired() ? 1 : -1;
                }
                int qCmp = Integer.compare(b.getQuality(), a.getQuality());
                if (qCmp != 0) return qCmp;
                String na = a.getName() != null ? a.getName() : "";
                String nb = b.getName() != null ? b.getName() : "";
                return na.compareToIgnoreCase(nb);
            });

            if ("deep_male".equals(persona)) {
                for (Voice v : viVoices) {
                    String n = v.getName() != null ? v.getName().toLowerCase(Locale.ROOT) : "";
                    if (!v.isNetworkConnectionRequired() && (n.contains("vid") || n.contains("male") || n.endsWith("-d"))) {
                        return v;
                    }
                }
            }
            return viVoices.get(0);
        } catch (Exception ignored) {
            return null;
        }
    }

    private float readEffectiveSpeechRate(TtsChannel channel) {
        ensureTtsConfigLoaded();
        String persona = cachedTtsPersona;
        float personaMultiplier = 1.0f;
        if ("northern_standard".equals(persona)) {
            personaMultiplier = 1.02f;
        } else if ("deep_male".equals(persona)) {
            personaMultiplier = 0.96f;
        } else if ("stephen_chow".equals(persona)) {
            personaMultiplier = 1.12f;
        } else if ("kid_cheerful".equals(persona)) {
            personaMultiplier = 1.06f;
        }
        float userRate = Math.max(0.6f, Math.min(1.6f, cachedSpeechRate));
        float baseRate = (channel == TtsChannel.NOTIFICATION && !cachedShareRateWithNotifications) ? 1.0f : userRate;
        return Math.max(0.6f, Math.min(1.8f, baseRate * personaMultiplier));
    }

    private static List<String> splitSpeechChunks(String rawText) {
        List<String> chunks = new ArrayList<>();
        if (rawText == null) return chunks;
        String normalized = rawText.replace("\r\n", "\n").replaceAll("[ \\t]+", " ").trim();
        if (normalized.isEmpty()) return chunks;

        int engineMax = 3900;
        try {
            int sysMax = TextToSpeech.getMaxSpeechInputLength();
            if (sysMax > 400) {
                engineMax = sysMax - 80;
            }
        } catch (Exception ignored) {
        }
        final int maxLen = Math.min(320, engineMax);
        if (normalized.length() <= maxLen) {
            chunks.add(normalized);
            return chunks;
        }

        int cursor = 0;
        final int total = normalized.length();
        while (cursor < total) {
            while (cursor < total && Character.isWhitespace(normalized.charAt(cursor))) {
                cursor++;
            }
            if (cursor >= total) break;

            int remaining = total - cursor;
            if (remaining <= maxLen) {
                String tail = normalized.substring(cursor).trim();
                if (!tail.isEmpty()) chunks.add(tail);
                break;
            }

            int end = cursor + maxLen;
            int splitAt = -1;
            int minPreferred = cursor + (maxLen / 3);

            for (int i = end; i >= minPreferred; i--) {
                char c = normalized.charAt(i - 1);
                if (c == '\n' || c == '.' || c == '!' || c == '?' || c == '…' || c == ';') {
                    splitAt = i;
                    break;
                }
            }
            if (splitAt == -1) {
                for (int i = end; i >= minPreferred; i--) {
                    char c = normalized.charAt(i - 1);
                    if (c == ',' || c == ':') {
                        splitAt = i;
                        break;
                    }
                }
            }
            if (splitAt == -1) {
                for (int i = end; i > cursor; i--) {
                    if (Character.isWhitespace(normalized.charAt(i - 1))) {
                        splitAt = i;
                        break;
                    }
                }
            }
            if (splitAt == -1 || splitAt <= cursor) {
                splitAt = end;
            }

            String piece = normalized.substring(cursor, splitAt).trim();
            if (!piece.isEmpty()) {
                chunks.add(piece);
            }
            cursor = splitAt;
        }
        return chunks;
    }

    private boolean isPhoneCallInProgress() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_RINGTONE
                || mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void registerTtsListenerOnceOnMain(TextToSpeech engine) {
        if (engine == null || ttsListenerRegistered) return;
        ttsListenerRegistered = true;
        engine.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                    nativeTtsSpeaking = true;
                }
            }

            @Override
            public void onDone(String utteranceId) {
                mainHandler.post(() -> {
                    if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                        finishActiveUtteranceOnMain();
                    }
                });
            }

            @Override
            @Deprecated
            public void onError(String utteranceId) {
                onError(utteranceId, TextToSpeech.ERROR);
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                mainHandler.post(() -> {
                    if (utteranceId == null || utteranceId.equals(activeUtteranceId)) {
                        Log.w(TAG, "TTS onError code=" + errorCode + " utt=" + utteranceId);
                        finishActiveUtteranceOnMain();
                    }
                });
            }

            @Override
            public void onStop(String utteranceId, boolean interrupted) {
                mainHandler.post(() -> {
                    if (utteranceId != null && utteranceId.equals(activeUtteranceId)) {
                        Log.w(TAG, "TTS onStop interrupted=" + interrupted + " utt=" + utteranceId);
                        finishActiveUtteranceOnMain();
                    }
                });
            }
        });
    }

    private void configureTtsEngineOnMain(TextToSpeech engine, TtsChannel channel) {
        if (engine == null) return;
        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
            engine.setAudioAttributes(attrs);
        } catch (Exception ignored) {
        }

        ensureTtsConfigLoaded();
        String persona = cachedTtsPersona;
        Voice chosenVoice = findMatchingOrBestVietnameseVoice(engine, cachedNativeVoiceName, persona);
        if (chosenVoice != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                engine.setVoice(chosenVoice);
            } catch (Exception ignored) {
            }
        }
        float pitch = cachedCustomPitch >= 0.6f
            ? Math.max(0.6f, Math.min(1.6f, cachedCustomPitch))
            : getPersonaDefaultPitch(persona);
        float effectiveRate = readEffectiveSpeechRate(channel);
        try {
            engine.setPitch(pitch);
            engine.setSpeechRate(effectiveRate);
        } catch (Exception ignored) {
        }
        registerTtsListenerOnceOnMain(engine);
    }

    private boolean hasMoreQueuedChunksWithToken(TtsChannel channel, String token) {
        if (channel == null || token == null || token.isEmpty()) return false;
        Queue<SpeechItem> q = channel == TtsChannel.ASSISTANT ? assistantQueue : notificationQueue;
        for (SpeechItem item : q) {
            if (item != null && token.equals(item.groupToken)) {
                return true;
            }
        }
        return false;
    }

    private void finishActiveUtteranceOnMain() {
        if (!activeUtteranceFinished.compareAndSet(false, true)) {
            return;
        }
        clearTtsWatchdogOnMain();
        TtsChannel endedChannel = activeTtsChannel;
        String endedToken = activeUtteranceGroupToken;
        boolean endedIsGroupEnd = activeUtteranceIsGroupEnd;
        Runnable doneCb = activeUtteranceOnFinished;
        activeUtteranceId = null;
        activeUtteranceGroupToken = null;
        activeUtteranceIsGroupEnd = true;
        activeUtteranceOnFinished = null;
        nativeTtsSpeaking = false;
        activeTtsChannel = null;
        lastTtsEndedAtMs = System.currentTimeMillis();

        if (doneCb != null) {
            try {
                doneCb.run();
            } catch (Exception ignored) {
            }
        }
        if (endedChannel != null && (endedIsGroupEnd || !hasMoreQueuedChunksWithToken(endedChannel, endedToken))) {
            ViLuongBridgePlugin.emitNativeTtsState(
                false,
                endedChannel.name().toLowerCase(Locale.ROOT),
                endedToken,
                ""
            );
        }
        if (endedChannel == TtsChannel.ASSISTANT) {
            FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
        }

        if (assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
            isReplayBatchActive = false;
            abandonAudioFocus();
            releaseSpeechWakeLock();
        } else {
            scheduleDrainSpeechQueue();
        }
    }

    private void stopCurrentUtteranceOnlyOnMain() {
        activeUtteranceFinished.set(true);
        clearTtsWatchdogOnMain();
        TtsChannel stoppedChannel = activeTtsChannel;
        String stoppedToken = activeUtteranceGroupToken;
        Runnable doneCb = activeUtteranceOnFinished;
        activeUtteranceId = null;
        activeUtteranceGroupToken = null;
        activeUtteranceIsGroupEnd = true;
        activeUtteranceOnFinished = null;
        nativeTtsSpeaking = false;
        activeTtsChannel = null;
        if (sharedTts != null) {
            try {
                sharedTts.stop();
            } catch (Exception ignored) {
            }
        }
        if (doneCb != null) {
            try {
                doneCb.run();
            } catch (Exception ignored) {
            }
        }
        if (stoppedChannel != null) {
            ViLuongBridgePlugin.emitNativeTtsState(
                false,
                stoppedChannel.name().toLowerCase(Locale.ROOT),
                stoppedToken,
                ""
            );
            if (stoppedChannel == TtsChannel.ASSISTANT) {
                FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
            }
        }
        lastTtsEndedAtMs = System.currentTimeMillis();
    }

    private void flushCallbacksWithFailure(Queue<SpeechItem> queue, TtsChannel channel, String errorMsg) {
        SpeechItem item;
        while ((item = queue.poll()) != null) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null && channel != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    "",
                    true,
                    errorMsg
                );
            }
        }
    }

    private void flushCallbacksForClearedQueue(Queue<SpeechItem> queue, TtsChannel channel) {
        SpeechItem item;
        while ((item = queue.poll()) != null) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null && channel != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    ""
                );
            }
        }
    }

    public void stopAllTts() {
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
            flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
            isReplayBatchActive = false;
            wakeReleasePendingForSpeech = false;
            stopCurrentUtteranceOnlyOnMain();
            abandonAudioFocus();
            releaseSpeechWakeLock();
        });
    }

    private void discardNotificationQueueWithoutCompletionCallbacks() {
        SpeechItem item;
        while ((item = notificationQueue.poll()) != null) {
            if (item.isGroupEnd && item.groupToken != null) {
                ViLuongBridgePlugin.emitNativeTtsState(false, TtsChannel.NOTIFICATION.name().toLowerCase(Locale.ROOT), item.groupToken, "");
            }
        }
    }

    public void stopNotificationTtsOnly() {
        mainHandler.post(() -> {
            discardNotificationQueueWithoutCompletionCallbacks();
            isReplayBatchActive = false;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                // A notification completion callback may open the assistant mic. Suppress it
                // when this channel is disabled; never stop an active assistant utterance.
                activeUtteranceOnFinished = null;
                stopCurrentUtteranceOnlyOnMain();
            }
            if (assistantQueue.isEmpty() && !nativeTtsSpeaking) {
                abandonAudioFocus();
                releaseSpeechWakeLock();
            } else {
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void stopAssistantTtsOnly() {
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.ASSISTANT) {
                stopCurrentUtteranceOnlyOnMain();
                if (notificationQueue.isEmpty() || ttsPausedByUser) {
                    abandonAudioFocus();
                    releaseSpeechWakeLock();
                } else {
                    scheduleDrainSpeechQueue();
                }
            }
        });
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent) {
        enqueueAssistantSpeech(text, interruptCurrent, null, null);
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent, Runnable onFinished) {
        enqueueAssistantSpeech(text, interruptCurrent, null, onFinished);
    }

    public void enqueueAssistantSpeech(String text, boolean interruptCurrent, String groupToken, Runnable onFinished) {
        if (text == null || text.trim().isEmpty()) {
            if (groupToken != null && !groupToken.isEmpty()) {
                ViLuongBridgePlugin.emitNativeTtsState(false, "assistant", groupToken, "");
            }
            if (onFinished != null) mainHandler.post(onFinished);
            return;
        }
        final String cleanText = text.trim();
        final String effectiveToken = (groupToken != null && !groupToken.trim().isEmpty())
            ? groupToken.trim()
            : ("ntts_ai_" + utteranceCounter.incrementAndGet());
        mainHandler.post(() -> {
            long now = System.currentTimeMillis();
            if (cleanText.equals(lastEnqueuedAssistantText) && (now - lastEnqueuedAssistantAtMs) < DUPLICATE_SPEECH_WINDOW_MS) {
                Log.w(TAG, "Dropped duplicate assistant TTS enqueue within window");
                if (onFinished != null) onFinished.run();
                return;
            }
            lastEnqueuedAssistantText = cleanText;
            lastEnqueuedAssistantAtMs = now;

            if (interruptCurrent) {
                flushCallbacksForClearedQueue(assistantQueue, TtsChannel.ASSISTANT);
                if (nativeTtsSpeaking) {
                    stopCurrentUtteranceOnlyOnMain();
                }
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            if (chunks.isEmpty()) {
                ViLuongBridgePlugin.emitNativeTtsState(false, "assistant", effectiveToken, "");
                if (onFinished != null) onFinished.run();
                return;
            }
            for (int i = 0; i < chunks.size(); i++) {
                boolean isStart = (i == 0);
                boolean isEnd = (i == chunks.size() - 1);
                Runnable cb = isEnd ? onFinished : null;
                assistantQueue.offer(new SpeechItem(TtsChannel.ASSISTANT, chunks.get(i), effectiveToken, isStart, isEnd, cb));
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void enqueueNotificationSpeech(String text, boolean interruptReplayBatch) {
        enqueueNotificationSpeech(text, interruptReplayBatch, null);
    }

    public void enqueueNotificationSpeech(String text, boolean interruptReplayBatch, Runnable onFinished) {
        if (text == null || text.trim().isEmpty()) {
            if (onFinished != null) mainHandler.post(onFinished);
            return;
        }
        final String cleanText = text.trim();
        final String effectiveToken = "ntts_notif_" + utteranceCounter.incrementAndGet();
        mainHandler.post(() -> {
            if (interruptReplayBatch && isReplayBatchActive) {
                flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
                isReplayBatchActive = false;
                if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                    stopCurrentUtteranceOnlyOnMain();
                }
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            for (int i = 0; i < chunks.size(); i++) {
                boolean isStart = (i == 0);
                boolean isEnd = (i == chunks.size() - 1);
                notificationQueue.offer(new SpeechItem(TtsChannel.NOTIFICATION, chunks.get(i), effectiveToken, isStart, isEnd, isEnd ? onFinished : null));
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void replayNotificationBatchTenTimes(String text) {
        if (text == null || text.trim().isEmpty()) return;
        final String cleanText = text.trim();
        final String effectiveToken = "ntts_replay_" + utteranceCounter.incrementAndGet();
        mainHandler.post(() -> {
            flushCallbacksForClearedQueue(notificationQueue, TtsChannel.NOTIFICATION);
            isReplayBatchActive = true;
            if (nativeTtsSpeaking && activeTtsChannel == TtsChannel.NOTIFICATION) {
                stopCurrentUtteranceOnlyOnMain();
            }
            List<String> chunks = splitSpeechChunks(cleanText);
            int totalItems = 10 * chunks.size();
            int idx = 0;
            for (int i = 0; i < 10; i++) {
                for (String chunk : chunks) {
                    boolean isStart = (idx == 0);
                    boolean isEnd = (idx == totalItems - 1);
                    notificationQueue.offer(new SpeechItem(TtsChannel.NOTIFICATION, chunk, effectiveToken, isStart, isEnd, null));
                    idx++;
                }
            }
            scheduleDrainSpeechQueue();
        });
    }

    public void scheduleDrainSpeechQueue() {
        mainHandler.post(this::drainSpeechQueueOnMain);
    }

    private void drainSpeechQueueOnMain() {
        if (nativeTtsSpeaking || jsTtsSpeaking) {
            return;
        }
        if (commandMicBusy || micMode == MicMode.COMMAND_LISTENING) {
            return;
        }
        if (isPhoneCallInProgress()) {
            if (!assistantQueue.isEmpty() || !notificationQueue.isEmpty()) {
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 1500L);
            }
            return;
        }

        SpeechItem next = assistantQueue.poll();
        if (next == null) {
            if (ttsPausedByUser || micMode == MicMode.WAKE_LISTENING) {
                return;
            }
            next = notificationQueue.poll();
        }

        if (next == null) {
            wakeReleasePendingForSpeech = false;
            isReplayBatchActive = false;
            abandonAudioFocus();
            releaseSpeechWakeLock();
            return;
        }

        if (wakeAudioRecordActive) {
            long now = System.currentTimeMillis();
            if (!wakeReleasePendingForSpeech) {
                wakeReleasePendingForSpeech = true;
                wakeReleaseRequestedAtMs = now;
                requeueFront(next);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 80L);
                return;
            } else if ((now - wakeReleaseRequestedAtMs) < 480L) {
                requeueFront(next);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 80L);
                return;
            }
            wakeReleasePendingForSpeech = false;
        } else {
            wakeReleasePendingForSpeech = false;
        }

        if (sharedTts == null || !ttsReady) {
            requeueFront(next);
            ensureTtsInitializedOnMain();
            return;
        }

        speakItemOnMain(next);
    }

    private void requeueFront(SpeechItem item) {
        Queue<SpeechItem> target = item.channel == TtsChannel.ASSISTANT ? assistantQueue : notificationQueue;
        synchronized (target) {
            Deque<SpeechItem> temp = new ArrayDeque<>();
            temp.add(item);
            temp.addAll(target);
            target.clear();
            target.addAll(temp);
        }
    }

    private void speakItemOnMain(SpeechItem item) {
        clearTtsWatchdogOnMain();

        float liveVol01 = readConfiguredVolume01();
        if (liveVol01 <= 0.0f) {
            if (item.onFinished != null) {
                try {
                    item.onFinished.run();
                } catch (Exception ignored) {
                }
            }
            if (item.isGroupEnd && item.groupToken != null) {
                ViLuongBridgePlugin.emitNativeTtsState(
                    false,
                    item.channel.name().toLowerCase(Locale.ROOT),
                    item.groupToken,
                    ""
                );
            }
            scheduleDrainSpeechQueue();
            return;
        }

        requestSpeechAudioFocus();
        configureTtsEngineOnMain(sharedTts, item.channel);
        acquireSpeechWakeLock();

        String uttId = (item.channel == TtsChannel.ASSISTANT ? "vl_ai_" : "vl_notif_")
            + utteranceCounter.incrementAndGet()
            + "_"
            + System.currentTimeMillis();
        activeUtteranceId = uttId;
        activeUtteranceGroupToken = item.groupToken;
        activeUtteranceIsGroupEnd = item.isGroupEnd;
        activeUtteranceOnFinished = item.onFinished;
        activeUtteranceFinished.set(false);
        activeTtsChannel = item.channel;
        nativeTtsSpeaking = true;

        if (item.isGroupStart && item.groupToken != null) {
            ViLuongBridgePlugin.emitNativeTtsState(
                true,
                item.channel.name().toLowerCase(Locale.ROOT),
                item.groupToken,
                item.text
            );
        }
        if (item.channel == TtsChannel.ASSISTANT) {
            FloatingBubbleService.onNativeAssistantTtsStateChanged(true, item.text);
        }

        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, liveVol01);
        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
        params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, uttId);

        int result = TextToSpeech.ERROR;
        try {
            result = sharedTts.speak(item.text, TextToSpeech.QUEUE_ADD, params, uttId);
        } catch (Exception e) {
            Log.e(TAG, "sharedTts.speak exception", e);
        }

        if (result != TextToSpeech.SUCCESS) {
            activeUtteranceId = null;
            activeUtteranceGroupToken = null;
            activeUtteranceIsGroupEnd = true;
            activeUtteranceOnFinished = null;
            activeUtteranceFinished.set(true);
            nativeTtsSpeaking = false;
            activeTtsChannel = null;
            ttsReady = false;
            ttsInitializing = false;
            ttsListenerRegistered = false;
            if (item.retryCount < 2) {
                item.retryCount++;
                ensureTtsInitializedOnMain();
                requeueFront(item);
                mainHandler.postDelayed(this::scheduleDrainSpeechQueue, 450L);
            } else {
                if (item.onFinished != null) {
                    try {
                        item.onFinished.run();
                    } catch (Exception ignored) {
                    }
                }
                if (item.isGroupEnd && item.groupToken != null) {
                    String errMsg = !lastTtsError.isEmpty()
                        ? lastTtsError
                        : "Không phát được giọng nói qua Text-to-Speech Android.";
                    ViLuongBridgePlugin.emitNativeTtsState(
                        false,
                        item.channel.name().toLowerCase(Locale.ROOT),
                        item.groupToken,
                        "",
                        true,
                        errMsg
                    );
                }
                if (item.channel == TtsChannel.ASSISTANT) {
                    FloatingBubbleService.onNativeAssistantTtsStateChanged(false, "");
                }
                scheduleDrainSpeechQueue();
            }
            return;
        }

        float effectiveRate = readEffectiveSpeechRate(item.channel);
        long estimatedMs = (long) ((item.text.length() * 165.0) / Math.max(0.6f, effectiveRate)) + 7000L;
        long timeoutMs = Math.max(15000L, Math.min(90000L, estimatedMs));
        activeTtsWatchdogRunnable = () -> {
            if (uttId.equals(activeUtteranceId) && nativeTtsSpeaking) {
                Log.w(TAG, "TTS utterance watchdog triggered for " + uttId);
                try {
                    if (sharedTts != null) sharedTts.stop();
                } catch (Exception ignored) {
                }
                finishActiveUtteranceOnMain();
            }
        };
        mainHandler.postDelayed(activeTtsWatchdogRunnable, timeoutMs);
    }

    private float readConfiguredVolume01() {
        ensureTtsConfigLoaded();
        if (cachedTtsVolumePercent <= 0) {
            return 0.0f;
        }
        return Math.max(0.0f, Math.min(1.0f, cachedTtsVolumePercent / 100f));
    }

    private void clearTtsWatchdogOnMain() {
        if (activeTtsWatchdogRunnable != null) {
            mainHandler.removeCallbacks(activeTtsWatchdogRunnable);
            activeTtsWatchdogRunnable = null;
        }
    }

    private void requestSpeechAudioFocus() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (activeAudioFocusRequest == null) {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                    activeAudioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs)
                        .setOnAudioFocusChangeListener(audioFocusChangeListener, mainHandler)
                        .setAcceptsDelayedFocusGain(false)
                        .setWillPauseWhenDucked(false)
                        .build();
                }
                am.requestAudioFocus(activeAudioFocusRequest);
            } else {
                am.requestAudioFocus(audioFocusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception ignored) {
        }
    }

    private void abandonAudioFocus() {
        try {
            AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activeAudioFocusRequest != null) {
                am.abandonAudioFocusRequest(activeAudioFocusRequest);
            } else {
                am.abandonAudioFocus(audioFocusChangeListener);
            }
        } catch (Exception ignored) {
        }
    }

    private void acquireSpeechWakeLock() {
        try {
            if (speechWakeLock == null) {
                PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    speechWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::CoordinatorTtsLock");
                }
            }
            if (speechWakeLock != null && !speechWakeLock.isHeld()) {
                speechWakeLock.acquire(20000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseSpeechWakeLock() {
        if (speechWakeLock != null) {
            try {
                if (speechWakeLock.isHeld()) {
                    speechWakeLock.release();
                }
            } catch (Exception ignored) {
            }
        }
    }

    public void startCommandRecognition(CommandSpeechCallback callback) {
        startCommandRecognitionInternal(callback, false, 0, 0L);
    }

    public void startCommandRecognition(CommandSpeechCallback callback, long diagnosticSessionId) {
        startCommandRecognitionInternal(callback, false, 0, diagnosticSessionId);
    }

    public void startBackgroundCommandRecognition(CommandSpeechCallback callback) {
        startCommandRecognitionInternal(callback, true, 0, 0L);
    }

    private void logMicStep(long sessionId, int step, String stage, String detail) {
        Log.i(
            DIAG_TAG,
            "[VL_MIC_DIAG] ts=" + System.currentTimeMillis()
                + " sid=" + sessionId
                + " step=" + step + "/12"
                + " stage=" + stage
                + (detail != null && !detail.isEmpty() ? " " + detail : "")
        );
    }

    public void onMainActivityDestroy() {
        mainHandler.post(() -> {
            if (!commandOwnedByBackgroundBubble) {
                long prevSid = commandSessionCounter.get();
                commandSessionCounter.incrementAndGet();
                cancelCommandWatchdogOnMain();
                boolean hadCommand = commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
                commandMicBusy = false;
                if (hadCommand) {
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    abandonAudioFocus();
                    logMicStep(prevSid, 12, "activity_destroy_cleanup", "recognizer destroyed on UI thread");
                }
            }
        });
    }

    private void cancelCommandWatchdogOnMain() {
        if (commandWatchdogRunnable != null) {
            mainHandler.removeCallbacks(commandWatchdogRunnable);
            commandWatchdogRunnable = null;
        }
    }

    private void startCommandRecognitionInternal(CommandSpeechCallback callback, boolean ownedByBackgroundBubble) {
        startCommandRecognitionInternal(callback, ownedByBackgroundBubble, 0, 0L);
    }

    private void startCommandRecognitionInternal(
        CommandSpeechCallback callback,
        boolean ownedByBackgroundBubble,
        int waitRetries
    ) {
        startCommandRecognitionInternal(callback, ownedByBackgroundBubble, waitRetries, 0L);
    }

    private void startCommandRecognitionInternal(
        CommandSpeechCallback callback,
        boolean ownedByBackgroundBubble,
        int waitRetries,
        long diagnosticSessionId
    ) {
        mainHandler.post(() -> {
            final long requestedLogSessionId = diagnosticSessionId > 0L
                ? diagnosticSessionId
                : Math.max(1L, commandSessionCounter.get() + 1L);
            logMicStep(requestedLogSessionId, 1, "start_requested", "ownedByBgBubble=" + ownedByBackgroundBubble + " wakeActive=" + wakeAudioRecordActive);

            boolean hasPerm = appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            logMicStep(requestedLogSessionId, 2, "permission_check", "RECORD_AUDIO=" + hasPerm);
            if (!hasPerm) {
                if (callback != null) callback.onError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
                return;
            }

            // A single command-recognition session owns SpeechRecognizer at a time.
            // This also protects against simultaneous requests from the tab and bubble.
            if (commandMicBusy || micMode == MicMode.COMMAND_LISTENING) {
                logMicStep(requestedLogSessionId, 12, "command_mic_already_owned",
                    "ownerBackgroundBubble=" + commandOwnedByBackgroundBubble);
                if (callback != null) callback.onError(SpeechRecognizer.ERROR_RECOGNIZER_BUSY);
                return;
            }

            if (wakeAudioRecordActive && waitRetries < MAX_WAKE_MIC_RELEASE_RETRIES) {
                wakeReleasePendingForSpeech = true;
                AiForegroundService.setWakeListenerPaused(true);
                mainHandler.postDelayed(() -> startCommandRecognitionInternal(callback, ownedByBackgroundBubble, waitRetries + 1, diagnosticSessionId), WAKE_MIC_RELEASE_RETRY_MS);
                return;
            }
            if (wakeAudioRecordActive) {
                // Fail closed: a second recognizer must not contend with a recorder
                // that has not confirmed release. The normal callback path reports
                // the failure and restores the appropriate wake/listening state.
                wakeReleasePendingForSpeech = false;
                logMicStep(requestedLogSessionId, 12, "wake_mic_release_timeout",
                    "AudioRecord still active after " + MAX_WAKE_MIC_RELEASE_RETRIES + " retries; SpeechRecognizer not started");
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_RECOGNIZER_BUSY);
                }
                scheduleDrainSpeechQueue();
                return;
            }
            wakeReleasePendingForSpeech = false;

            cancelWakeTimeoutOnMain();
            cancelCommandWatchdogOnMain();
            wakeSessionCounter.incrementAndGet();
            lastWakeNoMatchAtMs = 0L;
            consecutiveWakeNoMatchCount = 0;
            if (jsTtsWatchdogRunnable != null) {
                mainHandler.removeCallbacks(jsTtsWatchdogRunnable);
                jsTtsWatchdogRunnable = null;
            }
            jsTtsSpeaking = false;
            if (nativeTtsSpeaking) {
                stopCurrentUtteranceOnlyOnMain();
            }
            abandonAudioFocus();
            logMicStep(requestedLogSessionId, 3, "tts_stopped_and_focus_abandoned", "nativeSpeaking=" + nativeTtsSpeaking);

            boolean recAvailable = SpeechRecognizer.isRecognitionAvailable(appContext);
            logMicStep(requestedLogSessionId, 4, "recognition_available_check", "available=" + recAvailable);
            if (!recAvailable) {
                if (callback != null) callback.onError(SpeechRecognizer.ERROR_CLIENT);
                scheduleDrainSpeechQueue();
                return;
            }

            commandMicBusy = true;
            commandOwnedByBackgroundBubble = ownedByBackgroundBubble;
            micMode = MicMode.COMMAND_LISTENING;
            final long sessionId = commandSessionCounter.incrementAndGet();
            final long logSessionId = diagnosticSessionId > 0L ? diagnosticSessionId : sessionId;

            destroyActiveRecognizerOnMain();

            commandWatchdogRunnable = () -> {
                if (commandSessionCounter.get() == sessionId && (commandMicBusy || micMode == MicMode.COMMAND_LISTENING)) {
                    logMicStep(logSessionId, 12, "command_watchdog_timeout", "releasing hung SpeechRecognizer");
                    commandSessionCounter.incrementAndGet();
                    destroyActiveRecognizerOnMain();
                    commandMicBusy = false;
                    commandOwnedByBackgroundBubble = false;
                    micMode = MicMode.IDLE;
                    abandonAudioFocus();
                    if (callback != null) {
                        callback.onError(SpeechRecognizer.ERROR_SPEECH_TIMEOUT);
                    }
                    scheduleDrainSpeechQueue();
                }
            };
            mainHandler.postDelayed(commandWatchdogRunnable, COMMAND_WATCHDOG_MS);

            try {
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                logMicStep(logSessionId, 5, "recognizer_created", "fallback=" + preferDefaultRecognizerFallback);
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean terminated = false;
                    private boolean audioReceivedEmitted = false;
                    private String lastPartialText = "";

                    private boolean isStale() {
                        return terminated || commandSessionCounter.get() != sessionId;
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        if (isStale()) return;
                        logMicStep(logSessionId, 7, "onReadyForSpeech", "");
                        if (callback != null) {
                            callback.onReady();
                        }
                    }

                    @Override
                    public void onBeginningOfSpeech() {
                        if (isStale()) return;
                        logMicStep(logSessionId, 8, "onBeginningOfSpeech", "");
                        if (!audioReceivedEmitted) {
                            audioReceivedEmitted = true;
                            logMicStep(logSessionId, 9, "audio_received", "source=beginning_of_speech");
                            if (callback != null) {
                                callback.onAudioReceived();
                            }
                        }
                        if (callback != null) {
                            callback.onBeginningOfSpeech();
                        }
                    }

                    @Override
                    public void onRmsChanged(float rmsdB) {
                        if (isStale()) return;
                        if (!audioReceivedEmitted) {
                            audioReceivedEmitted = true;
                            logMicStep(logSessionId, 9, "audio_received", "source=rms rms=" + rmsdB);
                            if (callback != null) {
                                callback.onAudioReceived();
                            }
                        }
                        if (callback != null) {
                            callback.onRmsChanged(rmsdB);
                        }
                    }

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (isStale()) return;
                        terminated = true;
                        cancelCommandWatchdogOnMain();
                        logMicStep(logSessionId, 12, "onError", "code=" + error + " partialLen=" + lastPartialText.length());
                        if (error == SpeechRecognizer.ERROR_CLIENT
                            || error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED
                            || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                            preferDefaultRecognizerFallback = !preferDefaultRecognizerFallback;
                        }
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        commandOwnedByBackgroundBubble = false;
                        micMode = MicMode.IDLE;

                        boolean hasPartial = !lastPartialText.trim().isEmpty();
                        if (hasPartial && (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)) {
                            if (callback != null) {
                                callback.onResult(lastPartialText.trim());
                                callback.onEnded();
                            }
                        } else if (callback != null) {
                            callback.onError(error);
                        }

                        if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                            abandonAudioFocus();
                        }
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (isStale()) return;
                        terminated = true;
                        cancelCommandWatchdogOnMain();
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        commandOwnedByBackgroundBubble = false;
                        micMode = MicMode.IDLE;
                        ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                        if ((text == null || text.trim().isEmpty()) && !lastPartialText.trim().isEmpty()) {
                            text = lastPartialText.trim();
                        }
                        logMicStep(logSessionId, 11, "onResults", "len=" + text.length());
                        if (callback != null) {
                            callback.onResult(text);
                            callback.onEnded();
                        }
                        logMicStep(logSessionId, 12, "result_dispatched", "transcriptLen=" + text.length());
                        if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                            abandonAudioFocus();
                        }
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (isStale() || callback == null) return;
                        ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (matches != null && !matches.isEmpty()) {
                            String partial = matches.get(0);
                            if (partial != null && !partial.trim().isEmpty()) {
                                lastPartialText = partial.trim();
                                logMicStep(logSessionId, 10, "onPartialResults", "len=" + lastPartialText.length());
                                callback.onPartial(partial);
                            }
                        }
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {}
                });

                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.getPackageName());
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 3200L);
                recIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2600L);
                activeRecognizer.startListening(recIntent);
                logMicStep(logSessionId, 6, "start_listening_called", "lang=vi-VN partial=true");
            } catch (Exception e) {
                logMicStep(logSessionId, 12, "start_listening_exception", e.getMessage() != null ? e.getMessage() : "exception");
                cancelCommandWatchdogOnMain();
                preferDefaultRecognizerFallback = !preferDefaultRecognizerFallback;
                destroyActiveRecognizerOnMain();
                commandMicBusy = false;
                commandOwnedByBackgroundBubble = false;
                micMode = MicMode.IDLE;
                abandonAudioFocus();
                if (callback != null) {
                    callback.onError(SpeechRecognizer.ERROR_CLIENT);
                }
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void stopCommandRecognition() {
        stopCommandRecognitionInternal(false);
    }

    public void stopBackgroundCommandRecognition() {
        stopCommandRecognitionInternal(true);
    }

    private void stopCommandRecognitionInternal(boolean onlyIfBackgroundBubble) {
        mainHandler.post(() -> {
            if (onlyIfBackgroundBubble && !commandOwnedByBackgroundBubble) {
                return;
            }
            long prevSid = commandSessionCounter.get();
            commandSessionCounter.incrementAndGet();
            cancelCommandWatchdogOnMain();
            boolean wasCommand = commandMicBusy || micMode == MicMode.COMMAND_LISTENING;
            commandMicBusy = false;
            commandOwnedByBackgroundBubble = false;
            if (micMode == MicMode.COMMAND_LISTENING) {
                destroyActiveRecognizerOnMain();
                micMode = MicMode.IDLE;
            }
            if (wasCommand) {
                logMicStep(prevSid, 12, "stopped_cleanup", "onlyBg=" + onlyIfBackgroundBubble);
                if (!nativeTtsSpeaking && assistantQueue.isEmpty() && notificationQueue.isEmpty()) {
                    abandonAudioFocus();
                }
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void startWakeRecognitionWindow(long timeoutMs, WakeWordCallback callback) {
        mainHandler.post(() -> {
            if (shouldSuppressWakeAudio()
                || !AiForegroundService.isWakeWordListeningActive()
                || appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
                || !SpeechRecognizer.isRecognitionAvailable(appContext)) {
                if (callback != null) callback.onFinishedWithoutWake();
                return;
            }

            micMode = MicMode.WAKE_LISTENING;
            final long wakeId = wakeSessionCounter.incrementAndGet();
            final boolean[] finished = new boolean[]{false};

            cancelWakeTimeoutOnMain();
            activeWakeTimeoutRunnable = () -> {
                if (!finished[0] && wakeSessionCounter.get() == wakeId) {
                    finished[0] = true;
                    lastWakeNoMatchAtMs = System.currentTimeMillis();
                    consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                    destroyActiveRecognizerOnMain();
                    micMode = MicMode.IDLE;
                    if (callback != null) callback.onFinishedWithoutWake();
                    scheduleDrainSpeechQueue();
                }
            };

            destroyActiveRecognizerOnMain();

            try {
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private void checkCandidate(String text, boolean isFinal) {
                        if (finished[0] || wakeSessionCounter.get() != wakeId || text == null || text.trim().isEmpty()) {
                            return;
                        }
                        if (AiForegroundService.isExactWakeWord(text)) {
                            String remainder = AiForegroundService.extractAfterWakeWord(text);
                            if (AiForegroundService.isEndConversationCommand(remainder)) {
                                return;
                            }
                            finished[0] = true;
                            lastWakeNoMatchAtMs = 0L;
                            consecutiveWakeNoMatchCount = 0;
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onWakeConfirmed(text, remainder);
                        } else if (isFinal) {
                            finished[0] = true;
                            lastWakeNoMatchAtMs = System.currentTimeMillis();
                            consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onFinishedWithoutWake();
                            scheduleDrainSpeechQueue();
                        }
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {}

                    @Override
                    public void onBeginningOfSpeech() {}

                    @Override
                    public void onRmsChanged(float rmsdB) {}

                    @Override
                    public void onBufferReceived(byte[] buffer) {}

                    @Override
                    public void onEndOfSpeech() {}

                    @Override
                    public void onError(int error) {
                        if (!finished[0] && wakeSessionCounter.get() == wakeId) {
                            finished[0] = true;
                            lastWakeNoMatchAtMs = System.currentTimeMillis();
                            consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                            cancelWakeTimeoutOnMain();
                            destroyActiveRecognizerOnMain();
                            micMode = MicMode.IDLE;
                            if (callback != null) callback.onFinishedWithoutWake();
                            scheduleDrainSpeechQueue();
                        }
                    }

                    @Override
                    public void onResults(Bundle results) {
                        ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        String text = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                        checkCandidate(text, true);
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                        if (matches != null && !matches.isEmpty()) {
                            checkCandidate(matches.get(0), false);
                        }
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {}
                });

                Intent recIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                recIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.getPackageName());
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                recIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                recIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                activeRecognizer.startListening(recIntent);
                mainHandler.postDelayed(activeWakeTimeoutRunnable, timeoutMs);
            } catch (Exception e) {
                finished[0] = true;
                lastWakeNoMatchAtMs = System.currentTimeMillis();
                consecutiveWakeNoMatchCount = Math.min(8, consecutiveWakeNoMatchCount + 1);
                cancelWakeTimeoutOnMain();
                destroyActiveRecognizerOnMain();
                micMode = MicMode.IDLE;
                if (callback != null) callback.onFinishedWithoutWake();
                scheduleDrainSpeechQueue();
            }
        });
    }

    public void startSystemRecognitionBridge(Intent recognizerIntent, RecognitionListener delegateListener) {
        mainHandler.post(() -> {
            if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_CLIENT);
                return;
            }

            cancelWakeTimeoutOnMain();
            cancelCommandWatchdogOnMain();
            if (nativeTtsSpeaking) {
                stopCurrentUtteranceOnlyOnMain();
            }

            commandMicBusy = true;
            micMode = MicMode.COMMAND_LISTENING;
            final long sessionId = commandSessionCounter.incrementAndGet();
            destroyActiveRecognizerOnMain();

            try {
                activeRecognizer = createPlatformSpeechRecognizerOnMain();
                activeRecognizer.setRecognitionListener(new RecognitionListener() {
                    private boolean terminated = false;

                    private boolean isStale() {
                        return terminated || commandSessionCounter.get() != sessionId;
                    }

                    @Override
                    public void onReadyForSpeech(Bundle params) {
                        if (!isStale() && delegateListener != null) delegateListener.onReadyForSpeech(params);
                    }

                    @Override
                    public void onBeginningOfSpeech() {
                        if (!isStale() && delegateListener != null) delegateListener.onBeginningOfSpeech();
                    }

                    @Override
                    public void onRmsChanged(float rmsdB) {
                        if (!isStale() && delegateListener != null) delegateListener.onRmsChanged(rmsdB);
                    }

                    @Override
                    public void onBufferReceived(byte[] buffer) {
                        if (!isStale() && delegateListener != null) delegateListener.onBufferReceived(buffer);
                    }

                    @Override
                    public void onEndOfSpeech() {
                        if (!isStale() && delegateListener != null) delegateListener.onEndOfSpeech();
                    }

                    @Override
                    public void onError(int error) {
                        if (isStale()) return;
                        terminated = true;
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        micMode = MicMode.IDLE;
                        if (delegateListener != null) delegateListener.onError(error);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onResults(Bundle results) {
                        if (isStale()) return;
                        terminated = true;
                        destroyActiveRecognizerOnMain();
                        commandMicBusy = false;
                        micMode = MicMode.IDLE;
                        if (delegateListener != null) delegateListener.onResults(results);
                        scheduleDrainSpeechQueue();
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        if (!isStale() && delegateListener != null) delegateListener.onPartialResults(partialResults);
                    }

                    @Override
                    public void onEvent(int eventType, Bundle params) {
                        if (!isStale() && delegateListener != null) delegateListener.onEvent(eventType, params);
                    }
                });

                Intent recIntent = recognizerIntent != null
                    ? new Intent(recognizerIntent)
                    : new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                if (!recIntent.hasExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL)) {
                    recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                }
                if (!recIntent.hasExtra(RecognizerIntent.EXTRA_LANGUAGE)) {
                    recIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "vi-VN");
                }
                activeRecognizer.startListening(recIntent);
            } catch (Exception e) {
                destroyActiveRecognizerOnMain();
                commandMicBusy = false;
                micMode = MicMode.IDLE;
                if (delegateListener != null) delegateListener.onError(SpeechRecognizer.ERROR_CLIENT);
                scheduleDrainSpeechQueue();
            }
        });
    }

    private SpeechRecognizer createPlatformSpeechRecognizerOnMain() {
        try {
            PackageManager pm = appContext.getPackageManager();
            List<ResolveInfo> services = pm.queryIntentServices(
                new Intent(RecognitionService.SERVICE_INTERFACE),
                0
            );
            String myPkg = appContext.getPackageName();
            ComponentName gsa = null;
            ComponentName aiai = null;
            ComponentName firstExternal = null;

            if (services != null) {
                for (ResolveInfo info : services) {
                    if (info == null || info.serviceInfo == null) continue;
                    String pkg = info.serviceInfo.packageName;
                    String name = info.serviceInfo.name;
                    if (pkg == null || name == null || pkg.equals(myPkg)) {
                        continue;
                    }
                    ComponentName candidate = new ComponentName(pkg, name);
                    if (firstExternal == null) {
                        firstExternal = candidate;
                    }
                    if ("com.google.android.googlequicksearchbox".equals(pkg) && gsa == null) {
                        gsa = candidate;
                    } else if ("com.google.android.as".equals(pkg) && aiai == null) {
                        aiai = candidate;
                    }
                }
            }

            if (preferDefaultRecognizerFallback) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)) {
                    try {
                        return SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext);
                    } catch (Exception ignored) {
                    }
                }
                if (firstExternal != null) {
                    return SpeechRecognizer.createSpeechRecognizer(appContext, firstExternal);
                }
            }

            ComponentName chosen = gsa != null
                ? gsa
                : (aiai != null ? aiai : firstExternal);
            if (chosen != null) {
                Log.i(TAG, "Using platform RecognitionService: " + chosen.flattenToShortString());
                return SpeechRecognizer.createSpeechRecognizer(appContext, chosen);
            }
        } catch (Exception ignored) {
        }
        return SpeechRecognizer.createSpeechRecognizer(appContext);
    }

    private void cancelWakeTimeoutOnMain() {
        if (activeWakeTimeoutRunnable != null) {
            mainHandler.removeCallbacks(activeWakeTimeoutRunnable);
            activeWakeTimeoutRunnable = null;
        }
    }

    private void destroyActiveRecognizerOnMain() {
        if (activeRecognizer != null) {
            try {
                activeRecognizer.cancel();
            } catch (Exception ignored) {
            }
            try {
                activeRecognizer.destroy();
            } catch (Exception ignored) {
            }
            activeRecognizer = null;
        }
    }
                }
                                         
