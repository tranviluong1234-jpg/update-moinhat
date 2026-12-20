package com.viluong.ai.business;

import android.app.Notification;
import android.app.KeyguardManager;
import android.graphics.drawable.Icon;
import android.app.PendingIntent;
import android.app.NotificationChannel;
import android.Manifest;
import android.app.NotificationManager;
import android.app.Person;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

public class NotificationReaderService extends NotificationListenerService {

    private static final String TAG = "NotificationReader";

    public static final String PREFS_NAME = "vl_bridge_prefs";

    public static final String KEY_MONITORED_PACKAGES = "monitored_packages";
    public static final String KEY_DISABLED_PACKAGES = "disabled_packages";
    public static final String KEY_LAST_NOTIFICATION_SPOKEN = "last_notification_spoken";
    public static final String KEY_RECENT_NOTIF_JSON = "recent_notifications_json";

    public static final String KEY_TTS_ENABLED = "notif_tts_enabled";
    public static final String KEY_TTS_VOLUME = "notif_tts_volume";
    public static final String KEY_TTS_PERSONA = "notif_tts_persona";
    public static final String KEY_TTS_SPEECH_RATE = "tts_speech_rate";
    public static final String KEY_TTS_SHARE_RATE_NOTIF = "tts_share_rate_notif";
    public static final String KEY_TTS_CUSTOM_PITCH = "tts_custom_pitch";
    public static final String KEY_TTS_NATIVE_VOICE = "tts_native_voice_name";
    public static final String KEY_TTS_ENGINE = "tts_engine_package";

    public static final String KEY_READ_DURING_DND = "read_during_dnd";
    public static final String KEY_READ_MODE = "notif_read_mode";

    public static final String KEY_PROACTIVE_ASSISTANT_ENABLED =
            "proactive_notif_assistant_enabled";

    public static final String KEY_PROACTIVE_VOICE_ENABLED =
            "proactive_notif_voice_enabled";

    public static final String KEY_PROACTIVE_QUIET_ENABLED =
            "proactive_notif_quiet_enabled";

    public static final String KEY_PROACTIVE_QUIET_START_HOUR =
            "proactive_notif_quiet_start_hour";

    public static final String KEY_PROACTIVE_QUIET_END_HOUR =
            "proactive_notif_quiet_end_hour";

    // Quick Settings Tile: Đọc thông báo.
    // This preference is independent from the assistant tile and global TTS config.
    public static final String KEY_QUICK_TILE_READER_ENABLED =
            "tts_reader_enabled";

    public static final String KEY_QUICK_TILE_READER_REASON =
            "tts_reader_enabled_reason";

    private static final String PROACTIVE_CHANNEL_ID =
            "vl_proactive_work";

    private static final long DEDUPE_WINDOW_MS = 3000L;

    private static final int MAX_STORED_RECENT = 2000;

    private static final Set<String> DEFAULT_IMPORTANT_PACKAGES =
            new HashSet<>(Arrays.asList(
                    "com.zing.zalo",
                    "com.facebook.orca",
                    "com.facebook.mlite",
                    "com.facebook.katana",
                    "org.telegram.messenger",
                    "com.viber.voip",
                    "com.whatsapp",
                    "com.VCB",
                    "com.mbmobile",
                    "vn.com.techcombank.bb.app",
                    "com.mservice.momotransfer",
                    "vn.com.vng.zalopay",
                    "com.vnpay.bidv",
                    "com.tpb.mb.gprsandroid",
                    "com.vietinbank.ipay",
                    "mobile.acb.com.vn",
                    "com.vnpay.vpbankonline",
                    "com.vpbank.neo",
                    "com.vnpay.Agribank3g",
                    "com.agr.agribankplus",
                    "com.sacombank.ewallet",
                    "vn.com.sacombank.mbanking",
                    "com.vib.myvib2",
                    "com.vib.myvib",
                    "com.viettel.viettelpay",
                    "com.bplus.vtpay",
                    "com.vnptpay.android",
                    "vn.com.hdbank.hdbank",
                    "com.seabank.mb1",
                    "com.ocb.omni",
                    "vn.com.msb.smartbank",
                    "com.shb.mobile",
                    "com.cake.app",
                    "io.lifestyle.timo",
                    "vn.timo.timo",
                    "com.eximbank.edigi",
                    "com.google.android.apps.messaging",
                    "com.samsung.android.messaging",
                    "com.android.mms"
            ));

    private static volatile NotificationReaderService activeInstance;

    private static volatile boolean listenerConnected = false;

    // Deduplication cache: key = package + notification ID + text.
    private final ConcurrentHashMap<String, Long> recentMessageCache =
            new ConcurrentHashMap<>();

    private Handler mainHandler;

    // ---------------------------------------------------------------------
    // QUICK SETTINGS: NOTIFICATION READER TILE
    // ---------------------------------------------------------------------

    /**
     * Returns the independent notification-reader Tile state.
     *
     * Default is true to preserve existing notification-reading behavior
     * for users who have not used this Tile before.
     */
    public static boolean isReaderEnabled(Context context) {

        if (context == null) {
            return false;
        }

        Context appContext = context.getApplicationContext();

        if (appContext == null) {
            appContext = context;
        }

        SharedPreferences prefs = appContext.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        return prefs.getBoolean(
                KEY_QUICK_TILE_READER_ENABLED,
                true
        );
    }

    /**
     * Changes only the notification-reader Tile state.
     *
     * It does not modify:
     * - Assistant wake-word state.
     * - Global TTS configuration.
     * - Notification monitoring package selection.
     */
    public static void setReaderEnabled(
            Context context,
            boolean enabled,
            String reason
    ) {

        if (context == null) {
            return;
        }

        Context appContext = context.getApplicationContext();

        if (appContext == null) {
            appContext = context;
        }

        SharedPreferences prefs = appContext.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        prefs.edit()
                .putBoolean(
                        KEY_QUICK_TILE_READER_ENABLED,
                        enabled
                )
                .putString(
                        KEY_QUICK_TILE_READER_REASON,
                        reason == null ? "" : reason
                )
                .apply();

        Log.i(
                TAG,
                "Notification reader Tile changed: enabled="
                        + enabled
                        + ", reason="
                        + reason
        );
    }

    // ---------------------------------------------------------------------
    // NOTIFICATION LISTENER STATUS
    // ---------------------------------------------------------------------

    public static boolean isListenerConnected() {

        return listenerConnected && activeInstance != null;
    }

    public static boolean isNotificationAccessGranted(Context context) {

        if (context == null) {
            return false;
        }

        try {

            String flat = android.provider.Settings.Secure.getString(
                    context.getContentResolver(),
                    "enabled_notification_listeners"
            );

            ComponentName cn = new ComponentName(
                    context,
                    NotificationReaderService.class
            );

            return flat != null
                    && flat.contains(cn.flattenToString());

        } catch (Exception ignored) {

            return false;
        }
    }

    public static void ensureRebindIfPermitted(Context context) {

        if (context == null) {
            return;
        }

        try {

            String flat = android.provider.Settings.Secure.getString(
                    context.getContentResolver(),
                    "enabled_notification_listeners"
            );

            ComponentName cn = new ComponentName(
                    context,
                    NotificationReaderService.class
            );

            if (flat != null
                    && flat.contains(cn.flattenToString())
                    && !isListenerConnected()) {

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    requestRebind(cn);
                }
            }

        } catch (Exception ignored) {
        }
    }

    // ---------------------------------------------------------------------
    // FOREGROUND SERVICE COORDINATION
    // ---------------------------------------------------------------------

    private static void ensureForegroundServiceAlive(Context context) {

        if (context == null) {
            return;
        }

        if (AiForegroundService.isServiceRunning()) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && !ViLuongBridgePlugin.isAppInForeground()) {

            // Avoid starting a foreground service from the background
            // when Android 12+ restrictions prohibit it.
            return;
        }

        try {

            Intent svc = new Intent(
                    context,
                    AiForegroundService.class
            );

            svc.setAction(
                    AiForegroundService.ACTION_KEEP_NOTIF_ALIVE
            );

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {

                context.startForegroundService(svc);

            } else {

                context.startService(svc);
            }

        } catch (Exception ignored) {
        }
    }

    // ---------------------------------------------------------------------
    // SERVICE LIFECYCLE
    // ---------------------------------------------------------------------

    @Override
    public void onCreate() {

        super.onCreate();

        activeInstance = this;

        mainHandler = new Handler(Looper.getMainLooper());

        AudioCoordinator coordinator =
                AudioCoordinator.getInstance(this);

        coordinator.refreshTtsConfigFromPrefs();

        coordinator.scheduleDrainSpeechQueue();

        ensureForegroundServiceAlive(this);
    }

    @Override
    public int onStartCommand(
            Intent intent,
            int flags,
            int startId
    ) {

        activeInstance = this;

        AudioCoordinator coordinator =
                AudioCoordinator.getInstance(this);

        coordinator.refreshTtsConfigFromPrefs();

        coordinator.scheduleDrainSpeechQueue();

        ensureForegroundServiceAlive(this);

        return START_STICKY;
    }

    @Override
    public void onListenerConnected() {

        super.onListenerConnected();

        activeInstance = this;

        listenerConnected = true;

        Log.i(TAG, "NotificationListenerService connected");

        ensureForegroundServiceAlive(this);

        AudioCoordinator coordinator =
                AudioCoordinator.getInstance(this);

        coordinator.refreshTtsConfigFromPrefs();

        coordinator.scheduleDrainSpeechQueue();
    }

    @Override
    public void onListenerDisconnected() {

        listenerConnected = false;

        Log.w(
                TAG,
                "NotificationListenerService disconnected - requesting rebind"
        );

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {

            try {

                requestRebind(
                        new ComponentName(
                                this,
                                NotificationReaderService.class
                        )
                );

            } catch (Exception ignored) {
            }
        }

        if (mainHandler != null) {

            mainHandler.postDelayed(
                    () -> ensureRebindIfPermitted(
                            getApplicationContext()
                    ),
                    2000L
            );
        }

        super.onListenerDisconnected();
    }

    // ---------------------------------------------------------------------
    // NOTIFICATION SPEECH HELPERS
    // ---------------------------------------------------------------------

    public static void enqueueNotificationSpeech(
            Context context,
            String text,
            boolean interruptReplayBatch
    ) {

        if (context == null
                || text == null
                || text.trim().isEmpty()) {

            return;
        }

        AudioCoordinator.getInstance(context)
                .enqueueNotificationSpeech(
                        text.trim(),
                        interruptReplayBatch
                );
    }

    public static void replayLastNotificationTenTimes(
            Context context,
            String fallbackText
    ) {

        if (context == null) {
            return;
        }

        Context appCtx = context.getApplicationContext();

        SharedPreferences prefs = appCtx.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        String target = prefs.getString(
                KEY_LAST_NOTIFICATION_SPOKEN,
                ""
        );

        if (target == null || target.trim().isEmpty()) {

            target = (
                    fallbackText != null
                            && !fallbackText.trim().isEmpty()
            )
                    ? fallbackText.trim()
                    : "Thông báo từ Zalo. Khách hàng: Tin nhắn kiểm tra đọc thông báo.";
        }

        AudioCoordinator.getInstance(appCtx)
                .replayNotificationBatchTenTimes(target.trim());
    }

    // ---------------------------------------------------------------------
    // TTS CONFIGURATION
    // ---------------------------------------------------------------------

    public static void saveTtsConfig(
            Context context,
            boolean enabled,
            int volume,
            String persona
    ) {

        if (context == null) {
            return;
        }

        SharedPreferences prefs = context.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        float existingRate = prefs.getFloat(
                KEY_TTS_SPEECH_RATE,
                1.0f
        );

        boolean existingShare = prefs.getBoolean(
                KEY_TTS_SHARE_RATE_NOTIF,
                true
        );

        boolean existingDnd = prefs.getBoolean(
                KEY_READ_DURING_DND,
                false
        );

        saveTtsConfig(
                context,
                enabled,
                volume,
                persona,
                existingRate,
                existingShare,
                existingDnd
        );
    }

    public static void saveTtsConfig(
            Context context,
            boolean enabled,
            int volume,
            String persona,
            float speechRate,
            boolean shareRateWithNotifications,
            boolean readDuringDnd
    ) {

        if (context == null) {
            return;
        }

        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(
                        PREFS_NAME,
                        Context.MODE_PRIVATE
                );

        String existingMode = prefs.getString(
                KEY_READ_MODE,
                "selected"
        );

        saveTtsConfig(
                context,
                enabled,
                volume,
                persona,
                speechRate,
                shareRateWithNotifications,
                readDuringDnd,
                existingMode
        );
    }

    public static void saveTtsConfig(
            Context context,
            boolean enabled,
            int volume,
            String persona,
            float speechRate,
            boolean shareRateWithNotifications,
            boolean readDuringDnd,
            String readMode
    ) {

        if (context == null) {
            return;
        }

        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(
                        PREFS_NAME,
                        Context.MODE_PRIVATE
                );

        float existingPitch = prefs.getFloat(
                KEY_TTS_CUSTOM_PITCH,
                0f
        );

        String existingVoice = prefs.getString(
                KEY_TTS_NATIVE_VOICE,
                ""
        );

        String existingEngine = prefs.getString(
                KEY_TTS_ENGINE,
                ""
        );

        saveTtsConfig(
                context,
                enabled,
                volume,
                persona,
                speechRate,
                shareRateWithNotifications,
                readDuringDnd,
                readMode,
                existingPitch,
                existingVoice,
                existingEngine
        );
    }

    public static void saveTtsConfig(
            Context context,
            boolean enabled,
            int volume,
            String persona,
            float speechRate,
            boolean shareRateWithNotifications,
            boolean readDuringDnd,
            String readMode,
            float customPitch,
            String nativeVoiceName,
            String ttsEngine
    ) {

        if (context == null) {
            return;
        }

        Context appCtx = context.getApplicationContext();

        int clampedVol = Math.max(
                0,
                Math.min(100, volume)
        );

        float clampedRate = Math.max(
                0.6f,
                Math.min(1.6f, speechRate)
        );

        float clampedPitch = customPitch > 0.1f
                ? Math.max(
                        0.6f,
                        Math.min(1.6f, customPitch)
                )
                : 0f;

        String safePersona = (
                persona != null
                        && !persona.trim().isEmpty()
        )
                ? persona.trim()
                : "gentle_girl";

        String safeMode = (
                "all".equals(readMode)
                        || "important".equals(readMode)
                        || "off".equals(readMode)
                        || "selected".equals(readMode)
        )
                ? readMode
                : "selected";

        String safeVoice = nativeVoiceName != null
                ? nativeVoiceName.trim()
                : "";

        String safeEngine = ttsEngine != null
                ? ttsEngine.trim()
                : "";

        SharedPreferences prefs = appCtx.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        prefs.edit()

                .putBoolean(
                        KEY_TTS_ENABLED,
                        enabled
                )

                .putInt(
                        KEY_TTS_VOLUME,
                        clampedVol
                )

                .putString(
                        KEY_TTS_PERSONA,
                        safePersona
                )

                .putFloat(
                        KEY_TTS_SPEECH_RATE,
                        clampedRate
                )

                .putBoolean(
                        KEY_TTS_SHARE_RATE_NOTIF,
                        shareRateWithNotifications
                )

                .putBoolean(
                        KEY_READ_DURING_DND,
                        readDuringDnd
                )

                .putString(
                        KEY_READ_MODE,
                        safeMode
                )

                .putFloat(
                        KEY_TTS_CUSTOM_PITCH,
                        clampedPitch
                )

                .putString(
                        KEY_TTS_NATIVE_VOICE,
                        safeVoice
                )

                .putString(
                        KEY_TTS_ENGINE,
                        safeEngine
                )

                .commit();

        AudioCoordinator.getInstance(appCtx)
                .updateLiveTtsConfig(
                        enabled,
                        clampedVol,
                        safePersona,
                        clampedRate,
                        shareRateWithNotifications,
                        clampedPitch,
                        safeVoice,
                        safeEngine
                );
    }

    // ---------------------------------------------------------------------
    // DO NOT DISTURB
    // ---------------------------------------------------------------------

    public static boolean isDeviceInDoNotDisturb(Context context) {

        if (context == null
                || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {

            return false;
        }

        try {

            NotificationManager nm =
                    (NotificationManager) context.getSystemService(
                            Context.NOTIFICATION_SERVICE
                    );

            if (nm == null) {
                return false;
            }

            int filter = nm.getCurrentInterruptionFilter();

            return filter == NotificationManager.INTERRUPTION_FILTER_PRIORITY
                    || filter == NotificationManager.INTERRUPTION_FILTER_NONE
                    || filter == NotificationManager.INTERRUPTION_FILTER_ALARMS;

        } catch (Exception ignored) {

            return false;
        }
    }

    public static boolean shouldSuppressSpeechForDnd(Context context) {

        if (context == null) {
            return false;
        }

        SharedPreferences prefs = context.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        boolean allowDuringDnd = prefs.getBoolean(
                KEY_READ_DURING_DND,
                false
        );

        if (allowDuringDnd) {
            return false;
        }

        return isDeviceInDoNotDisturb(context);
    }

    // ---------------------------------------------------------------------
    // MONITORED PACKAGES
    // ---------------------------------------------------------------------

    public static void saveMonitoredPackages(
            Context context,
            Set<String> packages,
            Set<String> disabledPackages
    ) {

        if (context == null || packages == null) {
            return;
        }

        SharedPreferences prefs = context.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        SharedPreferences.Editor editor = prefs.edit()
                .putStringSet(
                        KEY_MONITORED_PACKAGES,
                        new HashSet<>(packages)
                );

        if (disabledPackages != null) {

            editor.putStringSet(
                    KEY_DISABLED_PACKAGES,
                    new HashSet<>(disabledPackages)
            );
        }

        editor.apply();
    }

    public static void saveMonitoredPackages(
            Context context,
            Set<String> packages
    ) {

        saveMonitoredPackages(
                context,
                packages,
                null
        );
    }

    private Set<String> loadMonitoredPackages() {

        SharedPreferences prefs = getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        if (prefs.contains(KEY_MONITORED_PACKAGES)) {

            Set<String> saved = prefs.getStringSet(
                    KEY_MONITORED_PACKAGES,
                    new HashSet<>()
            );

            return saved != null
                    ? new HashSet<>(saved)
                    : new HashSet<>();
        }

        return new HashSet<>(DEFAULT_IMPORTANT_PACKAGES);
    }

    private Set<String> loadDisabledPackages() {

        SharedPreferences prefs = getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        Set<String> disabled = prefs.getStringSet(
                KEY_DISABLED_PACKAGES,
                null
        );

        return disabled != null
                ? new HashSet<>(disabled)
                : new HashSet<>();
    }

    // ---------------------------------------------------------------------
    // IMPORTANT NOTIFICATION DETECTION
    // ---------------------------------------------------------------------

    private boolean isImportantPackageOrMessage(
            String pkg,
            String appName,
            String sender,
            String message
    ) {

        if (DEFAULT_IMPORTANT_PACKAGES.contains(pkg)) {
            return true;
        }

        String combined = stripAccentsLower(
                pkg + " " + appName + " " + sender + " " + message
        );

        return combined.contains("zalo")
                || combined.contains("messenger")
                || combined.contains("facebook.orca")
                || combined.contains("telegram")
                || combined.contains("bank")
                || combined.contains("vcb")
                || combined.contains("vietcombank")
                || combined.contains("mbmobile")
                || combined.contains("techcombank")
                || combined.contains("momo")
                || combined.contains("zalopay")
                || combined.contains("viettelpay")
                || combined.contains("viettel money")
                || combined.contains("bidv")
                || combined.contains("acb")
                || combined.contains("tpbank")
                || combined.contains("vpbank")
                || combined.contains("agribank")
                || combined.contains("sacombank")
                || combined.contains("myvib")
                || combined.contains("hdbank")
                || combined.contains("seabank")
                || combined.contains("ocb")
                || combined.contains("msb")
                || combined.contains("shb")
                || combined.contains("timo")
                || combined.contains("cake")
                || combined.contains("vietin")
                || combined.contains("chuyen khoan")
                || combined.contains("bien dong so du")
                || combined.contains("nhan duoc")
                || combined.contains("cong tien")
                || combined.contains("so du")
                || combined.contains("giao dich")
                || combined.contains("vnd")
                || combined.contains("cuoc goi nho")
                || combined.contains("missed call")
                || combined.contains("com.android.mms")
                || combined.contains("messaging")
                || combined.contains("dialer")
                || combined.contains("incallui");
    }

    private static String stripAccentsLower(String input) {

        if (input == null) {
            return "";
        }

        String normalized = java.text.Normalizer.normalize(
                input,
                java.text.Normalizer.Form.NFD
        );

        return normalized
                .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
                .replace('đ', 'd')
                .replace('Đ', 'D')
                .toLowerCase(Locale.ROOT)
                .trim();
    }

    private boolean isPackageMonitored(
            String pkg,
            Set<String> monitored,
            Set<String> disabled
    ) {

        if (disabled.contains(pkg)) {
            return false;
        }

        if (monitored.contains(pkg)) {
            return true;
        }

        SharedPreferences prefs = getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        if (prefs.contains(KEY_MONITORED_PACKAGES)) {
            return false;
        }

        if (DEFAULT_IMPORTANT_PACKAGES.contains(pkg)) {
            return true;
        }

        String lower = pkg.toLowerCase(Locale.ROOT);

        return lower.contains("zalo")
                || lower.contains("facebook.orca")
                || lower.contains("facebook.mlite")
                || lower.contains("messenger")
                || lower.contains("telegram")
                || lower.contains("vcb")
                || lower.contains("vietcombank")
                || lower.contains("mbmobile")
                || lower.contains("techcombank")
                || lower.contains("momo")
                || lower.contains("zalopay")
                || lower.contains("viettelpay")
                || lower.contains("vtpay")
                || lower.contains("bidv")
                || lower.contains("acb")
                || lower.contains("tpb")
                || lower.contains("vpbank")
                || lower.contains("agribank")
                || lower.contains("sacombank")
                || lower.contains("myvib")
                || lower.contains("hdbank")
                || lower.contains("seabank")
                || lower.contains("ocb")
                || lower.contains("smartbank")
                || lower.contains("shb")
                || lower.contains("timo")
                || lower.contains("cake")
                || lower.contains("vietinbank")
                || lower.equals("com.android.mms")
                || lower.equals("com.samsung.android.messaging")
                || lower.equals("com.google.android.apps.messaging");
    }

    // ---------------------------------------------------------------------
    // NOTIFICATION DEDUPLICATION
    // ---------------------------------------------------------------------

    private void purgeExpiredDedupeEntries(long now) {

        Iterator<Map.Entry<String, Long>> it =
                recentMessageCache.entrySet().iterator();

        while (it.hasNext()) {

            Map.Entry<String, Long> entry = it.next();

            if (entry.getValue() == null
                    || (now - entry.getValue()) >= DEDUPE_WINDOW_MS) {

                it.remove();
            }
        }
    }

    // ---------------------------------------------------------------------
    // NOTIFICATION CONTENT EXTRACTION
    // ---------------------------------------------------------------------

    private static class ExtractedContent {

        String sender;

        String message;

        boolean hasConcreteMessage;
    }

    private ExtractedContent extractNotificationContent(
            Notification notification
    ) {

        ExtractedContent out = new ExtractedContent();

        out.sender = "Thông báo";
        out.message = "";
        out.hasConcreteMessage = false;

        Bundle extras = notification.extras;

        if (extras == null) {

            if (notification.tickerText != null
                    && !notification.tickerText.toString().trim().isEmpty()) {

                out.message = notification.tickerText.toString().trim();

                out.hasConcreteMessage = true;
            }

            return out;
        }

        CharSequence titleSeq = extras.getCharSequence(
                Notification.EXTRA_TITLE
        );

        if (titleSeq == null) {

            titleSeq = extras.getCharSequence(
                    Notification.EXTRA_CONVERSATION_TITLE
            );
        }

        if (titleSeq != null
                && !titleSeq.toString().trim().isEmpty()) {

            out.sender = titleSeq.toString().trim();
        }

        // 1. MessagingStyle messages.
        try {

            Parcelable[] messages = extras.getParcelableArray(
                    Notification.EXTRA_MESSAGES
            );

            if (messages != null && messages.length > 0) {

                for (int i = messages.length - 1; i >= 0; i--) {

                    if (messages[i] instanceof Bundle) {

                        Bundle msgBundle = (Bundle) messages[i];

                        CharSequence msgText =
                                msgBundle.getCharSequence("text");

                        if (msgText != null
                                && !msgText.toString().trim().isEmpty()) {

                            out.message = msgText.toString().trim();

                            out.hasConcreteMessage = true;

                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {

                                Person person =
                                        msgBundle.getParcelable("sender_person");

                                if (person != null
                                        && person.getName() != null
                                        && !person.getName().toString().trim().isEmpty()) {

                                    out.sender = person.getName()
                                            .toString()
                                            .trim();
                                }
                            }

                            if ("Thông báo".equals(out.sender)) {

                                CharSequence senderSeq =
                                        msgBundle.getCharSequence("sender");

                                if (senderSeq != null
                                        && !senderSeq.toString().trim().isEmpty()) {

                                    out.sender = senderSeq.toString().trim();
                                }
                            }

                            break;
                        }
                    }
                }
            }

        } catch (Exception error) {

            Log.w(TAG, "Unable to extract MessagingStyle content", error);
        }

        // 2. Fallback to standard notification text fields.
        if (out.message.isEmpty()) {

            CharSequence bigTextSeq =
                    extras.getCharSequence(Notification.EXTRA_BIG_TEXT);

            CharSequence textSeq =
                    extras.getCharSequence(Notification.EXTRA_TEXT);

            CharSequence[] textLines =
                    extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);

            CharSequence subSeq =
                    extras.getCharSequence(Notification.EXTRA_SUB_TEXT);

            if (textLines != null && textLines.length > 0) {

                for (int i = textLines.length - 1; i >= 0; i--) {

                    if (textLines[i] != null
                            && !textLines[i].toString().trim().isEmpty()) {

                        out.message = textLines[i].toString().trim();

                        out.hasConcreteMessage = true;

                        break;
                    }
                }
            }

            if (out.message.isEmpty()
                    && bigTextSeq != null
                    && !bigTextSeq.toString().trim().isEmpty()) {

                out.message = bigTextSeq.toString().trim();

                out.hasConcreteMessage = true;

            } else if (out.message.isEmpty()
                    && textSeq != null
                    && !textSeq.toString().trim().isEmpty()) {

                out.message = textSeq.toString().trim();

                out.hasConcreteMessage = true;

            } else if (out.message.isEmpty()
                    && subSeq != null
                    && !subSeq.toString().trim().isEmpty()) {

                out.message = subSeq.toString().trim();

            } else if (out.message.isEmpty()
                    && notification.tickerText != null
                    && !notification.tickerText.toString().trim().isEmpty()) {

                out.message = notification.tickerText.toString().trim();

                out.hasConcreteMessage = true;
            }
        }

        return out;
    }

    // ---------------------------------------------------------------------
    // RECENT NOTIFICATION HISTORY
    // ---------------------------------------------------------------------

    private void recordRecentNotification(
            String uniqueKey,
            int notifId,
            long postTime,
            String pkg,
            String appName,
            String sender,
            String message,
            String logLine,
            String spokenText
    ) {

        try {

            SharedPreferences prefs = getSharedPreferences(
                    PREFS_NAME,
                    Context.MODE_PRIVATE
            );

            String existing = prefs.getString(
                    KEY_RECENT_NOTIF_JSON,
                    "[]"
            );

            JSONArray arr = new JSONArray(existing);

            JSONArray next = new JSONArray();

            JSONObject item = new JSONObject();

            item.put("uniqueKey", uniqueKey);
            item.put("notifId", notifId);
            item.put("postTime", postTime);
            item.put("packageName", pkg);
            item.put("appName", appName);
            item.put("sender", sender);
            item.put("message", message);
            item.put("logLine", logLine);

            item.put(
                    "timestamp",
                    postTime > 0
                            ? postTime
                            : System.currentTimeMillis()
            );

            next.put(item);

            for (int i = 0;
                 i < arr.length() && next.length() < MAX_STORED_RECENT;
                 i++) {

                JSONObject prev = arr.optJSONObject(i);

                if (prev != null
                        && !uniqueKey.equals(
                                prev.optString("uniqueKey")
                        )) {

                    next.put(prev);
                }
            }

            prefs.edit()

                    .putString(
                            KEY_LAST_NOTIFICATION_SPOKEN,
                            spokenText
                    )

                    .putString(
                            KEY_RECENT_NOTIF_JSON,
                            next.toString()
                    )

                    .apply();

        } catch (Exception error) {

            Log.w(TAG, "Unable to save recent notification", error);
        }
    }

    public static List<JSONObject> getStoredRecentNotifications(
            Context context
    ) {

        List<JSONObject> list = new ArrayList<>();

        if (context == null) {
            return list;
        }

        try {

            SharedPreferences prefs = context.getSharedPreferences(
                    PREFS_NAME,
                    Context.MODE_PRIVATE
            );

            String raw = prefs.getString(
                    KEY_RECENT_NOTIF_JSON,
                    "[]"
            );

            JSONArray arr = new JSONArray(raw);

            for (int i = 0; i < arr.length(); i++) {

                JSONObject obj = arr.optJSONObject(i);

                if (obj != null) {
                    list.add(obj);
                }
            }

        } catch (Exception error) {

            Log.w(TAG, "Unable to read recent notifications", error);
        }

        return list;
    }

    // ---------------------------------------------------------------------
    // PROACTIVE ASSISTANT CONFIGURATION
    // ---------------------------------------------------------------------

    public static void setProactiveAssistantEnabled(
            Context context,
            boolean enabled,
            boolean voiceEnabled,
            boolean quietEnabled,
            int quietStartHour,
            int quietEndHour
    ) {

        if (context == null) {
            return;
        }

        context.getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        ).edit()

                .putBoolean(
                        KEY_PROACTIVE_ASSISTANT_ENABLED,
                        enabled
                )

                .putBoolean(
                        KEY_PROACTIVE_VOICE_ENABLED,
                        voiceEnabled
                )

                .putBoolean(
                        KEY_PROACTIVE_QUIET_ENABLED,
                        quietEnabled
                )

                .putInt(
                        KEY_PROACTIVE_QUIET_START_HOUR,
                        Math.max(0, Math.min(23, quietStartHour))
                )

                .putInt(
                        KEY_PROACTIVE_QUIET_END_HOUR,
                        Math.max(0, Math.min(23, quietEndHour))
                )

                .apply();
    }

    private boolean isInProactiveQuietHours(
            SharedPreferences prefs
    ) {

        if (!prefs.getBoolean(
                KEY_PROACTIVE_QUIET_ENABLED,
                false
        )) {
            return false;
        }

        java.util.Calendar now =
                java.util.Calendar.getInstance();

        int hour = now.get(
                java.util.Calendar.HOUR_OF_DAY
        );

        int start = Math.max(
                0,
                Math.min(
                        23,
                        prefs.getInt(
                                KEY_PROACTIVE_QUIET_START_HOUR,
                                22
                        )
                )
        );

        int end = Math.max(
                0,
                Math.min(
                        23,
                        prefs.getInt(
                                KEY_PROACTIVE_QUIET_END_HOUR,
                                7
                        )
                )
        );

        if (start == end) {
            return false;
        }

        return start < end
                ? hour >= start && hour < end
                : hour >= start || hour < end;
    }

    // ---------------------------------------------------------------------
    // WORK / CUSTOMER NOTIFICATION DETECTION
    // ---------------------------------------------------------------------

    private boolean isWorkOrCustomerNotification(
            String appName,
            String sender,
            String message
    ) {

        String text = (
                (appName == null ? "" : appName)
                        + " "
                        + (sender == null ? "" : sender)
                        + " "
                        + (message == null ? "" : message)
        ).toLowerCase(Locale.ROOT);

        String normalized = java.text.Normalizer.normalize(
                text,
                java.text.Normalizer.Form.NFD
        )
                .replaceAll("\\p{M}+", "")
                .replace('đ', 'd');

        String[] keywords = new String[]{
                "chuyen khoan",
                "da chuyen",
                "nhan tien",
                "tien coc",
                "dat coc",
                "coc may",
                "thanh toan",
                "bao gia",
                "don hang",
                "giao may",
                "sua chua",
                "bao hanh",
                "khach hang",
                "hoi mua",
                "mua may",
                "may may",
                "may chat",
                "tui xach",
                "ba lo",
                "giay dep",
                "xac nhan don",
                "cong no"
        };

        for (String keyword : keywords) {

            if (normalized.contains(keyword)) {
                return true;
            }
        }

        String app = appName == null
                ? ""
                : appName.toLowerCase(Locale.ROOT);

        boolean chatApp =
                app.contains("zalo")
                        || app.contains("messenger")
                        || app.contains("facebook")
                        || app.contains("telegram")
                        || app.contains("whatsapp")
                        || app.contains("viber");

        if (chatApp
                && sender != null
                && !sender.trim().isEmpty()
                && message != null
                && message.trim().length() >= 6) {

            return true;
        }

        boolean bankApp =
                app.contains("acb")
                        || app.contains("mb bank")
                        || app.contains("vietcombank")
                        || app.contains("vietinbank")
                        || app.contains("bidv")
                        || app.contains("techcombank")
                        || app.contains("sacombank")
                        || app.contains("vpbank")
                        || app.contains("agribank")
                        || app.contains("tpbank")
                        || app.contains("hdbank")
                        || app.contains("vib")
                        || app.contains("ocb")
                        || app.contains("msb")
                        || app.contains("shb")
                        || app.contains("seabank")
                        || app.contains("momo")
                        || app.contains("zalopay")
                        || app.contains("viettel money");

        return bankApp
                && message != null
                && message.matches("(?s).*\\d.*");
    }

    // ---------------------------------------------------------------------
    // PROACTIVE WORK HEADS-UP NOTIFICATION
    // ---------------------------------------------------------------------

    private void postProactiveWorkHeadsUp(
            String appName,
            String sender,
            String message,
            String packageName,
            int notificationId,
            long postTime
    ) {

        if (ViLuongBridgePlugin.isAppInForeground()) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        if (!prefs.getBoolean(
                KEY_PROACTIVE_ASSISTANT_ENABLED,
                true
        )) {
            return;
        }

        if (!isWorkOrCustomerNotification(
                appName,
                sender,
                message
        )) {
            return;
        }

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(
                        Manifest.permission.POST_NOTIFICATIONS
                ) != PackageManager.PERMISSION_GRANTED) {

            return;
        }

        try {

            NotificationManager manager =
                    (NotificationManager) getSystemService(
                            Context.NOTIFICATION_SERVICE
                    );

            if (manager == null) {
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && manager.getNotificationChannel(
                            PROACTIVE_CHANNEL_ID
                    ) == null) {

                NotificationChannel channel =
                        new NotificationChannel(
                                PROACTIVE_CHANNEL_ID,
                                "Trợ lý công việc Vĩ Lương",
                                NotificationManager.IMPORTANCE_HIGH
                        );

                channel.setDescription(
                        "Thông báo công việc và khách hàng cần xử lý ngay"
                );

                channel.setShowBadge(true);

                manager.createNotificationChannel(channel);
            }

            String cleanSender = sender == null
                    ? ""
                    : sender.trim();

            String body = (
                    !cleanSender.isEmpty()
                            && !"Thông báo".equals(cleanSender)
                            && !cleanSender.equalsIgnoreCase(appName)
            )
                    ? cleanSender + ": " + message
                    : message;

            String createCommand = (
                    "tạo đơn "
                            + (
                                    cleanSender.isEmpty()
                                            ? ""
                                            : cleanSender + " "
                            )
                            + message
            ).trim();

            String historyCommand =
                    "mở tab Lịch sử thông báo";

            int baseCode = Math.abs(
                    (
                            packageName
                                    + "|"
                                    + notificationId
                                    + "|"
                                    + postTime
                    ).hashCode()
            );

            Intent createIntent = new Intent(
                    this,
                    MainActivity.class
            );

            createIntent.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
            );

            createIntent.putExtra(
                    MainActivity.EXTRA_PENDING_VOICE_COMMAND,
                    createCommand
            );

            createIntent.putExtra(
                    MainActivity.EXTRA_SKIP_AUTO_LISTEN,
                    true
            );

            createIntent.putExtra(
                    MainActivity.EXTRA_ASSISTANT_TRIGGER,
                    "proactive_notification_create"
            );

            PendingIntent createPending =
                    PendingIntent.getActivity(
                            this,
                            baseCode,
                            createIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT
                                    | PendingIntent.FLAG_IMMUTABLE
                    );

            Intent historyIntent = new Intent(
                    this,
                    MainActivity.class
            );

            historyIntent.addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
            );

            historyIntent.putExtra(
                    MainActivity.EXTRA_PENDING_VOICE_COMMAND,
                    historyCommand
            );

            historyIntent.putExtra(
                    MainActivity.EXTRA_SKIP_AUTO_LISTEN,
                    true
            );

            historyIntent.putExtra(
                    MainActivity.EXTRA_ASSISTANT_TRIGGER,
                    "proactive_notification_history"
            );

            PendingIntent historyPending =
                    PendingIntent.getActivity(
                            this,
                            baseCode + 1,
                            historyIntent,
                            PendingIntent.FLAG_UPDATE_CURRENT
                                    | PendingIntent.FLAG_IMMUTABLE
                    );

            Notification.Builder builder =
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? new Notification.Builder(
                                    this,
                                    PROACTIVE_CHANNEL_ID
                            )
                            : new Notification.Builder(this)
                                    .setPriority(Notification.PRIORITY_HIGH);

            builder.setSmallIcon(
                            android.R.drawable.ic_dialog_info
                    )

                    .setContentTitle(
                            "VĨ LƯƠNG · Có thông báo công việc"
                    )

                    .setContentText(
                            body.length() > 120
                                    ? body.substring(0, 117) + "…"
                                    : body
                    )

                    .setStyle(
                            new Notification.BigTextStyle()
                                    .bigText(body)
                    )

                    .setWhen(postTime)

                    .setShowWhen(true)

                    .setCategory(Notification.CATEGORY_MESSAGE)

                    .setVisibility(Notification.VISIBILITY_PRIVATE)

                    .setAutoCancel(true)

                    .setOnlyAlertOnce(true)

                    .setContentIntent(historyPending);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {

                builder.addAction(
                        new Notification.Action.Builder(
                                Icon.createWithResource(
                                        this,
                                        android.R.drawable.ic_menu_add
                                ),
                                "Tạo đơn",
                                createPending
                        ).build()
                );

                builder.addAction(
                        new Notification.Action.Builder(
                                Icon.createWithResource(
                                        this,
                                        android.R.drawable.ic_menu_save
                                ),
                                "Lưu lịch sử",
                                historyPending
                        ).build()
                );
            }

            int id = 0x56000000 ^ baseCode;

            manager.notify(
                    id,
                    builder.build()
            );

        } catch (Exception error) {

            Log.w(
                    TAG,
                    "Không thể hiện heads-up gợi ý công việc: "
                            + error.getMessage(),
                    error
            );
        }
    }

    // ---------------------------------------------------------------------
    // MAIN NOTIFICATION CALLBACK
    // ---------------------------------------------------------------------

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {

        if (sbn == null || sbn.getNotification() == null) {
            return;
        }

        String pkg = sbn.getPackageName();

        if (pkg == null || pkg.equals(getPackageName())) {
            return;
        }

        Notification notification = sbn.getNotification();

        // Skip persistent foreground-service and ongoing notifications.
        if ((notification.flags & Notification.FLAG_ONGOING_EVENT) != 0) {
            return;
        }

        if ((notification.flags & Notification.FLAG_FOREGROUND_SERVICE) != 0) {
            return;
        }

        ExtractedContent content =
                extractNotificationContent(notification);

        String message = content.message;

        String sender = content.sender;

        if (message.isEmpty()) {
            return;
        }

        // Skip bare group summary headers without concrete message content.
        if ((notification.flags & Notification.FLAG_GROUP_SUMMARY) != 0
                && !content.hasConcreteMessage) {

            return;
        }

        Set<String> monitored = loadMonitoredPackages();

        Set<String> disabled = loadDisabledPackages();

        if (disabled.contains(pkg)) {
            return;
        }

        SharedPreferences prefs = getSharedPreferences(
                PREFS_NAME,
                Context.MODE_PRIVATE
        );

        String readMode = prefs.getString(
                KEY_READ_MODE,
                "selected"
        );

        String appName = pkg;

        try {

            PackageManager pm = getPackageManager();

            appName = pm.getApplicationLabel(
                    pm.getApplicationInfo(pkg, 0)
            ).toString();

        } catch (Exception ignored) {
        }

        boolean matchesMode;

        if ("all".equals(readMode)) {

            matchesMode = true;

        } else if ("important".equals(readMode)) {

            matchesMode = isImportantPackageOrMessage(
                    pkg,
                    appName,
                    sender,
                    message
            );

        } else if ("off".equals(readMode)) {

            matchesMode =
                    isPackageMonitored(
                            pkg,
                            monitored,
                            disabled
                    )
                            || isImportantPackageOrMessage(
                                    pkg,
                                    appName,
                                    sender,
                                    message
                            );

        } else {

            matchesMode = isPackageMonitored(
                    pkg,
                    monitored,
                    disabled
            );
        }

        boolean proactiveOnly =
                !matchesMode
                        && isWorkOrCustomerNotification(
                                appName,
                                sender,
                                message
                        );

        if (!matchesMode && !proactiveOnly) {
            return;
        }

        long now = System.currentTimeMillis();

        int notifId = sbn.getId();

        long postTime = sbn.getPostTime() > 0
                ? sbn.getPostTime()
                : now;

        // Remove expired dedupe entries.
        purgeExpiredDedupeEntries(now);

        // Deduplicate only the same package + notification ID + text.
        String dedupeKey =
                pkg + "|" + notifId + "|" + message;

        Long prevTs = recentMessageCache.get(dedupeKey);

        if (prevTs != null
                && (now - prevTs) < DEDUPE_WINDOW_MS) {

            return;
        }

        recentMessageCache.put(
                dedupeKey,
                now
        );

        if (mainHandler != null) {

            mainHandler.postDelayed(
                    () -> recentMessageCache.remove(
                            dedupeKey,
                            now
                    ),
                    DEDUPE_WINDOW_MS
            );
        }

        // Proactive work/customer alerts are independent from
        // the normal notification-reader Tile.
        long proactivePostTime = sbn.getPostTime() > 0
                ? sbn.getPostTime()
                : now;

        postProactiveWorkHeadsUp(
                appName,
                sender,
                message,
                pkg,
                sbn.getId(),
                proactivePostTime
        );

        // Keep foreground service alive.
        ensureForegroundServiceAlive(this);

        // Each notification has its own unique key.
        String uniqueKey =
                pkg + "|" + notifId + "|" + postTime + "|" + message;

        String displayContent = (
                !sender.isEmpty()
                        && !"Thông báo".equals(sender)
                        && !sender.equals(appName)
        )
                ? sender + ": " + message
                : message;

        String timeStr = new SimpleDateFormat(
                "HH:mm:ss",
                Locale.getDefault()
        ).format(new Date(postTime));

        String logLine =
                "Đã nhận thông báo: "
                        + appName
                        + " - "
                        + displayContent
                        + " - "
                        + timeStr;

        Log.i(TAG, logLine);

        String cleanApp = appName != null
                ? appName.trim()
                : "Thông báo";

        String cleanSender = sender != null
                ? sender.trim()
                : "";

        String cleanMsg = message
                .replaceAll("\\s+", " ")
                .trim();

        String spoken = (
                !cleanSender.isEmpty()
                        && !"Thông báo".equals(cleanSender)
                        && !cleanSender.equalsIgnoreCase(cleanApp)
        )
                ? (
                        "Thông báo từ "
                                + cleanApp
                                + ". "
                                + cleanSender
                                + ": "
                                + cleanMsg
                )
                : (
                        "Thông báo từ "
                                + cleanApp
                                + ". "
                                + cleanMsg
                );

        recordRecentNotification(
                uniqueKey,
                notifId,
                postTime,
                pkg,
                cleanApp,
                sender,
                cleanMsg,
                logLine,
                spoken
        );

        // Global notification TTS preference.
        boolean globalTtsEnabled = prefs.getBoolean(
                KEY_TTS_ENABLED,
                true
        ) && !"off".equals(readMode);

        // Independent Quick Settings notification-reader switch.
        boolean readerTileEnabled = isReaderEnabled(this);

        boolean proactiveWork = isWorkOrCustomerNotification(
                cleanApp,
                cleanSender,
                cleanMsg
        );

        boolean proactiveAssistantEnabled = prefs.getBoolean(
                KEY_PROACTIVE_ASSISTANT_ENABLED,
                true
        );

        boolean proactiveVoiceEnabled = prefs.getBoolean(
                KEY_PROACTIVE_VOICE_ENABLED,
                true
        );

        boolean nativeProactivePrompt =
                proactiveWork
                        && proactiveAssistantEnabled
                        && proactiveVoiceEnabled
                        && !isInProactiveQuietHours(prefs)
                        && !shouldSuppressSpeechForDnd(this);

        String nativeSpeechText = nativeProactivePrompt
                ? (
                        "Anh Lương, có thông báo công việc mới từ "
                                + cleanApp
                                + ". "
                                + spoken
                                + ". Anh có muốn tạo đơn không ạ?"
                )
                : spoken;

        boolean suppressRegularReadForProactive =
                proactiveWork && proactiveAssistantEnabled;

        // The reader Tile controls normal notification reading.
        // Proactive assistant voice remains an independent feature.
        boolean willSpeakNative =
                nativeProactivePrompt
                        || (
                                !proactiveOnly
                                        && !suppressRegularReadForProactive
                                        && globalTtsEnabled
                                        && readerTileEnabled
                                        && !shouldSuppressSpeechForDnd(this)
                        );

        Log.i(
                TAG,
                "Notification TTS route:"
                        + " proactive=" + proactiveWork
                        + ", nativePrompt=" + nativeProactivePrompt
                        + ", globalTtsEnabled=" + globalTtsEnabled
                        + ", readerTileEnabled=" + readerTileEnabled
                        + ", willSpeakNative=" + willSpeakNative
        );

        // Emit to WebView/JS regardless of foreground, background or lock state.
        ViLuongBridgePlugin.emitNotificationEvent(
                uniqueKey,
                notifId,
                postTime,
                pkg,
                appName,
                sender,
                message,
                logLine,
                willSpeakNative
        );

        // Route speech through AudioCoordinator FIFO queue.
        if (willSpeakNative) {

            AudioCoordinator coordinator =
                    AudioCoordinator.getInstance(this);

            if (nativeProactivePrompt) {

                coordinator.enqueueNotificationSpeech(
                        nativeSpeechText,
                        coordinator.isReplayBatchActive(),
                        () -> {

                            Runnable openReplyMic = () -> {

                                if (ViLuongBridgePlugin.isAppInForeground()) {
                                    return;
                                }

                                KeyguardManager keyguard =
                                        (KeyguardManager) getSystemService(
                                                Context.KEYGUARD_SERVICE
                                        );

                                boolean locked =
                                        keyguard != null
                                                && keyguard.isKeyguardLocked();

                                FloatingBubbleService.startWakeSession(
                                        this,
                                        "",
                                        locked,
                                        "proactive_notification"
                                );
                            };

                            if (mainHandler != null) {

                                mainHandler.postDelayed(
                                        openReplyMic,
                                        350L
                                );

                            } else {

                                openReplyMic.run();
                            }
                        }
                );

            } else {

                coordinator.enqueueNotificationSpeech(
                        nativeSpeechText,
                        coordinator.isReplayBatchActive()
                );
            }

        } else if (globalTtsEnabled
                && readerTileEnabled
                && shouldSuppressSpeechForDnd(this)) {

            Log.i(
                    TAG,
                    "Skipped notification TTS because Android Do Not Disturb is active and override toggle is OFF."
            );

        } else if (!readerTileEnabled) {

            Log.i(
                    TAG,
                    "Skipped normal notification TTS because Quick Settings reader Tile is OFF."
            );
        }
    }

    // ---------------------------------------------------------------------
    // DESTROY
    // ---------------------------------------------------------------------

    @Override
    public void onDestroy() {

        listenerConnected = false;

        activeInstance = null;

        if (mainHandler != null) {

            mainHandler.removeCallbacksAndMessages(null);
        }

        recentMessageCache.clear();

        Log.i(TAG, "NotificationReaderService destroyed");

        super.onDestroy();
    }
}
