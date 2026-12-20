package com.viluong.ai.business;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaMetadata;
import android.media.MediaRecorder;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONObject;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Persistent 24/7 Foreground Service for background wake-word listening ("OK trợ lý" / "Hey Vĩ Lương"),
 * NotificationListenerService keep-alive, hardware Proximity pocket detection, and MediaSession controls.
 */
public class AiForegroundService extends Service implements SensorEventListener {
    private static final String TAG = "AiForegroundService";
    private static final String CHANNEL_ID = "viluong_ai_247";
    private static final String MEDIA_CHANNEL_ID = "viluong_media_playback";
    private static final int MEDIA_NOTIF_ID = 1002;
    private static final long MIC_FGS_RETRY_COOLDOWN_MS = 15000L;
    private static final String PREFS_NAME = "vl_wake_service_prefs";
    private static final String KEY_ASSISTANT_ENABLED = "assistant_master_enabled";
    private static final String KEY_LOCK_ENABLED = "lock_screen_assistant_enabled";
    private static final String KEY_WAKE_WORD_ENABLED = "wake_word_master_enabled";
    private static final String KEY_MIC_PAUSED = "assistant_mic_manually_paused";
    private static final String KEY_TING_SOUND_ENABLED = "ting_sound_enabled";
    private static final String KEY_POCKET_DETECTION_ENABLED = "pocket_detection_enabled";
    private static final String KEY_SENSITIVITY_BOOST = "sensitivity_boost_percent";
    private static final String KEY_MIN_NOISE_DB = "min_noise_db";
    private static final String KEY_BUBBLE_TIMEOUT_MS = "bubble_silence_timeout_ms";
    private static final String KEY_CUSTOM_WAKE_WORD = "custom_wake_word";
    public static final String KEY_QS_OK_ASSISTANT_ENABLED = "pref_ok_assistant_enabled";
    public static volatile String customWakeWord = "OK trợ lý";

    public static final String EXTRA_FROM_BOOT = "vl_from_boot";
    public static final String ACTION_SHOW_BUBBLE = "com.viluong.ai.business.ACTION_SHOW_BUBBLE";
    public static final String ACTION_HIDE_BUBBLE = "com.viluong.ai.business.ACTION_HIDE_BUBBLE";
    public static final String ACTION_KEEP_NOTIF_ALIVE = "com.viluong.ai.business.ACTION_KEEP_NOTIF_ALIVE";
    public static final String ACTION_MEDIA_PREV = "com.viluong.ai.business.ACTION_MEDIA_PREV";
    public static final String ACTION_MEDIA_PLAY_PAUSE = "com.viluong.ai.business.ACTION_MEDIA_PLAY_PAUSE";
    public static final String ACTION_MEDIA_NEXT = "com.viluong.ai.business.ACTION_MEDIA_NEXT";
    public static final String ACTION_MEDIA_CLOSE = "com.viluong.ai.business.ACTION_MEDIA_CLOSE";

    public static volatile boolean assistantMasterEnabled = true;
    private static volatile boolean quickSettingsAssistantEnabled = true;
    public static volatile boolean lockScreenAssistantEnabled = true;
    public static volatile boolean wakeWordMasterEnabled = true;
    public static volatile boolean micManuallyPaused = false;
    public static volatile boolean tingSoundEnabled = true;
    public static volatile boolean pocketDetectionEnabled = false;
    public static volatile boolean inPocketPaused = false;
    public static volatile int sensitivityBoostPercent = 0;
    public static volatile int minNoiseDb = 40;
    public static volatile long bubbleSilenceTimeoutMs = FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS;

    private static volatile boolean wakeListenerPaused = false;
    private static volatile boolean micWasEnabledBeforePocket = false;
    private static volatile AiForegroundService activeService;

    private static volatile boolean mediaActive = false;
    private static volatile boolean mediaPlaying = false;
    private static volatile String mediaTitle = "";
    private static volatile String mediaArtist = "";
    private static volatile long mediaPositionMs = 0L;
    private static volatile long mediaDurationMs = 0L;

    private volatile boolean foregroundStarted = false;
    private volatile boolean micFgsActive = false;
    private volatile long lastMicFgsFailureAtMs = 0L;
    private boolean notifKeepAliveScheduled = false;

    private static volatile boolean audioRecordHealthy = false;
    private static volatile String lastAudioRecordError = "";
    private static volatile long lastWakeTriggerAtMs = 0L;
    private static volatile String lastWakeTranscript = "";
    private static volatile long audioRecordReadSuccessCount = 0L;
    private static volatile long audioRecordZeroReadCount = 0L;
    private static volatile long audioRecordReadErrorCount = 0L;
    private static volatile long audioRecordOpenCount = 0L;
    private static volatile String audioRecordActiveSource = "Chưa mở";

    private PowerManager.WakeLock wakeLock;
    private Handler mainHandler;
    private volatile boolean monitoringAudio = false;
    private volatile boolean wakeCheckInProgress = false;
    private Thread audioMonitorThread;

    private SensorManager sensorManager;
    private Sensor proximitySensor;
    private boolean proximityListenerRegistered = false;
    private MediaSession mediaSession;

    public static boolean isWakeWordListeningActive() {
        return quickSettingsAssistantEnabled
            && assistantMasterEnabled
            && wakeWordMasterEnabled
            && !micManuallyPaused
            && !wakeListenerPaused
            && !inPocketPaused;
    }

    public static boolean isBackgroundAssistantToggleActive() {
        return quickSettingsAssistantEnabled
            && assistantMasterEnabled
            && wakeWordMasterEnabled
            && !micManuallyPaused;
    }

    public static boolean isAudioRecordHealthy() {
        return audioRecordHealthy;
    }

    public static String getLastAudioRecordError() {
        return lastAudioRecordError != null ? lastAudioRecordError : "";
    }
    public static long getAudioRecordReadSuccessCount() { return audioRecordReadSuccessCount; }
    public static long getAudioRecordZeroReadCount() { return audioRecordZeroReadCount; }
    public static long getAudioRecordReadErrorCount() { return audioRecordReadErrorCount; }
    public static long getAudioRecordOpenCount() { return audioRecordOpenCount; }
    public static String getAudioRecordActiveSource() { return audioRecordActiveSource; }

    public static boolean isMonitoringAudioActive() {
        AiForegroundService svc = activeService;
        return svc != null && svc.monitoringAudio;
    }

    public static long getLastWakeTriggerAtMs() {
        return lastWakeTriggerAtMs;
    }

    public static String getLastWakeTranscript() {
        return lastWakeTranscript != null ? lastWakeTranscript : "";
    }

    public static boolean isWaitingForWakeWordNow(Context context) {
        if (context == null) return false;
        boolean hasMic = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        return hasMic
            && isWakeWordListeningActive()
            && activeService != null
            && activeService.monitoringAudio
            && audioRecordHealthy;
    }

    public static boolean shouldRunForegroundServiceOnBoot(Context context) {
        loadConfig(context);
        return isBackgroundAssistantToggleActive()
            || (NotificationReaderService.isReaderEnabled(context)
                && NotificationReaderService.isNotificationAccessGranted(context));
    }

    public static boolean isProximitySensorAvailable(Context context) {
        if (context == null) return false;
        try {
            SensorManager sm = (SensorManager) context.getApplicationContext().getSystemService(Context.SENSOR_SERVICE);
            return sm != null && sm.getDefaultSensor(Sensor.TYPE_PROXIMITY) != null;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static void loadConfig(Context context) {
        if (context == null) return;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            assistantMasterEnabled = prefs.getBoolean(KEY_ASSISTANT_ENABLED, true);
            lockScreenAssistantEnabled = prefs.getBoolean(KEY_LOCK_ENABLED, true);
            wakeWordMasterEnabled = prefs.getBoolean(KEY_WAKE_WORD_ENABLED, lockScreenAssistantEnabled);
            micManuallyPaused = prefs.getBoolean(KEY_MIC_PAUSED, false);
            boolean legacyAssistantEnabled = assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused;
            quickSettingsAssistantEnabled = prefs.getBoolean(KEY_QS_OK_ASSISTANT_ENABLED, legacyAssistantEnabled);
            tingSoundEnabled = prefs.getBoolean(KEY_TING_SOUND_ENABLED, true);
            pocketDetectionEnabled = prefs.getBoolean(KEY_POCKET_DETECTION_ENABLED, false);
            sensitivityBoostPercent = prefs.getInt(KEY_SENSITIVITY_BOOST, 0);
            minNoiseDb = prefs.getInt(KEY_MIN_NOISE_DB, 40);
            bubbleSilenceTimeoutMs = FloatingBubbleService.clampSilenceTimeout(
                prefs.getLong(KEY_BUBBLE_TIMEOUT_MS, FloatingBubbleService.DEFAULT_SILENCE_TIMEOUT_MS)
            );
            String savedWake = prefs.getString(KEY_CUSTOM_WAKE_WORD, "OK trợ lý");
            if (savedWake != null && savedWake.trim().length() >= 2 && savedWake.trim().length() <= 40) {
                customWakeWord = savedWake.trim();
            } else {
                customWakeWord = "OK trợ lý";
            }
            if (!pocketDetectionEnabled) {
                inPocketPaused = false;
                micWasEnabledBeforePocket = false;
            }
            wakeListenerPaused = !quickSettingsAssistantEnabled || !assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused;
        } catch (Exception ignored) {
        }
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, null, enabled);
    }

    public static void saveConfig(
        Context context,
        boolean enabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord
    ) {
        saveConfig(context, enabled, sensitivityBoost, noiseDb, silenceTimeoutMs, wakeWord, enabled);
    }

    public static void saveConfig(
        Context context,
        boolean lockEnabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord,
        boolean wakeMasterEnabled
    ) {
        saveFullConfig(
            context,
            assistantMasterEnabled,
            lockEnabled,
            wakeMasterEnabled,
            micManuallyPaused,
            tingSoundEnabled,
            pocketDetectionEnabled,
            sensitivityBoost,
            noiseDb,
            silenceTimeoutMs,
            wakeWord
        );
    }

    public static void saveFullConfig(
        Context context,
        boolean masterEnabled,
        boolean lockEnabled,
        boolean wakeMasterEnabled,
        boolean micPaused,
        boolean tingEnabled,
        boolean pocketEnabled,
        int sensitivityBoost,
        int noiseDb,
        long silenceTimeoutMs,
        String wakeWord
    ) {
        assistantMasterEnabled = masterEnabled;
        lockScreenAssistantEnabled = lockEnabled;
        wakeWordMasterEnabled = wakeMasterEnabled;
        micManuallyPaused = micPaused;
        quickSettingsAssistantEnabled = masterEnabled && wakeMasterEnabled && !micPaused;
        tingSoundEnabled = tingEnabled;
        pocketDetectionEnabled = pocketEnabled;
        if (!pocketEnabled) {
            inPocketPaused = false;
            micWasEnabledBeforePocket = false;
        }
        sensitivityBoostPercent = Math.max(-40, Math.min(80, sensitivityBoost));
        minNoiseDb = Math.max(20, Math.min(75, noiseDb));
        if (silenceTimeoutMs > 0L) {
            bubbleSilenceTimeoutMs = FloatingBubbleService.clampSilenceTimeout(silenceTimeoutMs);
        }
        if (wakeWord != null) {
            String cleaned = wakeWord.replaceAll("\\s+", " ").trim();
            customWakeWord = (cleaned.length() >= 2 && cleaned.length() <= 40) ? cleaned : "OK trợ lý";
        }
        if (context != null) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit()
                    .putBoolean(KEY_ASSISTANT_ENABLED, assistantMasterEnabled)
                    .putBoolean(KEY_LOCK_ENABLED, lockScreenAssistantEnabled)
                    .putBoolean(KEY_WAKE_WORD_ENABLED, wakeWordMasterEnabled)
                    .putBoolean(KEY_QS_OK_ASSISTANT_ENABLED, quickSettingsAssistantEnabled)
                    .putBoolean(KEY_MIC_PAUSED, micManuallyPaused)
                    .putBoolean(KEY_TING_SOUND_ENABLED, tingSoundEnabled)
                    .putBoolean(KEY_POCKET_DETECTION_ENABLED, pocketDetectionEnabled)
                    .putInt(KEY_SENSITIVITY_BOOST, sensitivityBoostPercent)
                    .putInt(KEY_MIN_NOISE_DB, minNoiseDb)
                    .putLong(KEY_BUBBLE_TIMEOUT_MS, bubbleSilenceTimeoutMs)
                    .putString(KEY_CUSTOM_WAKE_WORD, customWakeWord)
                    .commit();
            } catch (Exception ignored) {
            }
        }
        syncWakePauseFromSavedState();
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(() -> {
                svc.syncProximitySensorRegistrationOnMain();
                if (isWakeWordListeningActive()) {
                    svc.startLowPowerNoiseGateLoop();
                }
                svc.refreshPersistentNotificationOnMain();
            });
        }
    }

    public static void setPocketDetectionEnabled(Context context, boolean enabled) {
        pocketDetectionEnabled = enabled;
        if (!enabled) {
            inPocketPaused = false;
            micWasEnabledBeforePocket = false;
        }
        if (context != null) {
            try {
                SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                prefs.edit().putBoolean(KEY_POCKET_DETECTION_ENABLED, enabled).commit();
            } catch (Exception ignored) {
            }
        }
        syncWakePauseFromSavedState();
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::syncProximitySensorRegistrationOnMain);
        }
    }

    public static void syncWakePauseFromSavedState() {
        boolean shouldPause = !quickSettingsAssistantEnabled
            || !assistantMasterEnabled
            || !wakeWordMasterEnabled
            || micManuallyPaused
            || inPocketPaused
            || FloatingBubbleService.isSessionActive();
        wakeListenerPaused = shouldPause;
        AiForegroundService svc = activeService;
        if (svc != null) {
            AudioCoordinator coord = AudioCoordinator.getInstance(svc);
            coord.setWakeListenerPaused(shouldPause);
            if (shouldPause) {
                svc.wakeCheckInProgress = false;
                if (micManuallyPaused || !quickSettingsAssistantEnabled || !assistantMasterEnabled || !wakeWordMasterEnabled) {
                    coord.stopCommandRecognition();
                    svc.stopWakeAudioLoopAndReleaseMic();
                }
                if (!quickSettingsAssistantEnabled || !assistantMasterEnabled || !wakeWordMasterEnabled) {
                    AdaptiveVoiceDiagnosticProbe.recordTransition(
                        AdaptiveVoiceDiagnosticProbe.MODE_PAUSED,
                        !assistantMasterEnabled
                            ? "Trợ lý đang tắt"
                            : (!wakeWordMasterEnabled
                                ? "Đã tắt nhận lệnh OK trợ lý"
                                : (micManuallyPaused
                                    ? "Micro đang tạm dừng"
                                    : "OK Trợ lý AI đang tắt trong Quick Settings"))
                    );
                } else if (micManuallyPaused) {
                    AdaptiveVoiceDiagnosticProbe.recordTransition(
                        AdaptiveVoiceDiagnosticProbe.MODE_PAUSED,
                        "Micro đang tạm dừng"
                    );
                } else if (inPocketPaused) {
                    AdaptiveVoiceDiagnosticProbe.recordTransition(
                        AdaptiveVoiceDiagnosticProbe.MODE_PAUSED,
                        "Đang tạm nghỉ trong túi (cảm biến tiệm cận)"
                    );
                }
            } else {
                svc.startLowPowerNoiseGateLoop();
            }
            if (svc.mainHandler != null) {
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, null);
                    svc.refreshPersistentNotificationOnMain();
                });
            }
        }
    }

    private void stopWakeAudioLoopAndReleaseMic() {
        monitoringAudio = false;
        audioRecordHealthy = false;
        Thread t = audioMonitorThread;
        if (t != null) {
            t.interrupt();
        }
    }

    public static boolean setBackgroundAssistantEnabled(Context context, boolean enabled, String reason) {
        if (context == null) return false;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);

        boolean nextMicPaused = enabled ? false : micManuallyPaused;
        saveFullConfig(
            appCtx,
            assistantMasterEnabled,
            lockScreenAssistantEnabled,
            enabled,
            nextMicPaused,
            tingSoundEnabled,
            pocketDetectionEnabled,
            sensitivityBoostPercent,
            minNoiseDb,
            bubbleSilenceTimeoutMs,
            customWakeWord
        );

        String safeReason = (reason != null && !reason.trim().isEmpty()) ? reason.trim() : (enabled ? "toggle_on" : "toggle_off");

        if (!enabled) {
            wakeListenerPaused = true;
            AiForegroundService activeSvc = activeService;
            if (activeSvc != null) {
                activeSvc.wakeCheckInProgress = false;
            }
            audioRecordHealthy = false;
            lastAudioRecordError = "";
            AdaptiveVoiceDiagnosticProbe.recordTransition(
                AdaptiveVoiceDiagnosticProbe.MODE_PAUSED,
                "Đã tắt chế độ nghe câu gọi nền (" + safeReason + "). Đọc thông báo vẫn hoạt động độc lập."
            );

            AiForegroundService svc = activeService;
            if (svc != null) {
                svc.stopWakeAudioLoopAndReleaseMic();
                boolean keepForNotifOrMedia = NotificationReaderService.isReaderEnabled(appCtx) || mediaActive;
                if (keepForNotifOrMedia) {
                    if (svc.mainHandler != null) {
                        svc.mainHandler.post(() -> {
                            svc.ensureForegroundStartedSafely(false, ACTION_KEEP_NOTIF_ALIVE);
                            svc.refreshPersistentNotificationOnMain();
                        });
                    }
                } else {
                    try {
                        appCtx.stopService(new Intent(appCtx, AiForegroundService.class));
                    } catch (Exception ignored) {
                    }
                }
            }
            FloatingBubbleService.dismissSession(appCtx, 0L);
            reconcileBackgroundService(appCtx, safeReason);
            QuickAssistantTileService.requestTileSync(appCtx);
            NotificationReaderTileService.requestTileSync(appCtx);
            ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(appCtx, safeReason);
            ViLuongBridgePlugin.emitQuickSettingsFeatureStateChanged(appCtx, safeReason);
            return true;
        }

        boolean hasMic = appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (!hasMic) {
            audioRecordHealthy = false;
            lastAudioRecordError = "Chưa cấp quyền Micro (RECORD_AUDIO).";
            AdaptiveVoiceDiagnosticProbe.recordTransition(
                AdaptiveVoiceDiagnosticProbe.MODE_PERMISSION_MISSING,
                "Không thể bật nghe câu gọi nền: thiếu quyền RECORD_AUDIO (" + safeReason + ")"
            );
            QuickAssistantTileService.requestTileSync(appCtx);
            ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(appCtx, safeReason);
            return false;
        }

        boolean startedOk = true;
        AiForegroundService svc = activeService;
        if (svc != null) {
            boolean needsForegroundLaunch = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                && !ViLuongBridgePlugin.isAppInForeground() && !svc.micFgsActive;
            if (needsForegroundLaunch) startedOk = false;
            if (svc.mainHandler != null) {
                final boolean mayStartMicNow = !needsForegroundLaunch;
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, null);
                    svc.syncProximitySensorRegistrationOnMain();
                    if (mayStartMicNow && isWakeWordListeningActive()) {
                        svc.startLowPowerNoiseGateLoop();
                    } else if (!isWakeWordListeningActive()) {
                        svc.stopWakeAudioLoopAndReleaseMic();
                    }
                    svc.refreshPersistentNotificationOnMain();
                });
            }
        } else {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                && !ViLuongBridgePlugin.isAppInForeground()) {
                // Android 14+ requires a foreground-visible transition before starting a
                // microphone FGS. Let the TileService launch MainActivity; don't start a
                // media-only service and falsely report wake-word listening as active.
                startedOk = false;
                lastAudioRecordError = "Cần mở ứng dụng một lần để Android cấp trạng thái foreground cho microphone service.";
            } else {
                try {
                    Intent serviceIntent = new Intent(appCtx, AiForegroundService.class);
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) appCtx.startForegroundService(serviceIntent);
                    else appCtx.startService(serviceIntent);
                } catch (Exception e) {
                    startedOk = false;
                    lastAudioRecordError = "Hệ thống Android hạn chế khởi chạy mic nền khi app đang đóng: " + e.getMessage();
                    AdaptiveVoiceDiagnosticProbe.recordTransition(AdaptiveVoiceDiagnosticProbe.MODE_ERROR, lastAudioRecordError);
                }
            }
        }

        QuickAssistantTileService.requestTileSync(appCtx);
        NotificationReaderTileService.requestTileSync(appCtx);
        ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(appCtx, safeReason);
        ViLuongBridgePlugin.emitQuickSettingsFeatureStateChanged(appCtx, safeReason);
        return startedOk;
    }

    /** Reconciles the single shared FGS against two independent feature switches. */
    public static void reconcileBackgroundService(Context context, String reason) {
        if (context == null) return;
        Context app = context.getApplicationContext();
        loadConfig(app);
        boolean assistantOn = isBackgroundAssistantToggleActive();
        boolean readerEnabled = NotificationReaderService.isReaderEnabled(app);
        boolean readerReady = readerEnabled && (NotificationReaderService.isListenerConnected()
            || NotificationReaderService.isNotificationAccessGranted(app));
        boolean keepForMedia = mediaActive;
        AiForegroundService service = activeService;
        if (!assistantOn && !readerEnabled && !keepForMedia) {
            try {
                app.stopService(new Intent(app, AiForegroundService.class));
            } catch (Exception ignored) { }
        } else if (service != null && service.mainHandler != null) {
            service.mainHandler.post(() -> {
                if (!assistantOn) service.stopWakeAudioLoopAndReleaseMic();
                service.ensureForegroundStartedSafely(false, assistantOn ? null : ACTION_KEEP_NOTIF_ALIVE);
                service.syncProximitySensorRegistrationOnMain();
                if (assistantOn && isWakeWordListeningActive()
                    && (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                        || service.micFgsActive || ViLuongBridgePlugin.isAppInForeground())) {
                    service.startLowPowerNoiseGateLoop();
                } else {
                    service.stopWakeAudioLoopAndReleaseMic();
                }
                service.refreshPersistentNotificationOnMain();
            });
        } else if (assistantOn || readerReady || keepForMedia) {
            try {
                Intent serviceIntent = new Intent(app, AiForegroundService.class);
                serviceIntent.setAction(assistantOn ? null : ACTION_KEEP_NOTIF_ALIVE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(serviceIntent);
                else app.startService(serviceIntent);
            } catch (Exception e) {
                Log.w(TAG, "reconcileBackgroundService blocked: " + e.getMessage());
            }
        }
        QuickAssistantTileService.requestTileSync(app);
        NotificationReaderTileService.requestTileSync(app);
        ViLuongBridgePlugin.emitQuickSettingsFeatureStateChanged(app, reason);
    }

    public static JSONObject getBackgroundAssistantStatusJson(Context context) {
        JSONObject obj = new JSONObject();
        if (context == null) return obj;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);
        boolean micGranted = appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean notifPerm = NotificationReaderService.isNotificationAccessGranted(appCtx);
        boolean notifConnected = NotificationReaderService.isListenerConnected();
        boolean waitingActually = isWaitingForWakeWordNow(appCtx);
        OfflineKwsEngine kws = OfflineKwsEngine.getInstance();

        try {
            obj.put("enabled", isBackgroundAssistantToggleActive());
            obj.put("quickSettingsAssistantEnabled", quickSettingsAssistantEnabled);
            obj.put("notificationReaderEnabled", NotificationReaderService.isReaderEnabled(appCtx));
            obj.put("assistantEnabled", assistantMasterEnabled);
            obj.put("wakeMicEnabled", wakeWordMasterEnabled);
            obj.put("lockScreenEnabled", lockScreenAssistantEnabled);
            obj.put("micPaused", micManuallyPaused);
            obj.put("inPocketPaused", inPocketPaused);
            obj.put("micPermissionGranted", micGranted);
            obj.put("serviceRunning", isServiceRunning());
            obj.put("assistantOverlayVisible", FloatingBubbleService.isOverlayVisible());
            obj.put("assistantBubbleSessionActive", FloatingBubbleService.isSessionActive());
            obj.put("micFgsActive", isMicForegroundTypeActive());
            obj.put("audioRecordHealthy", audioRecordHealthy);
            obj.put("audioRecordError", getLastAudioRecordError());
            obj.put("audioRecordReadSuccessCount", audioRecordReadSuccessCount);
            obj.put("audioRecordZeroReadCount", audioRecordZeroReadCount);
            obj.put("audioRecordReadErrorCount", audioRecordReadErrorCount);
            obj.put("audioRecordOpenCount", audioRecordOpenCount);
            obj.put("audioRecordActiveSource", audioRecordActiveSource);
            obj.put("wakeLoopMonitoring", isMonitoringAudioActive());
            obj.put("offlineKwsDiagnostics", kws.getDiagnosticsJson());
            obj.put("waitingForWakeWord", waitingActually);
            obj.put("activeEngineMode", micGranted ? AdaptiveVoiceDiagnosticProbe.getCurrentMode() : AdaptiveVoiceDiagnosticProbe.MODE_PERMISSION_MISSING);
            obj.put("activeEngineReason", micGranted ? AdaptiveVoiceDiagnosticProbe.getCurrentModeReason() : "Ứng dụng chưa được cấp quyền sử dụng Micro (RECORD_AUDIO).");
            obj.put("offlineKwsAvailable", kws.isAvailable());
            obj.put("offlineKwsEngineDetail", kws.getEngineDetail());
            obj.put("offlineKwsStatusReason", kws.getStatusReason());
            obj.put("notificationListenerGranted", notifPerm);
            obj.put("notificationListenerConnected", notifConnected);
            obj.put("customWakeWord", customWakeWord);
            obj.put("lastWakeTriggerAtMs", lastWakeTriggerAtMs);
            obj.put("lastWakeTranscript", getLastWakeTranscript());
        } catch (Exception ignored) {
        }
        return obj;
    }

    public static boolean isServiceRunning() {
        return activeService != null;
    }

    public static boolean isMicForegroundTypeActive() {
        AiForegroundService svc = activeService;
        return svc != null && svc.micFgsActive;
    }

    public static void setWakeListenerPaused(boolean paused) {
        boolean effectivePaused = paused || !quickSettingsAssistantEnabled || !assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused;
        wakeListenerPaused = effectivePaused;
        AiForegroundService svc = activeService;
        if (svc != null) {
            AudioCoordinator.getInstance(svc).setWakeListenerPaused(effectivePaused);
            if (effectivePaused) {
                svc.wakeCheckInProgress = false;
            }
        }
    }

    public static void refreshAfterPermissionGrant(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        loadConfig(appCtx);
        boolean shouldRunService = shouldRunForegroundServiceOnBoot(appCtx);
        if (!shouldRunService) {
            syncWakePauseFromSavedState();
            return;
        }
        if (appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
            && !NotificationReaderService.isNotificationAccessGranted(appCtx)) {
            return;
        }
        boolean canWake = quickSettingsAssistantEnabled && assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused && !inPocketPaused;
        if (!FloatingBubbleService.isSessionActive()) {
            wakeListenerPaused = !canWake;
        }
        AudioCoordinator.getInstance(appCtx).setWakeListenerPaused(wakeListenerPaused || !canWake);
        AiForegroundService svc = activeService;
        if (svc != null) {
            if (svc.mainHandler != null) {
                svc.mainHandler.post(() -> {
                    svc.ensureForegroundStartedSafely(false, null);
                    svc.syncProximitySensorRegistrationOnMain();
                    if (isWakeWordListeningActive()) {
                        svc.startLowPowerNoiseGateLoop();
                    } else {
                        svc.stopWakeAudioLoopAndReleaseMic();
                    }
                    svc.refreshPersistentNotificationOnMain();
                });
            }
        } else {
            try {
                Intent serviceIntent = new Intent(appCtx, AiForegroundService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(serviceIntent);
                } else {
                    appCtx.startService(serviceIntent);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public static void showOverlayBubble(Context context) {
        if (context == null) return;
        loadConfig(context);
        KeyguardManager km = (KeyguardManager) context.getSystemService(KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        if (locked && (!assistantMasterEnabled || !lockScreenAssistantEnabled)) {
            return;
        }
        FloatingBubbleService.startWakeSession(context, "", locked, "manual_bubble");
    }

    public static void hideOverlayBubble(Context context) {
        FloatingBubbleService.dismissSession(context, 0L);
        syncWakePauseFromSavedState();
    }

    public static boolean isOverlayBubbleVisible() {
        return FloatingBubbleService.isOverlayVisible();
    }

    public static void updateMediaSessionState(
        Context context,
        String title,
        String artist,
        boolean playing,
        long positionMs,
        long durationMs
    ) {
        boolean active = title != null && !title.trim().isEmpty();
        updateMediaSessionState(context, active, playing, title, artist, positionMs, durationMs);
    }

    public static void updateMediaSessionState(
        Context context,
        boolean active,
        boolean playing,
        String title,
        String artist,
        long positionMs,
        long durationMs
    ) {
        mediaActive = active;
        mediaPlaying = playing;
        mediaTitle = title != null ? title : "";
        mediaArtist = artist != null ? artist : "";
        mediaPositionMs = Math.max(0L, positionMs);
        mediaDurationMs = Math.max(0L, durationMs);
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::syncMediaSessionOnMain);
            return;
        }
        if (active && context != null && (ViLuongBridgePlugin.isAppInForeground() || Build.VERSION.SDK_INT < Build.VERSION_CODES.S)) {
            try {
                Intent intent = new Intent(context.getApplicationContext(), AiForegroundService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.getApplicationContext().startForegroundService(intent);
                } else {
                    context.getApplicationContext().startService(intent);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public static void clearMediaSessionState() {
        clearMediaSessionState(activeService);
    }

    public static void clearMediaSessionState(Context context) {
        mediaActive = false;
        mediaPlaying = false;
        mediaTitle = "";
        mediaArtist = "";
        mediaPositionMs = 0L;
        mediaDurationMs = 0L;
        AiForegroundService svc = activeService;
        if (svc != null && svc.mainHandler != null) {
            svc.mainHandler.post(svc::clearMediaSessionOnMain);
        } else if (context != null) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(MEDIA_NOTIF_ID);
            } catch (Exception ignored) {
            }
        }
    }

    public static boolean isExactWakeWord(String transcript) {
        if (transcript == null) return false;
        String norm = transcript
            .toLowerCase(Locale.ROOT)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (norm.isEmpty()) return false;

        String noAccent = stripAccentsLower(transcript)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();

        if (noAccent.equals("ok tro ly oi") || noAccent.startsWith("ok tro ly oi ")) {
            return false;
        }

        String customNoAccent = stripAccentsLower(customWakeWord != null ? customWakeWord : "")
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (customNoAccent.length() >= 2
            && (noAccent.equals(customNoAccent) || noAccent.startsWith(customNoAccent + " "))) {
            return true;
        }

        return norm.equals("ok trợ lý")
            || norm.startsWith("ok trợ lý ")
            || noAccent.equals("ok tro ly")
            || noAccent.startsWith("ok tro ly ")
            || noAccent.equals("o ke tro ly")
            || noAccent.startsWith("o ke tro ly ")
            || noAccent.equals("o ky tro ly")
            || noAccent.startsWith("o ky tro ly ")
            || noAccent.equals("oke tro ly")
            || noAccent.startsWith("oke tro ly ")
            || noAccent.equals("okay tro ly")
            || noAccent.startsWith("okay tro ly ")
            || noAccent.equals("okie tro ly")
            || noAccent.startsWith("okie tro ly ")
            || norm.equals("hey vĩ lương")
            || norm.startsWith("hey vĩ lương ")
            || norm.equals("hây vĩ lương")
            || norm.startsWith("hây vĩ lương ")
            || noAccent.equals("hey vi luong")
            || noAccent.startsWith("hey vi luong ")
            || noAccent.equals("hay vi luong")
            || noAccent.startsWith("hay vi luong ")
            || noAccent.equals("ay vi luong")
            || noAccent.startsWith("ay vi luong ")
            || noAccent.equals("chao vi luong")
            || noAccent.startsWith("chao vi luong ")
            || noAccent.equals("vi luong oi")
            || noAccent.startsWith("vi luong oi ");
    }

    public static String extractAfterWakeWord(String transcript) {
        if (transcript == null) return "";
        String trimmed = transcript.trim();
        String customNoAccent = stripAccentsLower(customWakeWord != null ? customWakeWord : "")
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (customNoAccent.length() >= 2) {
            String[] customTokens = customNoAccent.split(" ");
            String[] rawTokens = trimmed.split("\\s+");
            if (rawTokens.length >= customTokens.length) {
                StringBuilder head = new StringBuilder();
                for (int i = 0; i < customTokens.length; i++) {
                    if (i > 0) head.append(' ');
                    head.append(rawTokens[i]);
                }
                String headNorm = stripAccentsLower(head.toString())
                    .replaceAll("[,.!?;:]+", " ")
                    .replaceAll("\\s+", " ")
                    .trim();
                if (headNorm.equals(customNoAccent)) {
                    StringBuilder rest = new StringBuilder();
                    for (int i = customTokens.length; i < rawTokens.length; i++) {
                        if (rest.length() > 0) rest.append(' ');
                        rest.append(rawTokens[i]);
                    }
                    return rest.toString().replaceFirst("^[,\\.\\s!?;:]+", "").trim();
                }
            }
        }
        return trimmed
            .replaceFirst("(?i)^\\s*(?:(?:ok|okay|okie|oke|o\\s*kê|ô\\s*kê|o\\s*ky)\\s+(?:trợ\\s+lý|tro\\s+ly)|(?:hey|hây|hay|ây)\\s+(?:vĩ\\s+lương|vi\\s+luong)|chào\\s+vĩ\\s+lương|chao\\s+vi\\s+luong|vĩ\\s+lương\\s+ơi|vi\\s+luong\\s+oi)(?:[,\\.\\s!?;:]+|$)", "")
            .trim();
    }

    public static boolean isEndConversationCommand(String transcript) {
        if (transcript == null) return false;
        String clean = stripAccentsLower(transcript)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (clean.isEmpty()) return false;
        return clean.equals("ket thuc")
            || clean.equals("ket thuc cuoc tro chuyen")
            || clean.equals("dong")
            || clean.equals("dong tro ly")
            || clean.equals("dong bong bong")
            || clean.equals("tat")
            || clean.equals("tat tro ly")
            || clean.equals("tam biet")
            || clean.equals("huy")
            || clean.equals("thoi")
            || clean.equals("xong roi")
            || clean.equals("ngung")
            || clean.equals("dung lai")
            || clean.startsWith("ket thuc ")
            || clean.startsWith("tat tro ly ")
            || clean.startsWith("dong tro ly ");
    }

    private static String stripAccentsLower(String input) {
        String normalized = Normalizer.normalize(input, Normalizer.Form.NFD);
        return normalized
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .trim();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = this;
        loadConfig(this);
        AudioCoordinator.getInstance(this).refreshTtsConfigFromPrefs();
        mainHandler = new Handler(Looper.getMainLooper());
        try {
            createNotificationChannel();
        } catch (Exception ignored) {
        }
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::KeepAliveWakeLock");
                wakeLock.acquire(12 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
        syncProximitySensorRegistrationOnMain();
        if (mediaActive) {
            syncMediaSessionOnMain();
        }
    }

    private void syncProximitySensorRegistrationOnMain() {
        try {
            if (sensorManager == null) {
                sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
                if (sensorManager != null) {
                    proximitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY);
                }
            }
            if (sensorManager == null || proximitySensor == null) {
                inPocketPaused = false;
                proximityListenerRegistered = false;
                return;
            }
            boolean shouldListen = pocketDetectionEnabled && assistantMasterEnabled;
            if (shouldListen && !proximityListenerRegistered) {
                sensorManager.registerListener(this, proximitySensor, SensorManager.SENSOR_DELAY_NORMAL);
                proximityListenerRegistered = true;
            } else if (!shouldListen && proximityListenerRegistered) {
                sensorManager.unregisterListener(this);
                proximityListenerRegistered = false;
                inPocketPaused = false;
                micWasEnabledBeforePocket = false;
                ViLuongBridgePlugin.emitPocketStateChanged(false, false);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null || event.sensor.getType() != Sensor.TYPE_PROXIMITY) {
            return;
        }
        if (!pocketDetectionEnabled || !quickSettingsAssistantEnabled || !assistantMasterEnabled) {
            return;
        }
        float distance = (event.values != null && event.values.length > 0) ? event.values[0] : 5.0f;
        float threshold = Math.min(event.sensor.getMaximumRange(), 3.0f);
        if (threshold <= 0f) threshold = 1.0f;
        boolean nearPocket = distance < threshold;
        if (nearPocket && !inPocketPaused) {
            micWasEnabledBeforePocket = quickSettingsAssistantEnabled && assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused;
            inPocketPaused = true;
            wakeCheckInProgress = false;
            syncWakePauseFromSavedState();
            ViLuongBridgePlugin.emitPocketStateChanged(true, true);
        } else if (!nearPocket && inPocketPaused) {
            inPocketPaused = false;
            boolean shouldRestore = micWasEnabledBeforePocket && quickSettingsAssistantEnabled && assistantMasterEnabled && wakeWordMasterEnabled && !micManuallyPaused;
            micWasEnabledBeforePocket = false;
            syncWakePauseFromSavedState();
            if (shouldRestore) {
                startLowPowerNoiseGateLoop();
            }
            ViLuongBridgePlugin.emitPocketStateChanged(true, false);
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // Not used
    }

    private Notification buildPersistentNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
            this,
            100,
            openIntent,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT
        );

        Intent wakeIntent = new Intent(this, AiForegroundService.class);
        wakeIntent.setAction(ACTION_SHOW_BUBBLE);
        PendingIntent wakePi = PendingIntent.getService(
            this,
            101,
            wakeIntent,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT
        );

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        String subtitle;
        if (inPocketPaused) {
            subtitle = "Đang tạm nghỉ mic trong túi (Vẫn đọc thông báo quan trọng)";
        } else if (isWakeWordListeningActive()) {
            subtitle = "Đang chờ \"" + customWakeWord + "\" (Lọc ồn " + minNoiseDb + "dB)";
        } else {
            subtitle = "Đang chạy nền đọc thông báo (Mic trợ lý đang tắt)";
        }

        builder
            .setContentTitle("VĨ LƯƠNG AI BUSINESS")
            .setContentText(subtitle)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(openPi)
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(
                null,
                "Gọi trợ lý",
                wakePi
            ).build());

        return builder.build();
    }

    private void refreshPersistentNotificationOnMain() {
        if (!foregroundStarted) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(1001, buildPersistentNotification());
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void syncMediaSessionOnMain() {
        if (!mediaActive || mediaTitle.isEmpty()) {
            clearMediaSessionOnMain();
            return;
        }
        try {
            if (mediaSession == null) {
                mediaSession = new MediaSession(this, "ViLuongMediaSession");
                // Publish a real Android transport session so System UI can expose
                // lock-screen controls and supported OEM media surfaces (including HONOR).
                mediaSession.setFlags(
                    MediaSession.FLAG_HANDLES_MEDIA_BUTTONS
                        | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
                );
                mediaSession.setCallback(new MediaSession.Callback() {
                    @Override
                    public void onPlay() {
                        ViLuongBridgePlugin.emitMediaSessionAction("play");
                    }

                    @Override
                    public void onPause() {
                        ViLuongBridgePlugin.emitMediaSessionAction("pause");
                    }

                    @Override
                    public void onSkipToNext() {
                        ViLuongBridgePlugin.emitMediaSessionAction("next");
                    }

                    @Override
                    public void onSkipToPrevious() {
                        ViLuongBridgePlugin.emitMediaSessionAction("prev");
                    }

                    @Override
                    public void onStop() {
                        ViLuongBridgePlugin.emitMediaSessionAction("close");
                    }

                    @Override
                    public void onSeekTo(long pos) {
                        ViLuongBridgePlugin.emitMediaSessionAction("seek", pos);
                    }
                });
            }

            MediaMetadata.Builder metaBuilder = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, mediaTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, mediaArtist.isEmpty() ? "VĨ LƯƠNG MUSIC" : mediaArtist);
            if (mediaDurationMs > 0L) {
                metaBuilder.putLong(MediaMetadata.METADATA_KEY_DURATION, mediaDurationMs);
            }
            mediaSession.setMetadata(metaBuilder.build());

            long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO
                | PlaybackState.ACTION_STOP;
            PlaybackState pbState = new PlaybackState.Builder()
                .setActions(actions)
                .setState(
                    mediaPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    mediaPositionMs,
                    mediaPlaying ? 1.0f : 0.0f
                )
                .build();
            mediaSession.setPlaybackState(pbState);
            mediaSession.setActive(true);

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    MEDIA_CHANNEL_ID,
                    "Trình phát nhạc Vĩ Lương",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("Điều khiển phát nhạc nền và khóa màn hình.");
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }

            int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT;

            PendingIntent openPi = PendingIntent.getActivity(
                this, 200, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), piFlags
            );
            PendingIntent prevPi = PendingIntent.getService(
                this, 201, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_PREV), piFlags
            );
            PendingIntent playPausePi = PendingIntent.getService(
                this, 202, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_PLAY_PAUSE), piFlags
            );
            PendingIntent nextPi = PendingIntent.getService(
                this, 203, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_NEXT), piFlags
            );
            PendingIntent closePi = PendingIntent.getService(
                this, 204, new Intent(this, AiForegroundService.class).setAction(ACTION_MEDIA_CLOSE), piFlags
            );
            mediaSession.setSessionActivity(openPi);

            Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, MEDIA_CHANNEL_ID)
                : new Notification.Builder(this);

            nb.setContentTitle(mediaTitle)
                .setContentText(mediaArtist.isEmpty() ? (mediaPlaying ? "Đang phát nhạc" : "Đã tạm dừng") : mediaArtist)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentIntent(openPi)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setShowWhen(false)
                // Keep the media notification available while paused so lock-screen
                // controls can resume playback until the user explicitly closes it.
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Trước", prevPi).build())
                .addAction(new Notification.Action.Builder(
                    mediaPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                    mediaPlaying ? "Tạm dừng" : "Phát",
                    playPausePi
                ).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "Tiếp", nextPi).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause, "Dừng", closePi).build());

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                nb.setStyle(new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));
            }
            nm.notify(MEDIA_NOTIF_ID, nb.build());
        } catch (Exception e) {
            Log.w(TAG, "syncMediaSession error: " + e.getMessage());
        }
    }

    private synchronized void clearMediaSessionOnMain() {
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
                mediaSession = null;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(MEDIA_NOTIF_ID);
            }
        } catch (Exception ignored) {
        }
    }

    private synchronized void ensureForegroundStartedSafely(boolean fromBoot, String action) {
        boolean hasMic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean inForeground = ViLuongBridgePlugin.isAppInForeground();
        long nowMs = System.currentTimeMillis();
        boolean inMicCooldown = lastMicFgsFailureAtMs > 0L && (nowMs - lastMicFgsFailureAtMs) < MIC_FGS_RETRY_COOLDOWN_MS;

        boolean wakeEligible = hasMic && isBackgroundAssistantToggleActive() && !inPocketPaused;
        boolean wantMicFgs = wakeEligible && !inMicCooldown && (
            micFgsActive
                || (!fromBoot
                    && !ACTION_KEEP_NOTIF_ALIVE.equals(action)
                    && (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || inForeground))
        );

        if (foregroundStarted && micFgsActive == wantMicFgs && ACTION_KEEP_NOTIF_ALIVE.equals(action)) {
            return;
        }

        Notification notification = buildPersistentNotification();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgsType = wantMicFgs
                    ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
                    : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                startForeground(1001, notification, fgsType);
                foregroundStarted = true;
                micFgsActive = wantMicFgs;
            } else {
                startForeground(1001, notification);
                foregroundStarted = true;
                micFgsActive = wantMicFgs;
            }
        } catch (Exception e) {
            Log.w(TAG, "Primary startForeground failed (" + e.getMessage() + "), retrying mediaPlayback type");
            if (wantMicFgs) {
                lastMicFgsFailureAtMs = System.currentTimeMillis();
                lastAudioRecordError = "Không thể giữ FGS Microphone: " + e.getMessage();
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_ERROR,
                    lastAudioRecordError
                );
            }
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(1001, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(1001, notification);
                }
                foregroundStarted = true;
                micFgsActive = false;
            } catch (Exception ignored2) {
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            activeService = this;
            loadConfig(this);
            boolean fromBoot = intent != null && intent.getBooleanExtra(EXTRA_FROM_BOOT, false);
            String action = intent != null ? intent.getAction() : null;

            ensureForegroundStartedSafely(fromBoot, action);
            // updateMediaSessionState() may arrive just before this service is
            // created. Re-publish the pending media snapshot now that the service
            // is attached and running as a foreground mediaPlayback service.
            if (mediaActive) {
                syncMediaSessionOnMain();
            }
            syncProximitySensorRegistrationOnMain();

            if (ACTION_SHOW_BUBBLE.equals(action)) {
                boolean locked = isDeviceLocked();
                if (!locked || (assistantMasterEnabled && lockScreenAssistantEnabled)) {
                    FloatingBubbleService.startWakeSession(this, "", locked, "notification_action");
                }
            } else if (ACTION_HIDE_BUBBLE.equals(action)) {
                FloatingBubbleService.dismissSession(this, 0L);
            } else if (ACTION_MEDIA_PREV.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction("prev");
            } else if (ACTION_MEDIA_PLAY_PAUSE.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction(mediaPlaying ? "pause" : "play");
            } else if (ACTION_MEDIA_NEXT.equals(action)) {
                ViLuongBridgePlugin.emitMediaSessionAction("next");
            } else if (ACTION_MEDIA_CLOSE.equals(action)) {
                // Clear the authoritative native snapshot as well as the UI session.
                // Otherwise START_STICKY could recreate a stale media card after service restart.
                ViLuongBridgePlugin.emitMediaSessionAction("close");
                mediaActive = false;
                mediaPlaying = false;
                mediaTitle = "";
                mediaArtist = "";
                mediaPositionMs = 0L;
                mediaDurationMs = 0L;
                clearMediaSessionOnMain();
            } else {
                syncWakePauseFromSavedState();
            }

            boolean readerNeedsService = NotificationReaderService.isReaderEnabled(this);
            if (!isBackgroundAssistantToggleActive() && !readerNeedsService && !mediaActive) {
                stopWakeAudioLoopAndReleaseMic();
                stopForeground(true);
                stopSelf(startId);
                return START_NOT_STICKY;
            }

            if (NotificationReaderService.isReaderEnabled(this)
                && NotificationReaderService.isNotificationAccessGranted(this)) {
                NotificationReaderService.ensureRebindIfPermitted(this);
                scheduleNotificationListenerKeepAlive();
            } else {
                notifKeepAliveScheduled = false;
            }
            if (isWakeWordListeningActive()
                && (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    || micFgsActive || ViLuongBridgePlugin.isAppInForeground())) {
                startLowPowerNoiseGateLoop();
            } else if (!isWakeWordListeningActive()) {
                stopWakeAudioLoopAndReleaseMic();
            }
            refreshPersistentNotificationOnMain();
        } catch (Exception e) {
            Log.e(TAG, "onStartCommand error", e);
        }
        return START_STICKY;
    }

    private void ensureKeepAliveWakeLockHeld() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ViLuongAI::KeepAliveWakeLock");
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(12 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
        }
    }

    private void scheduleNotificationListenerKeepAlive() {
        if (notifKeepAliveScheduled || mainHandler == null) return;
        notifKeepAliveScheduled = true;
        Runnable keepAliveTick = new Runnable() {
            @Override
            public void run() {
                if (activeService == null) {
                    notifKeepAliveScheduled = false;
                    return;
                }
                if (!NotificationReaderService.isReaderEnabled(AiForegroundService.this)) {
                    notifKeepAliveScheduled = false;
                    return;
                }
                ensureKeepAliveWakeLockHeld();
                NotificationReaderService.ensureRebindIfPermitted(AiForegroundService.this);
                if (mainHandler != null) {
                    mainHandler.postDelayed(this, 30000L);
                }
            }
        };
        mainHandler.postDelayed(keepAliveTick, 30000L);
    }

    private boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception ignored) {
            return false;
        }
    }

    /** Try vendor-compatible capture sources in order; some ROMs reject VOICE_RECOGNITION but accept MIC. */
    private AudioRecord createStartedWakeRecorder(int rate, int minBufferBytes) {
        // HONOR/EMUI ROMs may reject VOICE_RECOGNITION for ordinary third-party apps
        // while allowing the standard MIC source. Try MIC first, then compatibility fallbacks.
        int[] sources = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
            ? new int[]{MediaRecorder.AudioSource.MIC, MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.UNPROCESSED}
            : new int[]{MediaRecorder.AudioSource.MIC, MediaRecorder.AudioSource.VOICE_RECOGNITION};
        StringBuilder failures = new StringBuilder();
        for (int source : sources) {
            AudioRecord candidate = null;
            try {
                candidate = new AudioRecord(source, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(minBufferBytes * 2, 8192));
                if (candidate.getState() != AudioRecord.STATE_INITIALIZED) {
                    failures.append("source=").append(source).append(" state=").append(candidate.getState()).append("; ");
                } else {
                    candidate.startRecording();
                    if (candidate.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                        lastAudioRecordError = "";
                        audioRecordOpenCount++;
                        audioRecordActiveSource = source == MediaRecorder.AudioSource.MIC
                            ? "MIC"
                            : source == MediaRecorder.AudioSource.VOICE_RECOGNITION
                                ? "VOICE_RECOGNITION"
                                : source == MediaRecorder.AudioSource.UNPROCESSED ? "UNPROCESSED" : String.valueOf(source);
                        return candidate;
                    }
                    failures.append("source=").append(source).append(" không vào RECORDING; ");
                }
            } catch (Throwable t) {
                failures.append("source=").append(source).append(" ").append(t.getClass().getSimpleName()).append(": ").append(t.getMessage()).append("; ");
            }
            if (candidate != null) {
                try { candidate.stop(); } catch (Exception ignored) {}
                try { candidate.release(); } catch (Exception ignored) {}
            }
        }
        throw new IllegalStateException("Không khởi tạo được AudioRecord với VOICE_RECOGNITION/MIC/UNPROCESSED. " + failures);
    }

    private void startLowPowerNoiseGateLoop() {
        if (monitoringAudio || !isWakeWordListeningActive()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
            && !micFgsActive && !ViLuongBridgePlugin.isAppInForeground()) {
            lastAudioRecordError = "Android 14+ chưa cho phép mở microphone khi service chưa có foreground microphone type.";
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            audioRecordHealthy = false;
            lastAudioRecordError = "Chưa cấp quyền Micro (RECORD_AUDIO).";
            AdaptiveVoiceDiagnosticProbe.recordTransition(
                AdaptiveVoiceDiagnosticProbe.MODE_PERMISSION_MISSING,
                lastAudioRecordError
            );
            ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "mic_permission_missing");
            return;
        }
        monitoringAudio = true;
        audioMonitorThread = new Thread(() -> {
            int sampleRate = 16000;
            int minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            if (minBuf <= 0) {
                monitoringAudio = false;
                audioRecordHealthy = false;
                lastAudioRecordError = "AudioRecord.getMinBufferSize trả về " + minBuf;
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_ERROR,
                    lastAudioRecordError
                );
                ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "audiorecord_minbuf_error");
                return;
            }

            AdaptiveVoiceDiagnosticProbe.DspProbeResult dspProbe = AdaptiveVoiceDiagnosticProbe.probeDspCapability(this);
            OfflineKwsEngine kwsEngine = OfflineKwsEngine.getInstance();
            boolean kwsReady = kwsEngine.ensureInitialized(this, customWakeWord);
            if (dspProbe.dspHotwordUsableByThisApp && kwsReady) {
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_SOFTWARE_KWS,
                    "SoundTrigger hiện diện nhưng ưu tiên KWS an toàn (" + kwsEngine.getStatusReason() + ")"
                );
            } else if (kwsReady) {
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_SOFTWARE_KWS,
                    dspProbe.detailReason + " → " + kwsEngine.getStatusReason()
                );
            } else {
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_NOISE_GATE_FALLBACK,
                    "KWS offline chưa khả dụng (" + kwsEngine.getStatusReason() + ") → chuyển sang Pre-VAD Noise Gate."
                );
            }

            AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
            double ambientNoiseFloorDb = 28.0;

            while (monitoringAudio && !Thread.currentThread().isInterrupted()) {
                boolean locked = isDeviceLocked();
                boolean shouldYieldMic = !isWakeWordListeningActive()
                    || (locked && !lockScreenAssistantEnabled)
                    || wakeCheckInProgress
                    || FloatingBubbleService.isSessionActive()
                    || coordinator.shouldSuppressWakeAudio();

                if (shouldYieldMic) {
                    if (!isWakeWordListeningActive()) {
                        break;
                    }
                    try {
                        Thread.sleep(260);
                    } catch (InterruptedException ignored) {
                        break;
                    }
                    continue;
                }

                AudioRecord recorder = null;
                boolean triggeredVoiceGate = false;
                String kwsMatchedTranscript = "";
                String kwsMatchedRemainder = "";
                try {
                    recorder = createStartedWakeRecorder(sampleRate, minBuf);

                    audioRecordHealthy = true;
                    lastAudioRecordError = "";
                    coordinator.setWakeAudioRecordActive(true);
                    ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "wake_loop_recording");

                    kwsReady = kwsEngine.ensureInitialized(this, customWakeWord);
                    if (kwsReady) {
                        kwsEngine.reset();
                    }

                    short[] buf = new short[1600];
                    int hotFrames = 0;
                    int zeroReadStreak = 0;

                    while (monitoringAudio && !Thread.currentThread().isInterrupted()) {
                        boolean currentLocked = isDeviceLocked();
                        if (!isWakeWordListeningActive()
                            || (currentLocked && !lockScreenAssistantEnabled)
                            || wakeCheckInProgress
                            || FloatingBubbleService.isSessionActive()
                            || coordinator.shouldSuppressWakeAudio()) {
                            break;
                        }
                        int read = recorder.read(buf, 0, buf.length);
                        if (read > 0) {
                            zeroReadStreak = 0;
                            audioRecordReadSuccessCount++;
                            double sumSq = 0;
                            for (int i = 0; i < read; i++) {
                                sumSq += buf[i] * buf[i];
                            }
                            double rms = Math.sqrt(sumSq / read);
                            double db = rms > 1 ? 20.0 * Math.log10(rms) : 0;
                            double effectiveThreshold = Math.max(26.0, minNoiseDb - (sensitivityBoostPercent * 0.45));
                            double speechGateDb = Math.min(72.0, Math.max(effectiveThreshold, ambientNoiseFloorDb + 8.0));
                            long nowMs = System.currentTimeMillis();

                            if (db >= speechGateDb) {
                                hotFrames++;
                                if (kwsReady) {
                                    if (hotFrames == 3) {
                                        ViLuongBridgePlugin.emitAmbientDbLevel(db, currentLocked);
                                    }
                                } else if (hotFrames >= 8) {
                                    ViLuongBridgePlugin.emitAmbientDbLevel(db, currentLocked);
                                    triggeredVoiceGate = true;
                                    break;
                                }
                            } else {
                                hotFrames = 0;
                                if (db > 10.0) {
                                    ambientNoiseFloorDb = Math.max(18.0, Math.min(54.0, (ambientNoiseFloorDb * 0.96) + (db * 0.04)));
                                }
                            }

                            // Feed every captured PCM frame to Vosk. Do not gate KWS behind
                            // an RMS/noise threshold: quiet wake words were being discarded.
                            if (kwsReady) {
                                OfflineKwsEngine.KwsMatchResult kwsRes = kwsEngine.feedAudio(buf, read, customWakeWord);
                                if (kwsRes.matched) {
                                    kwsMatchedTranscript = kwsRes.transcript;
                                    kwsMatchedRemainder = kwsRes.remainder;
                                    lastWakeTriggerAtMs = nowMs;
                                    lastWakeTranscript = kwsMatchedTranscript;
                                    triggeredVoiceGate = true;
                                    break;
                                }
                            }
                        } else if (read == 0) {
                            audioRecordZeroReadCount++;
                            zeroReadStreak++;
                            if (zeroReadStreak >= 50) {
                                audioRecordHealthy = false;
                                lastAudioRecordError = "AudioRecord liên tục trả về 0 (không có frame âm thanh trong khoảng 1 giây).";
                                AdaptiveVoiceDiagnosticProbe.recordTransition(AdaptiveVoiceDiagnosticProbe.MODE_ERROR, lastAudioRecordError);
                                break;
                            }
                            try { Thread.sleep(20); } catch (InterruptedException interrupted) { break; }
                        } else if (read < 0) {
                            audioRecordReadErrorCount++;
                            audioRecordHealthy = false;
                            lastAudioRecordError = "Lỗi đọc luồng AudioRecord (code=" + read + ").";
                            AdaptiveVoiceDiagnosticProbe.recordTransition(
                                AdaptiveVoiceDiagnosticProbe.MODE_ERROR,
                                lastAudioRecordError
                            );
                            ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "audiorecord_read_error");
                            break;
                        }
                    }
                } catch (Exception ex) {
                    audioRecordHealthy = false;
                    lastAudioRecordError = "Lỗi AudioRecord: " + (ex.getMessage() != null ? ex.getMessage() : ex.getClass().getSimpleName());
                    AdaptiveVoiceDiagnosticProbe.recordTransition(
                        AdaptiveVoiceDiagnosticProbe.MODE_ERROR,
                        lastAudioRecordError
                    );
                    ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "audiorecord_exception");
                    try {
                        Thread.sleep(700);
                    } catch (InterruptedException ignored2) {
                        break;
                    }
                } finally {
                    if (recorder != null) {
                        try {
                            recorder.stop();
                        } catch (Exception ignored) {
                        }
                        try {
                            recorder.release();
                        } catch (Exception ignored) {
                        }
                    }
                    coordinator.setWakeAudioRecordActive(false);
                }

                if (triggeredVoiceGate && monitoringAudio && isWakeWordListeningActive()) {
                    if (!kwsMatchedTranscript.isEmpty()) {
                        wakeCheckInProgress = false;
                        onNativeWakeWordConfirmed(kwsMatchedRemainder);
                    } else {
                        runWakeWordRecognitionWindow();
                        while (monitoringAudio && wakeCheckInProgress) {
                            try {
                                Thread.sleep(120);
                            } catch (InterruptedException ignored) {
                                break;
                            }
                        }
                    }
                }
            }
            monitoringAudio = false;
            audioRecordHealthy = false;
            if (!isBackgroundAssistantToggleActive()) {
                AdaptiveVoiceDiagnosticProbe.recordTransition(
                    AdaptiveVoiceDiagnosticProbe.MODE_PAUSED,
                    "Vòng lặp mic nền đã dừng và giải phóng AudioRecord."
                );
            }
            QuickAssistantTileService.requestTileSync(this);
            ViLuongBridgePlugin.emitAssistantBackgroundStateChanged(this, "wake_loop_stopped");
        }, "ViLuongAdaptiveWakeKws");
        audioMonitorThread.setDaemon(true);
        audioMonitorThread.start();
    }

    private void runWakeWordRecognitionWindow() {
        AudioCoordinator coordinator = AudioCoordinator.getInstance(this);
        boolean locked = isDeviceLocked();
        if (wakeCheckInProgress
            || !isWakeWordListeningActive()
            || (locked && !lockScreenAssistantEnabled)
            || FloatingBubbleService.isSessionActive()
            || coordinator.shouldSuppressWakeAudio()) {
            return;
        }
        wakeCheckInProgress = true;

        try {
            coordinator.startWakeRecognitionWindow(6500L, new AudioCoordinator.WakeWordCallback() {
                @Override
                public void onWakeConfirmed(String transcript, String remainder) {
                    wakeCheckInProgress = false;
                    onNativeWakeWordConfirmed(remainder);
                }

                @Override
                public void onFinishedWithoutWake() {
                    wakeCheckInProgress = false;
                }
            });
        } catch (Throwable ignored) {
            wakeCheckInProgress = false;
        }
    }

    @SuppressLint("InvalidWakeLockTag")
    @SuppressWarnings("deprecation")
    private void onNativeWakeWordConfirmed(String remainder) {
        if (!assistantMasterEnabled || !wakeWordMasterEnabled || micManuallyPaused || inPocketPaused) return;
        boolean locked = isDeviceLocked();
        if (locked && !lockScreenAssistantEnabled) return;
        final String cleanRem = remainder != null ? remainder.trim() : "";

        // Acknowledge every genuine wake phrase before reopening the microphone.
        // The native queue callback prevents the assistant from listening over its own acknowledgement.
        wakeListenerPaused = true;
        AudioCoordinator.getInstance(this).enqueueAssistantSpeech("Trợ lý AI Vĩ Lương Business xin nghe", true, () -> {
            if (!locked && ViLuongBridgePlugin.isAppInForeground() && ViLuongBridgePlugin.isWebViewBridgeAlive()) {
                if (!cleanRem.isEmpty()) {
                    syncWakePauseFromSavedState();
                    if (isEndConversationCommand(cleanRem)) return;
                    ViLuongBridgePlugin.emitNativeVoiceCommand(0L, cleanRem, false, "wake_word");
                    return;
                }
                setWakeListenerPaused(true);
                ViLuongBridgePlugin.emitLockScreenWakeEvent(false, true, "", "wake_word");
                if (mainHandler != null) {
                    mainHandler.postDelayed(() -> {
                        AudioCoordinator coord = AudioCoordinator.getInstance(AiForegroundService.this);
                        if (wakeListenerPaused && !coord.isCommandMicBusy() && !FloatingBubbleService.isSessionActive()) {
                            syncWakePauseFromSavedState();
                        }
                    }, 2500L);
                }
                return;
            }

            wakeListenerPaused = true;
            if (locked) {
                try {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null && !pm.isInteractive()) {
                        PowerManager.WakeLock screenWake = pm.newWakeLock(
                            PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP,
                            "ViLuongAI::LockScreenWake"
                        );
                        screenWake.acquire(4500L);
                    }
                } catch (Exception ignored) { }
            }

            boolean hasOverlay = FloatingBubbleService.canDrawOverlaySafely(AiForegroundService.this);
            long sessionId = FloatingBubbleService.startWakeSession(AiForegroundService.this, cleanRem, locked, "wake_word");
            if (locked || !hasOverlay) {
                launchAssistantActivityForWake(locked, cleanRem, sessionId, hasOverlay);
            }
        });
    }

    private void launchAssistantActivityForWake(
        boolean locked,
        String remainder,
        long sessionId,
        boolean skipAutoListen
    ) {
        try {
            Intent wakeIntent = new Intent(this, MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, !skipAutoListen);
            wakeIntent.putExtra(MainActivity.EXTRA_SKIP_AUTO_LISTEN, skipAutoListen);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_SESSION_ID, sessionId);
            if (remainder != null && !remainder.isEmpty()) {
                wakeIntent.putExtra(MainActivity.EXTRA_WAKE_REMAINDER, remainder);
            }
            wakeIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            startActivity(wakeIntent);
        } catch (Exception e) {
            Log.w(TAG, "MainActivity launch blocked in background: " + e.getMessage());
            FloatingBubbleService.postWakeTapNotification(
                this,
                remainder,
                "Chạm để mở giao diện Trợ lý Vĩ Lương"
            );
        }
        ViLuongBridgePlugin.emitLockScreenWakeEvent(locked, !skipAutoListen, remainder, "wake_word");
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Trợ lý Vĩ Lương 24/7",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Duy trì nghe câu đánh thức OK Trợ lý và kết nối đọc thông báo.");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public void onDestroy() {
        activeService = null;
        foregroundStarted = false;
        micFgsActive = false;
        notifKeepAliveScheduled = false;
        monitoringAudio = false;
        inPocketPaused = false;
        micWasEnabledBeforePocket = false;
        if (sensorManager != null && proximityListenerRegistered) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Exception ignored) {
            }
            proximityListenerRegistered = false;
        }
        clearMediaSessionOnMain();
        if (audioMonitorThread != null) {
            audioMonitorThread.interrupt();
            audioMonitorThread = null;
        }
        if (mainHandler != null) {
            mainHandler.removeCallbacksAndMessages(null);
        }
        setWakeListenerPaused(true);
        FloatingBubbleService.dismissSession(this, 0L);
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
                }
