package com.viluong.ai.business;

import android.Manifest;
import android.app.role.RoleManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

/**
 * Runtime diagnostic probe for the Adaptive Hybrid Voice Engine.
 *
 * Strictly separates:
 *  1. Android SDK API presence (compile/runtime class existence)
 *  2. Hardware SoundTrigger / DSP module availability
 *  3. Privileged hotword permissions & Default Assistant Role status
 *  4. Real Software KWS (AudioRecord + Offline KWS) vs Fallback state
 *
 * Never claims DSP hardware hotword works on HONOR WIN or any device
 * without passing genuine SoundTrigger module & permission checks.
 */
public final class AdaptiveVoiceDiagnosticProbe {

    public static final String MODE_DSP_HARDWARE = "DSP_HARDWARE";
    public static final String MODE_SOFTWARE_KWS = "SOFTWARE_KWS";
    public static final String MODE_NOISE_GATE_FALLBACK = "NOISE_GATE_FALLBACK";
    public static final String MODE_PAUSED = "PAUSED";
    public static final String MODE_PERMISSION_MISSING = "PERMISSION_MISSING";
    public static final String MODE_ERROR = "ERROR";

    private static final int MAX_TRANSITION_LOGS = 25;

    public static final class TransitionEntry {
        public final long timestamp;
        public final String fromMode;
        public final String toMode;
        public final String reason;

        TransitionEntry(long timestamp, String fromMode, String toMode, String reason) {
            this.timestamp = timestamp;
            this.fromMode = fromMode;
            this.toMode = toMode;
            this.reason = reason;
        }
    }

    public static final class DspProbeResult {
        public boolean sdkHasSoundTriggerApi;
        public boolean hardwareMicrophoneFeature;
        public boolean dspHardwareModuleFound;
        public int dspModuleCount;
        public boolean captureAudioHotwordGranted;
        public boolean manageSoundTriggerGranted;
        public boolean bindHotwordDetectionGranted;
        public boolean dspHotwordUsableByThisApp;
        public String detailReason;
        public List<String> moduleSummaries = new ArrayList<>();
    }

    private static final Deque<TransitionEntry> TRANSITION_LOG = new ArrayDeque<>();
    private static volatile String currentMode = MODE_PAUSED;
    private static volatile String currentModeReason = "Chưa khởi động chế độ chờ câu gọi nền.";
    private static volatile DspProbeResult lastDspProbe;

    private AdaptiveVoiceDiagnosticProbe() {}

    public static synchronized void recordTransition(String nextMode, String reason) {
        String safeNext = nextMode != null && !nextMode.isEmpty() ? nextMode : MODE_PAUSED;
        String safeReason = reason != null ? reason : "";
        String prev = currentMode;
        if (safeNext.equals(prev) && safeReason.equals(currentModeReason)) {
            return;
        }
        currentMode = safeNext;
        currentModeReason = safeReason;
        TRANSITION_LOG.addFirst(new TransitionEntry(System.currentTimeMillis(), prev, safeNext, safeReason));
        while (TRANSITION_LOG.size() > MAX_TRANSITION_LOGS) {
            TRANSITION_LOG.removeLast();
        }
    }

    public static String getCurrentMode() {
        return currentMode;
    }

    public static String getCurrentModeReason() {
        return currentModeReason;
    }

    public static DspProbeResult probeDspCapability(Context context) {
        DspProbeResult res = new DspProbeResult();
        if (context == null) {
            res.detailReason = "Context null.";
            return res;
        }
        Context appCtx = context.getApplicationContext();

        try {
            PackageManager pm = appCtx.getPackageManager();
            res.hardwareMicrophoneFeature = pm != null && pm.hasSystemFeature(PackageManager.FEATURE_MICROPHONE);
        } catch (Exception ignored) {
        }

        res.captureAudioHotwordGranted = appCtx.checkSelfPermission("android.permission.CAPTURE_AUDIO_HOTWORD")
            == PackageManager.PERMISSION_GRANTED;
        res.manageSoundTriggerGranted = appCtx.checkSelfPermission("android.permission.MANAGE_SOUND_TRIGGER")
            == PackageManager.PERMISSION_GRANTED;
        res.bindHotwordDetectionGranted = appCtx.checkSelfPermission("android.permission.BIND_HOTWORD_DETECTION_SERVICE")
            == PackageManager.PERMISSION_GRANTED;

        // 1. Check whether Android SDK exposes SoundTrigger classes at runtime
        Class<?> stmClass = null;
        try {
            stmClass = Class.forName("android.media.soundtrigger.SoundTriggerManager");
            res.sdkHasSoundTriggerApi = true;
        } catch (Throwable ignored) {
            try {
                Class.forName("android.hardware.soundtrigger.SoundTrigger");
                res.sdkHasSoundTriggerApi = true;
            } catch (Throwable ignored2) {
                res.sdkHasSoundTriggerApi = false;
            }
        }

        if (!res.sdkHasSoundTriggerApi) {
            res.dspHotwordUsableByThisApp = false;
            res.detailReason = "Android SDK/ROM trên thiết bị không công khai SoundTrigger API.";
            lastDspProbe = res;
            return res;
        }

        // 2. Safely inspect SoundTriggerManager without crashing on hidden/privileged APIs
        try {
            Object stm = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                stm = appCtx.getSystemService("soundtrigger");
                if (stm == null && stmClass != null) {
                    stm = appCtx.getSystemService(stmClass);
                }
            }
            if (stm == null) {
                res.detailReason = "SoundTrigger API có trong Android SDK nhưng hệ thống không cấp dịch vụ SoundTriggerManager cho app thường.";
            } else {
                boolean invokedList = false;
                String[] candidateMethods = new String[]{"listModuleProperties", "getModuleProperties"};
                for (String mName : candidateMethods) {
                    try {
                        Method m = stm.getClass().getMethod(mName);
                        Object out = m.invoke(stm);
                        invokedList = true;
                        if (out instanceof List<?>) {
                            List<?> mods = (List<?>) out;
                            res.dspModuleCount = mods.size();
                            res.dspHardwareModuleFound = !mods.isEmpty();
                            for (Object mod : mods) {
                                if (mod != null) {
                                    res.moduleSummaries.add(mod.toString());
                                }
                            }
                        } else if (out != null) {
                            res.dspModuleCount = 1;
                            res.dspHardwareModuleFound = true;
                            res.moduleSummaries.add(out.toString());
                        }
                        break;
                    } catch (NoSuchMethodException ignored) {
                    } catch (Exception invokeEx) {
                        Throwable cause = invokeEx.getCause() != null ? invokeEx.getCause() : invokeEx;
                        if (cause instanceof SecurityException) {
                            res.detailReason = "Bị chặn SecurityException khi truy vấn SoundTrigger DSP ("
                                + (cause.getMessage() != null ? cause.getMessage() : "cần quyền hệ thống CAPTURE_AUDIO_HOTWORD / MANAGE_SOUND_TRIGGER")
                                + ").";
                            invokedList = true;
                            break;
                        }
                    }
                }
                if (!invokedList && (res.detailReason == null || res.detailReason.isEmpty())) {
                    res.detailReason = "ROM ẩn phương thức liệt kê SoundTrigger Module cho ứng dụng cài ngoài (third-party APK).";
                }
            }
        } catch (SecurityException se) {
            res.detailReason = "Không có quyền phần cứng SoundTrigger/DSP (SecurityException: " + se.getMessage() + ").";
        } catch (Throwable t) {
            res.detailReason = "Không thể thăm dò SoundTrigger DSP: " + t.getClass().getSimpleName();
        }

        boolean hasPrivilegedHotwordPerms = res.captureAudioHotwordGranted || res.manageSoundTriggerGranted;
        res.dspHotwordUsableByThisApp = res.dspHardwareModuleFound && hasPrivilegedHotwordPerms;

        if (res.detailReason == null || res.detailReason.isEmpty()) {
            if (res.dspHotwordUsableByThisApp) {
                res.detailReason = "Phát hiện module SoundTrigger DSP và đủ quyền truy cập.";
            } else if (!hasPrivilegedHotwordPerms) {
                res.detailReason = "APK bên thứ ba không được Android cấp quyền hệ thống CAPTURE_AUDIO_HOTWORD / MANAGE_SOUND_TRIGGER → tự động dùng Software KWS.";
            } else {
                res.detailReason = "Không tìm thấy SoundTrigger DSP khả dụng → dùng Software KWS.";
            }
        }

        lastDspProbe = res;
        return res;
    }

    public static boolean checkAudioRecordCapable() {
        try {
            int minBuf = AudioRecord.getMinBufferSize(
                16000,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            );
            return minBuf > 0;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static boolean isRoleAssistantHeld(Context appCtx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = appCtx.getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        try {
            String pkg = appCtx.getPackageName();
            String assistant = Settings.Secure.getString(appCtx.getContentResolver(), "assistant");
            String vis = Settings.Secure.getString(appCtx.getContentResolver(), "voice_interaction_service");
            return (assistant != null && assistant.contains(pkg))
                || (vis != null && vis.contains(pkg));
        } catch (Exception ignored) {
            return false;
        }
    }

    public static JSONObject collectSnapshotJson(Context context) {
        JSONObject root = new JSONObject();
        if (context == null) return root;
        Context appCtx = context.getApplicationContext();

        DspProbeResult dsp = probeDspCapability(appCtx);
        boolean micGranted = appCtx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        boolean roleAssistant = isRoleAssistantHeld(appCtx);
        boolean voiceInteractionBound = ViLuongVoiceInteractionService.isServiceConnected();
        boolean audioRecordMinBufOk = checkAudioRecordCapable();

        boolean supportsUnprocessed = false;
        try {
            AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                supportsUnprocessed = "true".equalsIgnoreCase(
                    am.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED)
                );
            }
        } catch (Exception ignored) {
        }

        OfflineKwsEngine kws = OfflineKwsEngine.getInstance();
        AudioCoordinator coord = AudioCoordinator.getInstance(appCtx);

        try {
            root.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
            root.put("brand", Build.BRAND != null ? Build.BRAND : "");
            root.put("model", Build.MODEL != null ? Build.MODEL : "");
            root.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
            root.put("sdkInt", Build.VERSION.SDK_INT);

            root.put("activeEngineMode", currentMode);
            root.put("activeEngineReason", currentModeReason);

            root.put("sdkHasSoundTriggerApi", dsp.sdkHasSoundTriggerApi);
            root.put("dspHardwareModuleFound", dsp.dspHardwareModuleFound);
            root.put("dspModuleCount", dsp.dspModuleCount);
            root.put("dspHotwordUsableByThisApp", dsp.dspHotwordUsableByThisApp);
            root.put("dspProbeDetail", dsp.detailReason != null ? dsp.detailReason : "");
            JSONArray modsArr = new JSONArray();
            for (String m : dsp.moduleSummaries) {
                modsArr.put(m);
            }
            root.put("dspModules", modsArr);

            root.put("recordAudioGranted", micGranted);
            root.put("roleAssistantHeld", roleAssistant);
            root.put("voiceInteractionServiceActive", voiceInteractionBound);
            root.put("captureAudioHotwordGranted", dsp.captureAudioHotwordGranted);
            root.put("manageSoundTriggerGranted", dsp.manageSoundTriggerGranted);
            root.put("bindHotwordDetectionGranted", dsp.bindHotwordDetectionGranted);
            root.put("hardwareMicrophoneFeature", dsp.hardwareMicrophoneFeature);
            root.put("supportsUnprocessedAudioSource", supportsUnprocessed);
            root.put("audioRecordMinBufferOk", audioRecordMinBufOk);

            root.put("audioRecordHealthy", AiForegroundService.isAudioRecordHealthy());
            root.put("audioRecordError", AiForegroundService.getLastAudioRecordError());
            root.put("audioRecordReadSuccessCount", AiForegroundService.getAudioRecordReadSuccessCount());
            root.put("audioRecordZeroReadCount", AiForegroundService.getAudioRecordZeroReadCount());
            root.put("audioRecordReadErrorCount", AiForegroundService.getAudioRecordReadErrorCount());
            root.put("audioRecordOpenCount", AiForegroundService.getAudioRecordOpenCount());
            root.put("audioRecordActiveSource", AiForegroundService.getAudioRecordActiveSource());
            root.put("offlineKwsDiagnostics", kws.getDiagnosticsJson());
            root.put("wakeAudioRecordActive", coord.isWakeAudioRecordActive());
            root.put("wakeLoopMonitoring", AiForegroundService.isMonitoringAudioActive());
            root.put("wakeListeningActuallyReady", AiForegroundService.isWaitingForWakeWordNow(appCtx));
            root.put("speechRecognizerMode", coord.getMicMode().name());
            root.put("commandMicBusy", coord.isCommandMicBusy());

            root.put("offlineKwsAvailable", kws.isAvailable());
            root.put("offlineKwsEngineDetail", kws.getEngineDetail());
            root.put("offlineKwsStatusReason", kws.getStatusReason());
            root.put("offlineKwsModelName", "vosk-model-small-vn-0.4");
            root.put("lastWakeTriggerAtMs", AiForegroundService.getLastWakeTriggerAtMs());
            root.put("lastWakeTranscript", AiForegroundService.getLastWakeTranscript());

            JSONArray logs = new JSONArray();
            synchronized (AdaptiveVoiceDiagnosticProbe.class) {
                for (TransitionEntry entry : TRANSITION_LOG) {
                    JSONObject item = new JSONObject();
                    item.put("timestamp", entry.timestamp);
                    item.put("fromMode", entry.fromMode);
                    item.put("toMode", entry.toMode);
                    item.put("reason", entry.reason);
                    logs.put(item);
                }
            }
            root.put("transitionLog", logs);
        } catch (Exception ignored) {
        }
        return root;
    }
}
