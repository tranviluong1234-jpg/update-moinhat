package com.viluong.ai.business;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.app.SearchManager;
import android.app.role.RoleManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.LauncherActivityInfo;
import android.content.pm.LauncherApps;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.SystemClock;
import android.media.AudioManager;
import android.hardware.camera2.CameraManager;
import android.media.MediaRecorder;
import android.media.AudioRecord;
import android.media.AudioFormat;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.UserHandle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.ContactsContract;
import android.provider.AlarmClock;
import android.provider.MediaStore;
import android.provider.Settings;
import android.provider.Telephony;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.speech.SpeechRecognizer;
import android.telephony.SmsManager;
import android.util.Base64;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "ViLuongBridge",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "microphone",
            strings = {
                Manifest.permission.RECORD_AUDIO
            }
        ),
        @Permission(
            alias = "camera",
            strings = {
                Manifest.permission.CAMERA
            }
        ),
        @Permission(
            alias = "postNotifications",
            strings = {
                "android.permission.POST_NOTIFICATIONS"
            }
        ),
        @Permission(
            alias = "contactsSms",
            strings = {
                Manifest.permission.READ_CONTACTS,
                Manifest.permission.CALL_PHONE,
                Manifest.permission.SEND_SMS
            }
        ),
        @Permission(
            alias = "readContacts",
            strings = { Manifest.permission.READ_CONTACTS }
        ),
        @Permission(
            alias = "writeContacts",
            strings = { Manifest.permission.READ_CONTACTS, Manifest.permission.WRITE_CONTACTS }
        )
    }
)
public class ViLuongBridgePlugin extends Plugin {
    private static final String TAG = "ViLuongBridgePlugin";
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final String PENDING_MEDIA_PREFS = "vl_pending_media_unlock";
    private static final String PENDING_MEDIA_QUERY = "query";
    private static final String PENDING_MEDIA_VIDEO_ID = "video_id";
    private static final String PENDING_MEDIA_URL = "fallback_url";
    private static final ExecutorService BT_PRINT_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean offlineKwsTestStopRequested = new AtomicBoolean(false);
    private static final ExecutorService BG_IO_EXECUTOR = Executors.newFixedThreadPool(2);
    private static volatile ViLuongBridgePlugin activeInstance;
    private static volatile boolean appInForeground = false;
    private static volatile Boolean pendingLockScreenWake = null;
    private static volatile boolean pendingLockScreenWakeDetected = false;
    private static volatile String pendingLockScreenRemainder = null;
    private static volatile String pendingLockScreenTrigger = null;
    private static volatile long pendingVoiceSessionId = 0L;
    private static volatile String pendingVoiceCommand = null;
    private static volatile boolean pendingVoiceLocked = false;
    private static volatile String pendingVoiceTrigger = null;
    private final AtomicLong speechSessionSeq = new AtomicLong(0L);
    private volatile boolean isSpeechActive = false;

    public static void setAppInForeground(boolean foreground) {
        appInForeground = foreground;
    }

    private static ViLuongBridgePlugin getLiveBridgeInstance() {
        ViLuongBridgePlugin inst = activeInstance;
        if (inst == null) return null;
        try {
            if (inst.getBridge() == null || inst.getBridge().getWebView() == null) {
                return null;
            }
            Activity act = inst.getActivity();
            if (act != null && act.isDestroyed()) {
                return null;
            }
            return inst;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static boolean isWebViewBridgeAlive() {
        return getLiveBridgeInstance() != null;
    }

    public static boolean isAppInForeground() {
        return appInForeground && getLiveBridgeInstance() != null;
    }

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        AiForegroundService.loadConfig(getContext());
        if (pendingVoiceCommand != null && !pendingVoiceCommand.trim().isEmpty()) {
            long sid = pendingVoiceSessionId;
            String cmd = pendingVoiceCommand;
            boolean locked = pendingVoiceLocked;
            String trig = pendingVoiceTrigger;
            pendingVoiceSessionId = 0L;
            pendingVoiceCommand = null;
            pendingVoiceLocked = false;
            pendingVoiceTrigger = null;
            emitNativeVoiceCommand(sid, cmd, locked, trig);
        }
        if (pendingLockScreenWake != null) {
            boolean locked = pendingLockScreenWake;
            boolean wakeDetected = pendingLockScreenWakeDetected;
            String rem = pendingLockScreenRemainder;
            String trig = pendingLockScreenTrigger;
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            pendingLockScreenTrigger = null;
            emitLockScreenWakeEvent(locked, wakeDetected, rem, trig);
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        try {
            QuickAssistantTileService.requestTileSync(getContext());
            NotificationReaderTileService.requestTileSync(getContext());
            AiForegroundService.reconcileBackgroundService(getContext(), "plugin_resume");
            emitAssistantBackgroundStateChanged(getContext(), "plugin_resume");
            emitQuickSettingsFeatureStateChanged(getContext(), "plugin_resume");
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
            appInForeground = false;
        }
        super.handleOnDestroy();
    }

    public static void emitNotificationEvent(String pkg, String appName, String sender, String message) {
        emitNotificationEvent("", 0, System.currentTimeMillis(), pkg, appName, sender, message, "", false);
    }

    public static void emitNotificationEvent(
        String uniqueKey,
        int notifId,
        long postTime,
        String pkg,
        String appName,
        String sender,
        String message,
        String logLine,
        boolean spokenByNative
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("uniqueKey", uniqueKey);
                data.put("notifId", notifId);
                data.put("postTime", postTime);
                data.put("packageName", pkg);
                data.put("appName", appName);
                data.put("sender", sender);
                data.put("message", message);
                data.put("logLine", logLine);
                data.put("spokenByNative", spokenByNative);
                inst.notifyListeners("nativeNotification", data, true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static boolean emitNativeVoiceCommand(
        long sessionId,
        String text,
        boolean isLocked,
        String triggerSource
    ) {
        if (text == null || text.trim().isEmpty()) return false;
        String clean = text.trim();
        String trig = (triggerSource != null && !triggerSource.trim().isEmpty()) ? triggerSource.trim() : "floating_bubble";
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("sessionId", sessionId);
                data.put("text", clean);
                data.put("isLocked", isLocked);
                data.put("trigger", trig);
                inst.notifyListeners("nativeVoiceCommand", data, true);
                return true;
            } catch (Throwable ignored) {
            }
        }
        pendingVoiceSessionId = sessionId;
        pendingVoiceCommand = clean;
        pendingVoiceLocked = isLocked;
        pendingVoiceTrigger = trig;
        return false;
    }

    public static void emitFloatingBubbleState(long sessionId, String state, String text) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("sessionId", sessionId);
                data.put("state", state != null ? state : "idle");
                data.put("text", text != null ? text : "");
                inst.notifyListeners("floatingBubbleState", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeTtsState(boolean speaking, String channel, String token, String text) {
        emitNativeTtsState(speaking, channel, token, text, false, "");
    }

    public static void emitNativeTtsState(
        boolean speaking,
        String channel,
        String token,
        String text,
        boolean failed,
        String error
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("speaking", speaking);
                data.put("channel", channel != null ? channel : "assistant");
                data.put("token", token != null ? token : "");
                data.put("text", text != null ? text : "");
                if (failed) {
                    data.put("failed", true);
                }
                if (error != null && !error.trim().isEmpty()) {
                    data.put("error", error.trim());
                }
                inst.notifyListeners("nativeTtsState", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitPermissionsMayHaveChanged() {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                inst.notifyListeners("permissionsMayHaveChanged", new JSObject());
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitLockScreenWakeEvent(boolean isLocked) {
        emitLockScreenWakeEvent(isLocked, false, null, null);
    }

    public static void emitLockScreenWakeEvent(boolean isLocked, boolean wakeWordDetected, String remainder) {
        emitLockScreenWakeEvent(isLocked, wakeWordDetected, remainder, null);
    }

    public static void emitLockScreenWakeEvent(
        boolean isLocked,
        boolean wakeWordDetected,
        String remainder,
        String triggerSource
    ) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            pendingLockScreenTrigger = null;
            try {
                JSObject data = new JSObject();
                data.put("isLocked", isLocked);
                data.put("locked", isLocked);
                data.put("wakeWordDetected", wakeWordDetected);
                data.put("remainder", remainder != null ? remainder : "");
                data.put("trigger", triggerSource != null ? triggerSource : "wake_word");
                inst.notifyListeners("lockScreenWake", data, isLocked || wakeWordDetected);
            } catch (Throwable ignored) {
            }
        } else {
            pendingLockScreenWake = (isLocked || wakeWordDetected) ? isLocked : null;
            pendingLockScreenWakeDetected = wakeWordDetected;
            pendingLockScreenRemainder = remainder;
            pendingLockScreenTrigger = triggerSource;
        }
    }

    public static void emitDeviceLockStateChanged(boolean isLocked) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("isLocked", isLocked);
                data.put("locked", isLocked);
                inst.notifyListeners("deviceLockState", data, isLocked);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitAmbientDbLevel(double db, boolean isLocked) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("db", db);
                data.put("isLocked", isLocked);
                inst.notifyListeners("ambientNoiseDb", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitPocketStateChanged(boolean enabled, boolean inPocket) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("enabled", enabled);
                data.put("inPocket", inPocket);
                data.put("timestamp", System.currentTimeMillis());
                inst.notifyListeners("pocketStateChanged", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitNativeMusicState(JSONObject payload) {
        if (payload == null) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                inst.notifyListeners("nativeMusicState", JSObject.fromJSONObject(payload));
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitMediaSessionAction(String action) {
        emitMediaSessionAction(action, -1L);
    }

    public static void emitMediaSessionAction(String action, long positionMs) {
        if (action == null || action.trim().isEmpty()) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSObject data = new JSObject();
                data.put("action", action.trim());
                if (positionMs >= 0L) {
                    data.put("positionMs", positionMs);
                }
                data.put("timestamp", System.currentTimeMillis());
                inst.notifyListeners("mediaSessionAction", data);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitAssistantBackgroundStateChanged(Context context, String reason) {
        if (context == null) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null) {
            try {
                JSONObject status = AiForegroundService.getBackgroundAssistantStatusJson(context);
                JSObject data = JSObject.fromJSONObject(status);
                data.put("reason", (reason != null && !reason.trim().isEmpty()) ? reason.trim() : "state_changed");
                data.put("timestamp", System.currentTimeMillis());
                inst.notifyListeners("assistantBackgroundStateChanged", data, true);
            } catch (Throwable ignored) {
            }
        }
    }

    public static void emitQuickSettingsFeatureStateChanged(Context context, String reason) {
        if (context == null) return;
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst == null) return;
        try {
            AiForegroundService.loadConfig(context);
            JSObject data = new JSObject();
            data.put("assistantEnabled", AiForegroundService.isBackgroundAssistantToggleActive());
            data.put("notificationReaderEnabled", NotificationReaderService.isReaderEnabled(context));
            data.put("notificationAccessGranted", NotificationReaderService.isNotificationAccessGranted(context));
            data.put("reason", reason != null ? reason : "state_changed");
            data.put("timestamp", System.currentTimeMillis());
            inst.notifyListeners("quickSettingsFeatureStateChanged", data, true);
        } catch (Throwable ignored) { }
    }

    @PluginMethod
    public void setMonitoredPackages(PluginCall call) {
        JSArray arr = call.getArray("packages");
        Set<String> pkgs = new HashSet<>();
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String p = arr.optString(i, "");
                if (!p.trim().isEmpty()) {
                    pkgs.add(p.trim());
                }
            }
        }
        NotificationReaderService.saveMonitoredPackages(getContext(), pkgs);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("count", pkgs.size());
        call.resolve(ret);
    }

    private boolean isNotifListenerEnabledInternal() {
        String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        ComponentName cn = new ComponentName(getContext(), NotificationReaderService.class);
        return flat != null && flat.contains(cn.flattenToString());
    }

    private boolean isBatteryIgnoredInternal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private boolean isOverlayGrantedInternal() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
    }

    private boolean isLocationGrantedInternal() {
        return getContext().checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || getContext().checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isContactsAndSmsGrantedInternal() {
        return getContext().checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
            && getContext().checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
            && getContext().checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isPostNotificationsGrantedInternal() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return getContext().checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isLocationPermanentlyDeniedInternal() {
        if (isLocationGrantedInternal()) return false;
        Activity activity = getActivity();
        if (activity == null) return false;
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean("gps_permission_requested", false);
        if (!askedBefore) return false;
        return !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_FINE_LOCATION)
            && !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    @PluginMethod
    public void getPermissionStatuses(PluginCall call) {
        boolean notifListener = false;
        boolean postNotif = true;
        boolean mic = false;
        boolean battery = false;
        boolean overlay = false;
        boolean gps = false;
        boolean gpsPermanentlyDenied = false;
        boolean contactsSms = false;
        try {
            notifListener = isNotifListenerEnabledInternal();
            postNotif = isPostNotificationsGrantedInternal();
            mic = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
            battery = isBatteryIgnoredInternal();
            overlay = isOverlayGrantedInternal();
            gps = isLocationGrantedInternal();
            gpsPermanentlyDenied = !gps && isLocationPermanentlyDeniedInternal();
            contactsSms = isContactsAndSmsGrantedInternal();
        } catch (Exception ignored) {
        }

        JSObject ret = new JSObject();
        ret.put("notifications", notifListener && postNotif);
        ret.put("notificationListener", notifListener);
        ret.put("postNotifications", postNotif);
        ret.put("microphone", mic);
        ret.put("background247", battery);
        ret.put("batteryUnrestricted", battery);
        ret.put("lockScreen", overlay);
        ret.put("overlay", overlay);
        ret.put("gps", gps);
        ret.put("gpsPermanentlyDenied", gpsPermanentlyDenied);
        ret.put("installedApps", true);
        ret.put("contactsAndSms", contactsSms);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPostNotificationsPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && !isPostNotificationsGrantedInternal()) {
            requestPermissionForAlias("postNotifications", call, "postNotificationsPermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", isPostNotificationsGrantedInternal());
        call.resolve(ret);
    }

    @PermissionCallback
    private void postNotificationsPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isPostNotificationsGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (isLocationGrantedInternal()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("permanentlyDenied", false);
            call.resolve(ret);
            return;
        }
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean("gps_permission_requested", true).apply();
        if (isLocationPermanentlyDeniedInternal()) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            ret.put("permanentlyDenied", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "onlyLocationPermissionCallback");
    }

    @PermissionCallback
    private void onlyLocationPermissionCallback(PluginCall call) {
        boolean granted = isLocationGrantedInternal();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        ret.put("permanentlyDenied", !granted && isLocationPermanentlyDeniedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestContactsAndSmsPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !isContactsAndSmsGrantedInternal()) {
            requestPermissionForAlias("contactsSms", call, "contactsSmsPermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", isContactsAndSmsGrantedInternal());
        call.resolve(ret);
    }

    @PermissionCallback
    private void contactsSmsPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isContactsAndSmsGrantedInternal());
        call.resolve(ret);
    }

    /** Opens Android's native phone-contact picker after requesting READ_CONTACTS. */

    /** Add or update a phone contact owned by VĨ LƯƠNG BUSINESS, matching by normalized phone. */
    @PluginMethod
    public void upsertBusinessContact(PluginCall call) {
        if (getPermissionState("writeContacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("writeContacts", call, "writeBusinessContactPermissionCallback");
            return;
        }
        performBusinessContactUpsert(call);
    }

    @PermissionCallback
    private void writeBusinessContactPermissionCallback(PluginCall call) {
        if (call == null) return;
        if (getPermissionState("writeContacts") != PermissionState.GRANTED) {
            JSObject ret = new JSObject(); ret.put("ok", false); ret.put("permissionDenied", true);
            ret.put("error", "Chưa cấp quyền đọc/ghi danh bạ. Khách vẫn được lưu trong ứng dụng."); call.resolve(ret); return;
        }
        performBusinessContactUpsert(call);
    }

    private void performBusinessContactUpsert(PluginCall call) {
        JSObject ret = new JSObject();
        String name = call.getString("name", "").trim();
        String phone = call.getString("phone", "").replaceAll("[^\\d+]", "");
        String address = call.getString("address", "").trim();
        if (name.isEmpty() || phone.replaceAll("[^0-9]", "").length() < 8) {
            ret.put("ok", false); ret.put("error", "Tên hoặc số điện thoại không hợp lệ."); call.resolve(ret); return;
        }
        android.content.ContentResolver resolver = getContext().getContentResolver();
        Cursor cursor = null; long rawId = -1; boolean updated = false;
        try {
            // Only update contacts previously created/tagged by this app. A phone-number
            // match alone is not ownership: overwriting a user's personal contact would
            // silently destroy unrelated name/address data.
            String suppliedId = call.getString("androidContactId", "");
            if (suppliedId != null && !suppliedId.trim().isEmpty()) {
                try {
                    long candidateId = Long.parseLong(suppliedId.trim());
                    Cursor rawCheck = resolver.query(ContactsContract.RawContacts.CONTENT_URI,
                        new String[]{ContactsContract.RawContacts._ID},
                        ContactsContract.RawContacts._ID + "=? AND " + ContactsContract.RawContacts.DELETED + "=0",
                        new String[]{String.valueOf(candidateId)}, null);
                    boolean exists = rawCheck != null && rawCheck.moveToFirst();
                    if (rawCheck != null) rawCheck.close();
                    if (exists && isViluongBusinessContact(resolver, candidateId)) { rawId = candidateId; updated = true; }
                } catch (NumberFormatException ignored) { rawId = -1; }
            }
            String digits = phone.replaceAll("[^0-9]", "");
            if (rawId < 0) {
                Set<Long> ownedRawIds = new HashSet<>();
                Cursor notes = resolver.query(ContactsContract.Data.CONTENT_URI,
                    new String[]{ContactsContract.Data.RAW_CONTACT_ID},
                    ContactsContract.Data.MIMETYPE + "=? AND " + ContactsContract.CommonDataKinds.Note.NOTE + "=?",
                    new String[]{ContactsContract.CommonDataKinds.Note.CONTENT_ITEM_TYPE, "VĨ LƯƠNG BUSINESS"}, null);
                if (notes != null) {
                    int ownedIdIndex = notes.getColumnIndex(ContactsContract.Data.RAW_CONTACT_ID);
                    while (notes.moveToNext()) if (ownedIdIndex >= 0) ownedRawIds.add(notes.getLong(ownedIdIndex));
                    notes.close();
                }
                cursor = resolver.query(ContactsContract.Data.CONTENT_URI,
                    new String[]{ContactsContract.Data.RAW_CONTACT_ID, ContactsContract.CommonDataKinds.Phone.NUMBER},
                    ContactsContract.Data.MIMETYPE + "=?", new String[]{ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE}, null);
                if (cursor != null) {
                    int rawIndex = cursor.getColumnIndex(ContactsContract.Data.RAW_CONTACT_ID);
                    int phoneIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    while (cursor.moveToNext()) {
                        long candidateRawId = rawIndex >= 0 ? cursor.getLong(rawIndex) : -1;
                        if (candidateRawId < 0 || !ownedRawIds.contains(candidateRawId)) continue;
                        String existingDigits = phoneIndex >= 0 ? cursor.getString(phoneIndex) : "";
                        existingDigits = existingDigits == null ? "" : existingDigits.replaceAll("[^0-9]", "");
                        if (digits.equals(existingDigits)) { rawId = candidateRawId; updated = true; break; }
                    }
                }
            }
            if (cursor != null) { cursor.close(); cursor = null; }
            if (rawId < 0) {
                ContentValues raw = new ContentValues(); raw.put(ContactsContract.RawContacts.ACCOUNT_TYPE, (String) null); raw.put(ContactsContract.RawContacts.ACCOUNT_NAME, (String) null);
                Uri rawUri = resolver.insert(ContactsContract.RawContacts.CONTENT_URI, raw);
                if (rawUri == null) throw new IllegalStateException("Không tạo được liên hệ mới.");
                rawId = android.content.ContentUris.parseId(rawUri);
            } else {
                resolver.delete(ContactsContract.Data.CONTENT_URI, ContactsContract.Data.RAW_CONTACT_ID + "=? AND (" + ContactsContract.Data.MIMETYPE + "=? OR " + ContactsContract.Data.MIMETYPE + "=? OR " + ContactsContract.Data.MIMETYPE + "=?)",
                    new String[]{String.valueOf(rawId), ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE, ContactsContract.CommonDataKinds.StructuredPostal.CONTENT_ITEM_TYPE});
            }
            ContentValues nameRow = new ContentValues(); nameRow.put(ContactsContract.Data.RAW_CONTACT_ID, rawId); nameRow.put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredName.CONTENT_ITEM_TYPE); nameRow.put(ContactsContract.CommonDataKinds.StructuredName.DISPLAY_NAME, name); resolver.insert(ContactsContract.Data.CONTENT_URI, nameRow);
            ContentValues phoneRow = new ContentValues(); phoneRow.put(ContactsContract.Data.RAW_CONTACT_ID, rawId); phoneRow.put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Phone.CONTENT_ITEM_TYPE); phoneRow.put(ContactsContract.CommonDataKinds.Phone.NUMBER, phone); phoneRow.put(ContactsContract.CommonDataKinds.Phone.TYPE, ContactsContract.CommonDataKinds.Phone.TYPE_MOBILE); resolver.insert(ContactsContract.Data.CONTENT_URI, phoneRow);
            if (!address.isEmpty()) { ContentValues addressRow = new ContentValues(); addressRow.put(ContactsContract.Data.RAW_CONTACT_ID, rawId); addressRow.put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.StructuredPostal.CONTENT_ITEM_TYPE); addressRow.put(ContactsContract.CommonDataKinds.StructuredPostal.FORMATTED_ADDRESS, address); addressRow.put(ContactsContract.CommonDataKinds.StructuredPostal.TYPE, ContactsContract.CommonDataKinds.StructuredPostal.TYPE_WORK); resolver.insert(ContactsContract.Data.CONTENT_URI, addressRow); }
            ContentValues noteRow = new ContentValues(); noteRow.put(ContactsContract.Data.RAW_CONTACT_ID, rawId); noteRow.put(ContactsContract.Data.MIMETYPE, ContactsContract.CommonDataKinds.Note.CONTENT_ITEM_TYPE); noteRow.put(ContactsContract.CommonDataKinds.Note.NOTE, "VĨ LƯƠNG BUSINESS"); resolver.insert(ContactsContract.Data.CONTENT_URI, noteRow);
            ret.put("ok", true); ret.put("action", updated ? "updated" : "created"); ret.put("rawContactId", rawId);
        } catch (Exception e) { ret.put("ok", false); ret.put("error", "Không đồng bộ được danh bạ: " + e.getMessage()); }
        finally { if (cursor != null) cursor.close(); }
        call.resolve(ret);
    }

    private boolean isViluongBusinessContact(android.content.ContentResolver resolver, long rawContactId) {
        Cursor noteCursor = null;
        try {
            noteCursor = resolver.query(ContactsContract.Data.CONTENT_URI,
                new String[]{ContactsContract.CommonDataKinds.Note.NOTE},
                ContactsContract.Data.RAW_CONTACT_ID + "=? AND " + ContactsContract.Data.MIMETYPE + "=?",
                new String[]{String.valueOf(rawContactId), ContactsContract.CommonDataKinds.Note.CONTENT_ITEM_TYPE}, null);
            if (noteCursor == null) return false;
            int noteIndex = noteCursor.getColumnIndex(ContactsContract.CommonDataKinds.Note.NOTE);
            while (noteCursor.moveToNext()) {
                if (noteIndex >= 0 && "VĨ LƯƠNG BUSINESS".equals(noteCursor.getString(noteIndex))) return true;
            }
        } catch (Exception ignored) {
            return false;
        } finally {
            if (noteCursor != null) noteCursor.close();
        }
        return false;
    }

    @PluginMethod
    public void pickContactPhone(PluginCall call) {
        if (getPermissionState("readContacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("readContacts", call, "contactPickerPermissionCallback");
            return;
        }
        launchContactPhonePicker(call);
    }

    @PermissionCallback
    private void contactPickerPermissionCallback(PluginCall call) {
        if (call == null) return;
        if (getPermissionState("readContacts") != PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("picked", false);
            ret.put("permissionDenied", true);
            ret.put("error", "Chưa được cấp quyền đọc danh bạ. Vui lòng cấp quyền rồi thử lại.");
            call.resolve(ret);
            return;
        }
        launchContactPhonePicker(call);
    }

    private void launchContactPhonePicker(PluginCall call) {
        if (call == null) return;
        try {
            Intent picker = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
            picker.setType(ContactsContract.CommonDataKinds.Phone.CONTENT_TYPE);
            if (picker.resolveActivity(getContext().getPackageManager()) == null) {
                JSObject ret = new JSObject();
                ret.put("picked", false);
                ret.put("error", "Thiết bị không có ứng dụng danh bạ hỗ trợ chọn số điện thoại.");
                call.resolve(ret);
                return;
            }
            startActivityForResult(call, picker, "contactPhonePickerResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("picked", false);
            ret.put("error", "Không mở được danh bạ: " + e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void contactPhonePickerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            ret.put("picked", false);
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }

        String displayName = "";
        String phoneNumber = "";
        Cursor cursor = null;
        try {
            Uri selected = result.getData().getData();
            cursor = getContext().getContentResolver().query(
                selected,
                new String[] {
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                },
                null,
                null,
                null
            );
            if (cursor != null && cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                int phoneIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                if (nameIndex >= 0) displayName = cursor.getString(nameIndex);
                if (phoneIndex >= 0) phoneNumber = cursor.getString(phoneIndex);
            }
        } catch (Exception e) {
            ret.put("picked", false);
            ret.put("error", "Không đọc được số điện thoại đã chọn: " + e.getMessage());
            call.resolve(ret);
            return;
        } finally {
            if (cursor != null) cursor.close();
        }

        String cleanPhone = phoneNumber == null ? "" : phoneNumber.replaceAll("[^\\d+]", "");
        ret.put("picked", !cleanPhone.isEmpty());
        ret.put("name", displayName == null ? "" : displayName.trim());
        ret.put("phone", cleanPhone);
        if (cleanPhone.isEmpty()) ret.put("error", "Liên hệ được chọn không có số điện thoại.");
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationAccess(PluginCall call) {
        boolean opened = false;
        Activity activity = getActivity();
        if (activity != null && Build.VERSION.SDK_INT >= 33 && !isPostNotificationsGrantedInternal()) {
            try {
                activity.requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1092);
            } catch (Exception ignored) {
            }
        }
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("granted", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isNotificationAccessEnabled(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("enabled", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        boolean usedFallback = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                try {
                    Intent fallback = new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                    opened = true;
                    usedFallback = true;
                } catch (Exception ignored2) {
                    opened = false;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("usedFallback", usedFallback);
        ret.put("granted", isOverlayGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isOverlayPermissionGranted(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isOverlayGrantedInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ignored", isBatteryIgnoredInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void isMicrophoneGranted(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestMicrophonePermission(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (!granted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PermissionCallback
    private void microphonePermissionCallback(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        if (granted) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
        }
        emitPermissionsMayHaveChanged();
        QuickAssistantTileService.requestTileSync(getContext());
        emitAssistantBackgroundStateChanged(getContext(), granted ? "mic_permission_granted" : "mic_permission_denied");
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void isDeviceLocked(PluginCall call) {
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        JSObject ret = new JSObject();
        ret.put("locked", locked);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestBiometricUnlockForOrders(PluginCall call) {
        Activity activity = getActivity();
        KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        if (activity != null && km != null && km.isKeyguardLocked() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            km.requestDismissKeyguard(activity, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", true);
                    call.resolve(ret);
                }

                @Override
                public void onDismissCancelled() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", false);
                    call.resolve(ret);
                }

                @Override
                public void onDismissError() {
                    JSObject ret = new JSObject();
                    ret.put("unlocked", false);
                    call.resolve(ret);
                }
            });
            return;
        }
        JSObject ret = new JSObject();
        ret.put("unlocked", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setLockScreenAssistantConfig(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        boolean assistantEnabled = call.getData().has("assistantEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("assistantEnabled", true))
            : AiForegroundService.assistantMasterEnabled;
        boolean lockEnabled = call.getData().has("lockScreenEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("lockScreenEnabled", true))
            : call.getBoolean("enabled", AiForegroundService.lockScreenAssistantEnabled);
        boolean wakeMicEnabled = call.getData().has("wakeMicEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("wakeMicEnabled", true))
            : AiForegroundService.wakeWordMasterEnabled;
        boolean micPaused = call.getData().has("micPaused")
            ? Boolean.TRUE.equals(call.getBoolean("micPaused", false))
            : AiForegroundService.micManuallyPaused;
        boolean tingSoundEnabled = call.getData().has("tingSoundEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("tingSoundEnabled", true))
            : AiForegroundService.tingSoundEnabled;
        boolean pocketDetectionEnabled = call.getData().has("pocketDetectionEnabled")
            ? Boolean.TRUE.equals(call.getBoolean("pocketDetectionEnabled", false))
            : AiForegroundService.pocketDetectionEnabled;

        int sensitivity = call.getInt("sensitivityBoost", AiForegroundService.sensitivityBoostPercent);
        int noiseDb = call.getInt("minNoiseDb", AiForegroundService.minNoiseDb);
        int timeoutMs = call.getInt("silenceTimeoutMs", (int) AiForegroundService.bubbleSilenceTimeoutMs);
        String customWakeWord = call.getString("customWakeWord", null);

        AiForegroundService.saveFullConfig(
            getContext(),
            assistantEnabled,
            lockEnabled,
            wakeMicEnabled,
            micPaused,
            tingSoundEnabled,
            pocketDetectionEnabled,
            sensitivity,
            noiseDb,
            timeoutMs,
            customWakeWord
        );

        if (AiForegroundService.isWakeWordListeningActive()
            && !FloatingBubbleService.isSessionActive()
            && !isSpeechActive
            && getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
        } else {
            AiForegroundService.syncWakePauseFromSavedState();
        }
        AiForegroundService.reconcileBackgroundService(getContext(), "assistant_config_updated");
        QuickAssistantTileService.requestTileSync(getContext());
        NotificationReaderTileService.requestTileSync(getContext());
        emitAssistantBackgroundStateChanged(getContext(), "config_updated");
        emitQuickSettingsFeatureStateChanged(getContext(), "config_updated");

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("assistantEnabled", AiForegroundService.assistantMasterEnabled);
        ret.put("lockScreenEnabled", AiForegroundService.lockScreenAssistantEnabled);
        ret.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
        ret.put("micPaused", AiForegroundService.micManuallyPaused);
        ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
        ret.put("pocketDetectionEnabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocketPaused", AiForegroundService.inPocketPaused);
        ret.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
        ret.put("customWakeWord", AiForegroundService.customWakeWord);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAssistantRuntimeConfig(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        JSObject ret = new JSObject();
        ret.put("assistantEnabled", AiForegroundService.assistantMasterEnabled);
        ret.put("lockScreenEnabled", AiForegroundService.lockScreenAssistantEnabled);
        ret.put("wakeMicEnabled", AiForegroundService.wakeWordMasterEnabled);
        ret.put("micPaused", AiForegroundService.micManuallyPaused);
        ret.put("tingSoundEnabled", AiForegroundService.tingSoundEnabled);
        ret.put("pocketDetectionEnabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocketPaused", AiForegroundService.inPocketPaused);
        ret.put("proximitySupported", AiForegroundService.isProximitySensorAvailable(getContext()));
        ret.put("sensitivityBoost", AiForegroundService.sensitivityBoostPercent);
        ret.put("minNoiseDb", AiForegroundService.minNoiseDb);
        ret.put("silenceTimeoutMs", AiForegroundService.bubbleSilenceTimeoutMs);
        ret.put("customWakeWord", AiForegroundService.customWakeWord);
        ret.put("serviceRunning", AiForegroundService.isServiceRunning());
        call.resolve(ret);
    }

    @PluginMethod
    public void isProximitySensorSupported(PluginCall call) {
        boolean supported = AiForegroundService.isProximitySensorAvailable(getContext());
        JSObject ret = new JSObject();
        ret.put("supported", supported);
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void setPocketDetectionConfig(PluginCall call) {
        boolean supported = AiForegroundService.isProximitySensorAvailable(getContext());
        boolean enabled = call.getBoolean("enabled", false);
        if (!supported) {
            AiForegroundService.setPocketDetectionEnabled(getContext(), false);
            JSObject ret = new JSObject();
            ret.put("supported", false);
            ret.put("enabled", false);
            ret.put("inPocket", false);
            ret.put("message", "Thiết bị không có cảm biến tiệm cận (Proximity Sensor).");
            call.resolve(ret);
            return;
        }
        AiForegroundService.setPocketDetectionEnabled(getContext(), enabled);
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void getPocketDetectionState(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        JSObject ret = new JSObject();
        ret.put("supported", AiForegroundService.isProximitySensorAvailable(getContext()));
        ret.put("enabled", AiForegroundService.pocketDetectionEnabled);
        ret.put("inPocket", AiForegroundService.inPocketPaused);
        call.resolve(ret);
    }

    @PluginMethod
    public void startNativeMusicPlayback(PluginCall call) {
        String tracksJson = call.getString("tracksJson", "[]");
        int startIndex = call.getInt("startIndex", 0);
        int volume = call.getInt("volume", 100);
        try {
            Context app = getContext().getApplicationContext();
            Intent intent = new Intent(app, NativeMusicPlaybackService.class)
                .setAction(NativeMusicPlaybackService.ACTION_START_QUEUE)
                .putExtra(NativeMusicPlaybackService.EXTRA_QUEUE_JSON, tracksJson)
                .putExtra(NativeMusicPlaybackService.EXTRA_START_INDEX, startIndex)
                .putExtra(NativeMusicPlaybackService.EXTRA_VOLUME, volume);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) app.startForegroundService(intent);
            else app.startService(intent);
            JSObject result = new JSObject();
            result.put("ok", true);
            result.put("service", "NativeMusicPlaybackService");
            call.resolve(result);
        } catch (Exception error) {
            JSObject result = new JSObject();
            result.put("ok", false);
            result.put("error", error.getMessage() == null ? "Không khởi chạy được trình phát nhạc nền." : error.getMessage());
            call.resolve(result);
        }
    }

    @PluginMethod
    public void controlNativeMusicPlayback(PluginCall call) {
        String action = call.getString("action", "pause");
        long positionMs = call.getLong("positionMs", 0L);
        int volume = call.getInt("volume", 100);
        boolean byUser = call.getBoolean("byUser", false);
        String nativeAction;
        switch (action) {
            case "play": nativeAction = NativeMusicPlaybackService.ACTION_PLAY; break;
            case "pause": nativeAction = NativeMusicPlaybackService.ACTION_PAUSE; break;
            case "next": nativeAction = NativeMusicPlaybackService.ACTION_NEXT; break;
            case "previous": nativeAction = NativeMusicPlaybackService.ACTION_PREVIOUS; break;
            case "stop": nativeAction = NativeMusicPlaybackService.ACTION_STOP; break;
            case "seek": nativeAction = NativeMusicPlaybackService.ACTION_SEEK; break;
            case "volume": nativeAction = NativeMusicPlaybackService.ACTION_VOLUME; break;
            default:
                call.reject("Lệnh điều khiển nhạc nền không hợp lệ.");
                return;
        }
        try {
            Context app = getContext().getApplicationContext();
            Intent intent = new Intent(app, NativeMusicPlaybackService.class)
                .setAction(nativeAction)
                .putExtra(NativeMusicPlaybackService.EXTRA_POSITION_MS, positionMs)
                .putExtra(NativeMusicPlaybackService.EXTRA_VOLUME, volume)
                .putExtra(NativeMusicPlaybackService.EXTRA_BY_USER, byUser);
            app.startService(intent);
            JSObject result = new JSObject();
            result.put("ok", true);
            call.resolve(result);
        } catch (Exception error) {
            JSObject result = new JSObject();
            result.put("ok", false);
            result.put("error", error.getMessage() == null ? "Không gửi được lệnh điều khiển nhạc." : error.getMessage());
            call.resolve(result);
        }
    }

    @PluginMethod
    public void getNativeMusicPlaybackState(PluginCall call) {
        try {
            JSONObject snapshot = NativeMusicPlaybackService.getSnapshot(getContext());
            JSObject result = JSObject.fromJSONObject(snapshot);
            call.resolve(result);
        } catch (JSONException error) {
            Log.e(TAG, "Không thể chuyển trạng thái trình phát nhạc nền sang JSObject.", error);
            call.reject("Không thể đọc trạng thái trình phát nhạc nền.", error);
        }
    }

    @PluginMethod
    public void updateMediaSession(PluginCall call) {
        String title = call.getString("title", "");
        String artist = call.getString("artist", "");
        boolean playing = Boolean.TRUE.equals(call.getBoolean("playing", false));
        boolean active = call.getData().has("active")
            ? Boolean.TRUE.equals(call.getBoolean("active", false))
            : (!title.trim().isEmpty() || playing);
        long positionMs = call.getLong("positionMs", 0L);
        long durationMs = call.getLong("durationMs", 0L);
        AiForegroundService.updateMediaSessionState(getContext(), active, playing, title, artist, positionMs, durationMs);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearMediaSession(PluginCall call) {
        AiForegroundService.clearMediaSessionState(getContext());
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void showLockScreenOverlay(PluginCall call) {
        boolean visible = call.getBoolean("visible", true);
        Activity activity = getActivity();

        if (!visible) {
            pendingLockScreenWake = null;
            pendingLockScreenWakeDetected = false;
            pendingLockScreenRemainder = null;
            AiForegroundService.hideOverlayBubble(getContext());
            emitLockScreenWakeEvent(false, false, null);
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setLockScreenOverlayActive(false);
            }
            if (activity != null) {
                KeyguardManager km = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null && km.isKeyguardLocked()) {
                    activity.runOnUiThread(() -> activity.moveTaskToBack(true));
                }
            }
            JSObject ret = new JSObject();
            ret.put("shown", false);
            call.resolve(ret);
            return;
        }

        if (AiForegroundService.lockScreenAssistantEnabled) {
            AiForegroundService.setWakeListenerPaused(true);
            AiForegroundService.showOverlayBubble(getContext());
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setLockScreenOverlayActive(true);
            }
            Intent wakeIntent = new Intent(getContext(), MainActivity.class);
            wakeIntent.putExtra(MainActivity.EXTRA_LOCK_SCREEN_WAKE, true);
            wakeIntent.putExtra(MainActivity.EXTRA_WAKE_WORD_DETECTED, true);
            wakeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            getContext().startActivity(wakeIntent);
        }
        JSObject ret = new JSObject();
        ret.put("shown", AiForegroundService.lockScreenAssistantEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void showFloatingBubble(PluginCall call) {
        boolean visible = call.getBoolean("visible", false);
        Context ctx = getContext();
        if (!visible) {
            FloatingBubbleService.dismissSession(ctx, 0L);
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("overlayGranted", isOverlayGrantedInternal());
            call.resolve(ret);
            return;
        }
        if (!FloatingBubbleService.canDrawOverlaySafely(ctx)) {
            JSObject ret = new JSObject();
            ret.put("shown", false);
            ret.put("overlayGranted", false);
            ret.put("permissionRequired", true);
            call.resolve(ret);
            return;
        }
        KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
        boolean locked = km != null && km.isKeyguardLocked();
        String trigger = call.getString("trigger", "manual_trigger");
        String remainder = call.getString("remainder", "");
        long sessionId = FloatingBubbleService.startWakeSession(ctx, remainder, locked, trigger);
        JSObject ret = new JSObject();
        ret.put("shown", sessionId > 0L);
        ret.put("sessionId", sessionId);
        ret.put("overlayGranted", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void acknowledgeNativeVoiceCommand(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        FloatingBubbleService.acknowledgeJsCommand(sid);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateFloatingBubbleState(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        String state = call.getString("state", "idle");
        String text = call.getString("text", "");
        FloatingBubbleService.updateStateFromJs(sid, state, text);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void dismissFloatingBubble(PluginCall call) {
        Long sidObj = call.getLong("sessionId");
        long sid = sidObj != null ? sidObj : 0L;
        FloatingBubbleService.dismissSession(getContext(), sid);
        JSObject ret = new JSObject();
        ret.put("dismissed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFloatingBubbleState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("visible", FloatingBubbleService.isOverlayVisible());
        ret.put("active", FloatingBubbleService.isSessionActive());
        ret.put("sessionId", FloatingBubbleService.getCurrentSessionId());
        ret.put("state", FloatingBubbleService.getCurrentState().name().toLowerCase(Locale.ROOT));
        ret.put("text", FloatingBubbleService.getCurrentCaption());
        ret.put("overlayGranted", isOverlayGrantedInternal());
        ret.put("serviceRunning", AiForegroundService.isServiceRunning());
        ret.put("micFgsActive", AiForegroundService.isMicForegroundTypeActive());
        call.resolve(ret);
    }

    private String extractAppIconBase64(PackageManager pm, ApplicationInfo appInfo) {
        try {
            Drawable drawable = null;
            try {
                drawable = pm.getApplicationIcon(appInfo);
            } catch (Throwable ignored) {
            }
            if (drawable == null) {
                try {
                    Intent launch = pm.getLaunchIntentForPackage(appInfo.packageName);
                    if (launch != null && launch.getComponent() != null) {
                        drawable = pm.getActivityIcon(launch.getComponent());
                    }
                } catch (Throwable ignored) {
                }
            }
            if (drawable == null) return "";
            final int size = 40;
            Bitmap bitmap;
            if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
                Bitmap src = ((BitmapDrawable) drawable).getBitmap();
                bitmap = Bitmap.createScaledBitmap(src, size, size, true);
            } else {
                bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bitmap);
                drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                drawable.draw(canvas);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.PNG, 85, baos);
            byte[] bytes = baos.toByteArray();
            if (!bitmap.isRecycled()) {
                bitmap.recycle();
            }
            return "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return "";
        }
    }

    private boolean isRelevantCommunicationOrFinancePackage(String pkgLower) {
        return pkgLower.contains("zalo")
            || pkgLower.contains("facebook.orca")
            || pkgLower.contains("facebook.mlite")
            || pkgLower.contains("messenger")
            || pkgLower.contains("telegram")
            || pkgLower.contains("viber")
            || pkgLower.contains("whatsapp")
            || pkgLower.contains("vcb")
            || pkgLower.contains("vietcombank")
            || pkgLower.contains("mbmobile")
            || pkgLower.contains("techcombank")
            || pkgLower.contains("momo")
            || pkgLower.contains("zalopay")
            || pkgLower.contains("viettelpay")
            || pkgLower.contains("vtpay")
            || pkgLower.contains("vnptpay")
            || pkgLower.contains("bidv")
            || pkgLower.contains("acb")
            || pkgLower.contains("tpb")
            || pkgLower.contains("gprsandroid")
            || pkgLower.contains("vietinbank")
            || pkgLower.contains("sacombank")
            || pkgLower.contains("agribank")
            || pkgLower.contains("myvib")
            || pkgLower.contains("vpbank")
            || pkgLower.contains("hdbank")
            || pkgLower.contains("seabank")
            || pkgLower.contains("ocb.omni")
            || pkgLower.contains("smartbank")
            || pkgLower.contains("shb.mobile")
            || pkgLower.contains("cake.app")
            || pkgLower.contains("timo")
            || pkgLower.contains("eximbank")
            || pkgLower.contains("vnpay")
            || pkgLower.contains("ewallet")
            || pkgLower.contains("mms")
            || pkgLower.contains("messaging")
            || pkgLower.contains("dialer")
            || pkgLower.contains("incallui")
            || pkgLower.contains("telecom")
            // Delivery / transport apps selected by default
            || pkgLower.contains("grab")
            || pkgLower.contains("ahamove")
            || pkgLower.contains("ghn")
            || pkgLower.contains("ghtk")
            || pkgLower.contains("viettelpost")
            || pkgLower.contains("jtexpress")
            || pkgLower.contains("ninjavan")
            || pkgLower.contains("shopeefood")
            || pkgLower.contains("grabfood")
            || pkgLower.contains("beapp")
            // Weather, calendar and alarm apps selected by default
            || pkgLower.contains("weather")
            || pkgLower.contains("accuweather")
            || pkgLower.contains("calendar")
            || pkgLower.contains("deskclock")
            || pkgLower.contains("alarmclock")
            || pkgLower.contains("clock")
            || pkgLower.contains("gojek")
            || pkgLower.contains("greensm")
            || pkgLower.contains("gsm.customer");
    }

    private String detectAppCategory(String pkgLower, boolean isSystem) {
        if (pkgLower.contains("vcb")
            || pkgLower.contains("vietcombank")
            || pkgLower.contains("mbmobile")
            || pkgLower.contains("techcombank")
            || pkgLower.contains("momo")
            || pkgLower.contains("bidv")
            || pkgLower.contains("acb")
            || pkgLower.contains("tpb")
            || pkgLower.contains("vietinbank")
            || pkgLower.contains("sacombank")
            || pkgLower.contains("agribank")
            || pkgLower.contains("vpbank")
            || pkgLower.contains("myvib")
            || pkgLower.contains("hdbank")
            || pkgLower.contains("seabank")
            || pkgLower.contains("ocb")
            || pkgLower.contains("smartbank")
            || pkgLower.contains("shb")
            || pkgLower.contains("cake")
            || pkgLower.contains("timo")
            || pkgLower.contains("eximbank")
            || pkgLower.contains("viettelpay")
            || pkgLower.contains("vtpay")
            || pkgLower.contains("vnptpay")
            || pkgLower.contains("vnpay")
            || pkgLower.contains("ewallet")
            || pkgLower.contains("bank")
            || pkgLower.contains("zalopay")) {
            return "bank";
        }
        if (pkgLower.contains("grab")
            || pkgLower.contains("ahamove")
            || pkgLower.contains("ghn")
            || pkgLower.contains("ghtk")
            || pkgLower.contains("viettelpost")
            || pkgLower.contains("jtexpress")
            || pkgLower.contains("ninjavan")
            || pkgLower.contains("shopeefood")
            || pkgLower.contains("grabfood")
            || pkgLower.contains("beapp")) {
            return "delivery";
        }
        if (pkgLower.contains("weather") || pkgLower.contains("accuweather")) {
            return "weather";
        }
        if (pkgLower.contains("calendar")) {
            return "calendar";
        }
        if (pkgLower.contains("deskclock") || pkgLower.contains("alarmclock") || pkgLower.contains("clock")) {
            return "alarm";
        }
        if (pkgLower.contains("zalo")
            || pkgLower.contains("facebook")
            || pkgLower.contains("orca")
            || pkgLower.contains("messenger")
            || pkgLower.contains("telegram")
            || pkgLower.contains("whatsapp")
            || pkgLower.contains("viber")) {
            return "social";
        }
        return isSystem ? "system" : "business";
    }

    @PluginMethod
    public void getInstalledApps(PluginCall call) {
        BG_IO_EXECUTOR.execute(() -> {
            JSArray appsArray = new JSArray();
            int accessibleProfileCount = 1;
            String profileScanNote = "";
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    JSObject emptyRet = new JSObject();
                    emptyRet.put("apps", appsArray);
                    call.resolve(emptyRet);
                    return;
                }
                PackageManager pm = ctx.getPackageManager();
                String selfPkg = ctx.getPackageName();
                // Android UIDs allocate 100,000 IDs per user/profile. Avoid hidden
                // UserHandle.getIdentifier() APIs so this compiles against public SDK stubs.
                int currentProfileId = Math.max(0, android.os.Process.myUid() / 100000);

                SharedPreferences prefs = ctx.getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
                boolean hasSavedSelection = prefs.contains(NotificationReaderService.KEY_MONITORED_PACKAGES);
                Set<String> savedMonitored = hasSavedSelection
                    ? new HashSet<>(prefs.getStringSet(NotificationReaderService.KEY_MONITORED_PACKAGES, new HashSet<>()))
                    : new HashSet<>();
                Set<String> scannedBefore = new HashSet<>(prefs.getStringSet("vl_scanned_package_names", new HashSet<>()));

                String defaultSmsPkg = "";
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                        String defSms = Telephony.Sms.getDefaultSmsPackage(ctx);
                        if (defSms != null) defaultSmsPkg = defSms;
                    }
                } catch (Exception ignored) {
                }

                Set<String> launchablePkgs = new HashSet<>();
                try {
                    Intent launcherIntent = new Intent(Intent.ACTION_MAIN);
                    launcherIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                    List<ResolveInfo> resolvedLaunchers = pm.queryIntentActivities(launcherIntent, 0);
                    if (resolvedLaunchers != null) {
                        for (ResolveInfo ri : resolvedLaunchers) {
                            if (ri != null && ri.activityInfo != null && ri.activityInfo.packageName != null) {
                                launchablePkgs.add(ri.activityInfo.packageName);
                            }
                        }
                    }
                } catch (Exception ignored) {
                }

                List<ApplicationInfo> allPackages = pm.getInstalledApplications(PackageManager.GET_META_DATA);
                Map<String, ApplicationInfo> uniqueMap = new HashMap<>();
                Map<String, Integer> profileIdMap = new HashMap<>();
                for (ApplicationInfo appInfo : allPackages) {
                    if (appInfo == null || appInfo.packageName == null) continue;
                    String pkg = appInfo.packageName;
                    if (pkg.equals(selfPkg)) continue;
                    boolean isSystem = (appInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                    boolean isUpdatedSystem = (appInfo.flags & ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0;
                    boolean isUserApp = !isSystem || isUpdatedSystem;
                    boolean isLaunchable = launchablePkgs.contains(pkg);
                    String lower = pkg.toLowerCase(Locale.ROOT);
                    boolean isKeySystemComm = pkg.equals(defaultSmsPkg)
                        || lower.equals("com.android.mms")
                        || lower.equals("com.google.android.apps.messaging")
                        || lower.equals("com.samsung.android.messaging")
                        || lower.equals("com.android.incallui")
                        || lower.equals("com.google.android.dialer")
                        || lower.equals("com.android.dialer");

                    if (isUserApp || isLaunchable || isKeySystemComm) {
                        uniqueMap.put(pkg, appInfo);
                        profileIdMap.put(pkg, currentProfileId);
                    }
                }

                // Include launchable apps from Android user profiles that LauncherApps explicitly exposes.
                // Some OEM Dual Apps containers are private to the launcher and cannot be enumerated here;
                // those limitations are reported instead of claiming that every clone was scanned.
                try {
                    LauncherApps launcherApps = (LauncherApps) ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE);
                    if (launcherApps != null) {
                        List<UserHandle> profiles = launcherApps.getProfiles();
                        if (profiles != null) {
                            accessibleProfileCount = profiles.size();
                            for (UserHandle profile : profiles) {
                                try {
                                    List<LauncherActivityInfo> profileActivities = launcherApps.getActivityList(null, profile);
                                    if (profileActivities == null) continue;
                                    for (LauncherActivityInfo activity : profileActivities) {
                                        ApplicationInfo profileApp = activity.getApplicationInfo();
                                        if (profileApp == null || profileApp.packageName == null || profileApp.packageName.equals(selfPkg)) continue;
                                        if (!uniqueMap.containsKey(profileApp.packageName)) {
                                            uniqueMap.put(profileApp.packageName, profileApp);
                                            int profileId = currentProfileId;
                                            try {
                                                Matcher profileMatcher = Pattern.compile("UserHandle\\{(-?\\d+)\\}").matcher(String.valueOf(profile));
                                                if (profileMatcher.find()) profileId = Integer.parseInt(profileMatcher.group(1));
                                            } catch (Throwable ignored) {
                                            }
                                            profileIdMap.put(profileApp.packageName, profileId);
                                        }
                                    }
                                } catch (SecurityException profileDenied) {
                                    profileScanNote = "Android/MagicOS đã giới hạn truy cập một hồ sơ ứng dụng; ứng dụng kép trong hồ sơ đó có thể không xuất hiện.";
                                } catch (Throwable profileError) {
                                    profileScanNote = "Không đọc được đầy đủ danh sách ứng dụng của một hồ sơ Android.";
                                }
                            }
                        }
                    } else {
                        profileScanNote = "Thiết bị không cung cấp LauncherApps; chỉ quét được hồ sơ ứng dụng hiện tại.";
                    }
                } catch (SecurityException profileDenied) {
                    profileScanNote = "Android/MagicOS không cấp quyền liệt kê hồ sơ ứng dụng khác; không thể xác nhận đã quét mọi ứng dụng kép.";
                } catch (Throwable profileError) {
                    profileScanNote = "Không thể liệt kê hồ sơ ứng dụng bổ sung; kết quả chỉ gồm ứng dụng PackageManager hiện tại.";
                }

                Set<String> scannedNow = new HashSet<>(scannedBefore);
                scannedNow.addAll(uniqueMap.keySet());
                prefs.edit().putStringSet("vl_scanned_package_names", scannedNow).apply();

                if (profileScanNote.isEmpty()) {
                    profileScanNote = "Đã kiểm tra " + accessibleProfileCount + " hồ sơ Android mà hệ thống cho phép truy cập. Ứng dụng kép dùng chung package có thể gộp thành một mục; quyền nhận thông báo phụ thuộc Android/MagicOS.";
                }

                List<ApplicationInfo> sorted = new ArrayList<>(uniqueMap.values());
                Collections.sort(sorted, (a, b) -> {
                    String la;
                    String lb;
                    try {
                        CharSequence labelA = pm.getApplicationLabel(a);
                        la = labelA != null ? labelA.toString() : a.packageName;
                    } catch (Throwable ignored) {
                        la = a.packageName != null ? a.packageName : "";
                    }
                    try {
                        CharSequence labelB = pm.getApplicationLabel(b);
                        lb = labelB != null ? labelB.toString() : b.packageName;
                    } catch (Throwable ignored) {
                        lb = b.packageName != null ? b.packageName : "";
                    }
                    return la.compareToIgnoreCase(lb);
                });

                // Keep the Capacitor bridge payload compact. Serializing hundreds of
                // PNG data-URLs at once can stall the WebView/UI even though PackageManager
                // itself runs on BG_IO_EXECUTOR. The first batch gets real icons; the UI
                // uses its category fallback for the remaining rows.
                final int iconBudget = 48;
                int iconCount = 0;
                for (ApplicationInfo appInfo : sorted) {
                    try {
                        String pkg = appInfo.packageName;
                        String lower = pkg.toLowerCase(Locale.ROOT);
                        boolean isSystem = (appInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
                        CharSequence rawLabel = pm.getApplicationLabel(appInfo);
                        String label = rawLabel != null ? rawLabel.toString().trim() : pkg;
                        if (label.isEmpty()) label = pkg;

                        boolean isPriorityComm = isRelevantCommunicationOrFinancePackage(lower);
                        boolean isNewlyDiscovered = !scannedBefore.contains(pkg);
                        boolean selected = hasSavedSelection
                            ? (savedMonitored.contains(pkg) || (isNewlyDiscovered && isPriorityComm))
                            : isPriorityComm;

                        JSObject obj = new JSObject();
                        obj.put("profileId", String.valueOf(profileIdMap.getOrDefault(pkg, currentProfileId)));
                        obj.put("packageName", pkg);
                        obj.put("name", label);
                        obj.put("isSystem", isSystem);
                        obj.put("installed", true);
                        obj.put("selected", selected);
                        obj.put("category", detectAppCategory(lower, isSystem));
                        if (iconCount < iconBudget) {
                            String iconBase64 = extractAppIconBase64(pm, appInfo);
                            if (!iconBase64.isEmpty()) {
                                obj.put("iconBase64", iconBase64);
                                iconCount++;
                            }
                        }
                        appsArray.put(obj);
                    } catch (Throwable ignored) {
                    }
                }
            } catch (Throwable scanError) {
                profileScanNote = "Quét ứng dụng Android thất bại: " + (scanError.getMessage() == null ? scanError.getClass().getSimpleName() : scanError.getMessage());
            }

            JSObject ret = new JSObject();
            ret.put("apps", appsArray);
            ret.put("profileCount", accessibleProfileCount);
            ret.put("profileScanNote", profileScanNote);
            call.resolve(ret);
        });
    }

    @PluginMethod
    @SuppressLint("BatteryLife")
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        Context ctx = getContext();
        boolean alreadyIgnored = isBatteryIgnoredInternal();
        boolean opened = false;
        boolean usedFallback = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !alreadyIgnored) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                try {
                    Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(listIntent);
                    opened = true;
                    usedFallback = true;
                } catch (Exception ignored2) {
                    try {
                        Intent details = new Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + ctx.getPackageName())
                        );
                        details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        ctx.startActivity(details);
                        opened = true;
                        usedFallback = true;
                    } catch (Exception ignored3) {
                        opened = false;
                    }
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("requested", opened || alreadyIgnored);
        ret.put("opened", opened);
        ret.put("ignored", isBatteryIgnoredInternal());
        ret.put("usedFallback", usedFallback);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        String target = "battery_optimization_settings";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                listIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(listIntent);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        if (!opened) {
            target = "app_details";
            try {
                Intent details = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(details);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("target", target);
        ret.put("ignored", isBatteryIgnoredInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void setFlashlight(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            && getContext().checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionCallback");
            return;
        }
        resolveFlashlightCall(call);
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            && getContext().checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            JSObject denied = new JSObject();
            denied.put("ok", false);
            denied.put("enabled", false);
            denied.put("permissionRequired", true);
            denied.put("error", "Chưa được cấp quyền Camera nên chưa thể bật đèn pin.");
            call.resolve(denied);
            return;
        }
        resolveFlashlightCall(call);
    }

    private void resolveFlashlightCall(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        String error = setFlashlightDirect(getContext(), enabled);
        JSObject ret = new JSObject();
        ret.put("ok", error == null);
        ret.put("enabled", error == null && enabled);
        if ("CAMERA_PERMISSION_REQUIRED".equals(error)) ret.put("permissionRequired", true);
        if (error != null) ret.put("error", "CAMERA_PERMISSION_REQUIRED".equals(error)
            ? "Cần cấp quyền Camera để điều khiển đèn pin, sau đó ra lệnh lại." : error);
        call.resolve(ret);
    }

    private static String setFlashlightDirect(Context context, boolean enabled) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                return "CAMERA_PERMISSION_REQUIRED";
            }
            CameraManager manager = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            String[] ids = manager != null ? manager.getCameraIdList() : new String[0];
            String torchCameraId = null;
            if (manager != null) {
                for (String id : ids) {
                    android.hardware.camera2.CameraCharacteristics c = manager.getCameraCharacteristics(id);
                    Boolean hasFlash = c.get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    Integer facing = c.get(android.hardware.camera2.CameraCharacteristics.LENS_FACING);
                    if (Boolean.TRUE.equals(hasFlash) && (facing == null || facing == android.hardware.camera2.CameraCharacteristics.LENS_FACING_BACK)) {
                        torchCameraId = id;
                        break;
                    }
                }
            }
            if (manager == null || torchCameraId == null) return "Thiết bị không có đèn flash điều khiển được.";
            manager.setTorchMode(torchCameraId, enabled);
            return null;
        } catch (Exception e) {
            return e.getMessage() != null ? e.getMessage() : "Không điều khiển được đèn pin.";
        }
    }

    @PluginMethod
    public void setRingerMode(PluginCall call) {
        String mode = call.getString("mode", "normal");
        String error = setRingerModeDirect(getContext(), mode);
        boolean permissionRequired = "RINGER_POLICY_PERMISSION_REQUIRED".equals(error);
        JSObject ret = new JSObject();
        ret.put("ok", error == null);
        if (error == null) ret.put("mode", mode);
        if (permissionRequired) ret.put("permissionRequired", true);
        if (error != null) ret.put("error", permissionRequired
            ? "Cần cấp quyền Không làm phiền cho Vĩ Lương Business." : error);
        call.resolve(ret);
    }

    private static String setRingerModeDirect(Context context, String mode) {
        try {
            AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            NotificationManager notifications = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (audio == null) return "Không truy cập được bộ điều khiển âm thanh.";
            int target = "silent".equals(mode) ? AudioManager.RINGER_MODE_SILENT
                : "vibrate".equals(mode) ? AudioManager.RINGER_MODE_VIBRATE : AudioManager.RINGER_MODE_NORMAL;
            if (target != AudioManager.RINGER_MODE_NORMAL && Build.VERSION.SDK_INT >= 23
                && notifications != null && !notifications.isNotificationPolicyAccessGranted()) {
                return "RINGER_POLICY_PERMISSION_REQUIRED";
            }
            audio.setRingerMode(target);
            return null;
        } catch (Exception e) {
            return e.getMessage() != null ? e.getMessage() : "Không đổi được chế độ chuông.";
        }
    }

    /**
     * Last-resort native route for basic torch/ringer commands when the WebView
     * is not available to receive a voice transcript. Returns null when the
     * command is not one of these exact, unambiguous controls.
     */
    public static String tryExecuteNativeLockSafeDeviceCommand(Context context, String rawCommand) {
        if (context == null || rawCommand == null) return null;
        String norm = Normalizer.normalize(rawCommand, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd').replace('Đ', 'D')
            .toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
        norm = norm.replaceFirst("^(?:ok tro ly|hey vi luong|vi luong)\\s+", "");

        boolean flashlightOn = norm.matches("^(?:hay\\s+)?(?:bat|mo) den pin(?: len)?$") || norm.equals("bat den flash");
        boolean flashlightOff = norm.matches("^(?:hay\\s+)?(?:tat|ngung) den pin$") || norm.equals("tat den flash");
        if (flashlightOn || flashlightOff) {
            String error = setFlashlightDirect(context, flashlightOn);
            if (error == null) return flashlightOn ? "Đã bật đèn pin." : "Đã tắt đèn pin.";
            if ("CAMERA_PERMISSION_REQUIRED".equals(error)) return "Cần mở khóa điện thoại và cấp quyền Camera cho Vĩ Lương Business một lần để điều khiển đèn pin.";
            return "Không điều khiển được đèn pin: " + error;
        }

        String ringerMode = null;
        if (norm.matches("^(?:hay\\s+)?(?:tat chuong|im lang|che do im lang|khong lam phien)$")) ringerMode = "silent";
        else if (norm.matches("^(?:hay\\s+)?(?:bat rung|che do rung|chuyen sang rung)$")) ringerMode = "vibrate";
        else if (norm.matches("^(?:hay\\s+)?(?:bat chuong|mo chuong|che do binh thuong)$")) ringerMode = "normal";
        if (ringerMode != null) {
            String error = setRingerModeDirect(context, ringerMode);
            if (error == null) return "silent".equals(ringerMode) ? "Đã chuyển sang im lặng."
                : "vibrate".equals(ringerMode) ? "Đã chuyển sang chế độ rung." : "Đã bật chuông bình thường.";
            if ("RINGER_POLICY_PERMISSION_REQUIRED".equals(error)) return "Cần mở khóa điện thoại và cấp quyền Không làm phiền cho Vĩ Lương Business trước khi đổi sang im lặng hoặc rung.";
            return "Không đổi được chế độ chuông: " + error;
        }
        return null;
    }

    @PluginMethod
    public void requestRingerPolicyAccess(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) { }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    /** Opens a focused Android settings screen. OEMs may hide individual panels,
     * so every action falls back to the general Settings screen. */
    @PluginMethod
    public void openSystemSettings(PluginCall call) {
        String screen = call.getString("screen", "general");
        Intent intent;
        switch (screen) {
            case "wifi":
                intent = Build.VERSION.SDK_INT >= 29
                    ? new Intent(Settings.Panel.ACTION_WIFI)
                    : new Intent(Settings.ACTION_WIFI_SETTINGS);
                break;
            case "bluetooth": intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS); break;
            case "mobile_data": intent = new Intent(Settings.ACTION_DATA_ROAMING_SETTINGS); break;
            case "hotspot": intent = new Intent("android.settings.TETHER_SETTINGS"); break;
            case "airplane": intent = new Intent(Settings.ACTION_AIRPLANE_MODE_SETTINGS); break;
            case "nfc": intent = new Intent(Settings.ACTION_NFC_SETTINGS); break;
            case "location": intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS); break;
            case "battery_saver": intent = new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS); break;
            case "dnd": intent = new Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS); break;
            case "display":
            case "auto_rotate":
            case "always_on_display":
            case "night_mode":
            case "auto_brightness": intent = new Intent(Settings.ACTION_DISPLAY_SETTINGS); break;
            case "sound": intent = new Intent(Settings.ACTION_SOUND_SETTINGS); break;
            case "battery": intent = new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS); break;
            case "apps": intent = new Intent(Settings.ACTION_APPLICATION_SETTINGS); break;
            case "google_accounts": intent = new Intent(Settings.ACTION_SYNC_SETTINGS); break;
            case "system_update": intent = new Intent("android.settings.SYSTEM_UPDATE_SETTINGS"); break;
            case "general":
            default: intent = new Intent(Settings.ACTION_SETTINGS); break;
        }

        boolean opened = false;
        String error = null;
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception firstError) {
            error = firstError.getMessage();
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                opened = true;
            } catch (Exception fallbackError) {
                error = fallbackError.getMessage() != null ? fallbackError.getMessage() : error;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    @PluginMethod
    public void getSystemVolume(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (audio == null) throw new IllegalStateException("AudioManager không khả dụng.");
            String streamName = call.getString("stream", "media");
            int stream;
            switch (streamName) {
                case "ring": stream = AudioManager.STREAM_RING; break;
                case "notification": stream = AudioManager.STREAM_NOTIFICATION; break;
                case "alarm": stream = AudioManager.STREAM_ALARM; break;
                case "call": stream = AudioManager.STREAM_VOICE_CALL; break;
                case "media":
                default: stream = AudioManager.STREAM_MUSIC; break;
            }
            int max = Math.max(1, audio.getStreamMaxVolume(stream));
            int current = audio.getStreamVolume(stream);
            ret.put("ok", true);
            ret.put("value", Math.round(current * 100f / max));
            ret.put("index", current);
            ret.put("max", max);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không đọc được âm lượng hệ thống.");
        }
        call.resolve(ret);
    }

    /** Set a hardware stream volume in percent without changing app TTS/media state. */
    @PluginMethod
    public void setSystemVolume(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (audio == null) throw new IllegalStateException("AudioManager không khả dụng.");
            String streamName = call.getString("stream", "media");
            int stream;
            switch (streamName) {
                case "ring": stream = AudioManager.STREAM_RING; break;
                case "notification": stream = AudioManager.STREAM_NOTIFICATION; break;
                case "alarm": stream = AudioManager.STREAM_ALARM; break;
                case "call": stream = AudioManager.STREAM_VOICE_CALL; break;
                case "media":
                default: stream = AudioManager.STREAM_MUSIC; break;
            }
            int max = Math.max(1, audio.getStreamMaxVolume(stream));
            int requested = call.getInt("value", 50);
            int target = Math.max(0, Math.min(max, Math.round(max * Math.max(0, Math.min(100, requested)) / 100f)));
            audio.setStreamVolume(stream, target, 0);
            int actual = audio.getStreamVolume(stream);
            ret.put("ok", true);
            ret.put("value", Math.round(actual * 100f / max));
            ret.put("index", actual);
            ret.put("max", max);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không đổi được âm lượng hệ thống.");
        }
        call.resolve(ret);
    }

    /** Delegates alarms/timers to the user's configured Clock app. */
    @PluginMethod
    public void setDeviceAlarm(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            int hour = call.getInt("hour", -1);
            int minute = call.getInt("minute", 0);
            if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
                throw new IllegalArgumentException("Giờ hoặc phút báo thức không hợp lệ.");
            }
            String message = call.getString("message", "Vĩ Lương Business");
            int dayOffset = call.getInt("dayOffset", 0);
            Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
            intent.putExtra(AlarmClock.EXTRA_HOUR, hour);
            intent.putExtra(AlarmClock.EXTRA_MINUTES, minute);
            String alarmMessage = message;
            if (dayOffset == 1) {
                // Calendar/DateFormat use the device timezone, including DST rules.
                Calendar tomorrow = Calendar.getInstance();
                tomorrow.add(Calendar.DAY_OF_YEAR, 1);
                String localDate = new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(tomorrow.getTime());
                alarmMessage = "Ngày mai " + localDate + " - " + message;
            }
            intent.putExtra(AlarmClock.EXTRA_MESSAGE, alarmMessage);
            // A one-off calendar date cannot be expressed by ACTION_SET_ALARM.
            // For "tomorrow", show Clock UI so the user can confirm the date rather
            // than silently creating a same-day alarm when the requested time is future.
            intent.putExtra(AlarmClock.EXTRA_SKIP_UI, dayOffset != 1);
            int weekday = call.getInt("weekday", 0);
            if (weekday >= 1 && weekday <= 7) {
                ArrayList<Integer> days = new ArrayList<>();
                days.add(weekday);
                intent.putIntegerArrayListExtra(AlarmClock.EXTRA_DAYS, days);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
            ret.put("requested", true);
            ret.put("dayOffset", dayOffset);
            ret.put("dateSpecificSupported", false);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("requested", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không mở được ứng dụng Đồng hồ để đặt báo thức.");
            try {
                Intent fallback = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                ret.put("fallbackOpened", true);
            } catch (Exception fallbackError) {
                ret.put("fallbackOpened", false);
            }
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void setDeviceTimer(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            int seconds = call.getInt("seconds", 0);
            if (seconds < 1 || seconds > 86400) {
                throw new IllegalArgumentException("Hẹn giờ phải từ 1 giây đến 24 giờ.");
            }
            Intent intent = new Intent(AlarmClock.ACTION_SET_TIMER);
            intent.putExtra(AlarmClock.EXTRA_LENGTH, seconds);
            intent.putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("message", "Vĩ Lương Business"));
            intent.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("ok", true);
            ret.put("requested", true);
        } catch (Exception e) {
            ret.put("ok", false);
            ret.put("requested", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không mở được Đồng hồ để hẹn giờ.");
            try {
                Intent fallback = new Intent(AlarmClock.ACTION_SHOW_TIMERS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                ret.put("fallbackOpened", true);
            } catch (Exception ignored) { ret.put("fallbackOpened", false); }
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openClockScreen(PluginCall call) {
        String screen = call.getString("screen", "alarms");
        boolean opened = false;
        try {
            Intent intent;
            if ("timers".equals(screen)) {
                intent = new Intent(AlarmClock.ACTION_SHOW_TIMERS);
            } else if ("stopwatch".equals(screen)) {
                intent = new Intent("android.intent.action.SHOW_STOPWATCH");
            } else {
                intent = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception e) {
            try {
                Intent fallback = getContext().getPackageManager().getLaunchIntentForPackage("com.google.android.deskclock");
                if (fallback != null) {
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(fallback);
                    opened = true;
                }
            } catch (Exception ignored) { }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void getWifiStatus(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wifi == null) throw new IllegalStateException("Wi-Fi service không khả dụng.");
            int state = wifi.getWifiState();
            ret.put("supported", true);
            ret.put("enabled", state == WifiManager.WIFI_STATE_ENABLED || state == WifiManager.WIFI_STATE_ENABLING);
            ret.put("state", state);
        } catch (Exception e) {
            ret.put("supported", false);
            ret.put("enabled", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không đọc được trạng thái Wi-Fi.");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openHomeScreen(PluginCall call) {
        boolean opened = false;
        String error = null;
        try {
            Intent intent = new Intent(Intent.ACTION_MAIN);
            intent.addCategory(Intent.CATEGORY_HOME);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception e) {
            error = e.getMessage();
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    @PluginMethod
    public void openWifiPanel(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = Build.VERSION.SDK_INT >= 29
                ? new Intent(Settings.Panel.ACTION_WIFI)
                : new Intent(Settings.ACTION_WIFI_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_WIFI_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                opened = true;
            } catch (Exception ignored) { }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void openBluetoothSettings(PluginCall call) {
        boolean opened = false;
        String error = null;
        try {
            Intent intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception firstError) {
            error = firstError.getMessage();
            try {
                Intent fallback = new Intent(Settings.ACTION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                opened = true;
            } catch (Exception fallbackError) {
                error = fallbackError.getMessage() != null ? fallbackError.getMessage() : error;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    @PluginMethod
    public void openSmsComposer(PluginCall call) {
        String phone = call.getString("phone", "");
        String message = call.getString("message", "");
        JSObject ret = new JSObject();
        try {
            Intent intent = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + Uri.encode(phone)));
            intent.putExtra("sms_body", message);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            ret.put("opened", true);
        } catch (Exception e) {
            ret.put("opened", false);
            ret.put("error", e.getMessage() != null ? e.getMessage() : "Không mở được trình soạn SMS.");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppByPackage(PluginCall call) {
        String pkg = call.getString("packageName", "");
        PackageManager pm = getContext().getPackageManager();
        Intent launchIntent = pm.getLaunchIntentForPackage(pkg);
        boolean opened = false;
        String error = null;
        if (launchIntent != null) {
            try {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(launchIntent);
                opened = true;
            } catch (Exception e) {
                error = e.getMessage() != null ? e.getMessage() : "Android chặn mở ứng dụng lúc này.";
            }
        } else {
            error = "Không tìm thấy ứng dụng đã cài đặt.";
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppByName(PluginCall call) {
        String requested = call.getString("appName", "").trim().toLowerCase(Locale.ROOT);
        boolean opened = false;
        String matchedPackage = "";
        String error = null;
        try {
            PackageManager pm = getContext().getPackageManager();
            List<ApplicationInfo> apps = pm.getInstalledApplications(PackageManager.GET_META_DATA);
            ApplicationInfo best = null;
            int bestScore = 0;
            for (ApplicationInfo app : apps) {
                if (app.packageName.equals(getContext().getPackageName())) continue;
                CharSequence labelCs = pm.getApplicationLabel(app);
                String label = labelCs != null ? labelCs.toString().toLowerCase(Locale.ROOT) : "";
                String normalizedLabel = Normalizer.normalize(label, Normalizer.Form.NFD).replaceAll("[\\p{InCombiningDiacriticalMarks}]", "");
                String normalizedRequest = Normalizer.normalize(requested, Normalizer.Form.NFD).replaceAll("[\\p{InCombiningDiacriticalMarks}]", "");
                int score = normalizedLabel.equals(normalizedRequest) ? 3
                    : normalizedLabel.contains(normalizedRequest) || normalizedRequest.contains(normalizedLabel) ? 1 : 0;
                if (score > bestScore && pm.getLaunchIntentForPackage(app.packageName) != null) {
                    best = app;
                    bestScore = score;
                }
            }
            if (best != null) {
                Intent launch = pm.getLaunchIntentForPackage(best.packageName);
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(launch);
                opened = true;
                matchedPackage = best.packageName;
            } else {
                error = "Không tìm thấy ứng dụng có tên phù hợp trong máy.";
            }
        } catch (Exception e) {
            error = e.getMessage() != null ? e.getMessage() : "Android không cho phép mở ứng dụng lúc này.";
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("packageName", matchedPackage);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    @PluginMethod
    public void openZaloChat(PluginCall call) {
        String rawPhone = call.getString("phone", "");
        String digits = rawPhone == null ? "" : rawPhone.replaceAll("\\D", "");
        if (digits.startsWith("84") && digits.length() >= 11) {
            digits = "0" + digits.substring(2);
        }
        if (digits.length() == 9) digits = "0" + digits;
        JSObject ret = new JSObject();
        if (digits.length() < 10) {
            ret.put("opened", false);
            ret.put("error", "Số điện thoại không hợp lệ.");
            call.resolve(ret);
            return;
        }

        Uri chatUri = Uri.parse("https://zalo.me/" + digits);
        try {
            // Ưu tiên mở trực tiếp Zalo, không đi qua WebView của ứng dụng.
            Intent zaloIntent = new Intent(Intent.ACTION_VIEW, chatUri);
            zaloIntent.setPackage("com.zing.zalo");
            zaloIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(zaloIntent);
            ret.put("opened", true);
            ret.put("target", "zalo");
        } catch (android.content.ActivityNotFoundException | SecurityException appUnavailable) {
            // JavaScript sẽ mở URL bằng Android Browser/Custom Tabs.
            ret.put("opened", false);
            ret.put("target", "external");
            ret.put("error", appUnavailable.getMessage() == null ? "Không mở được ứng dụng Zalo." : appUnavailable.getMessage());
        } catch (Exception error) {
            ret.put("opened", false);
            ret.put("target", "external");
            ret.put("error", error.getMessage() == null ? "Android từ chối mở Zalo." : error.getMessage());
        }
        call.resolve(ret);
    }

    public static class ContactLookupResult {
        public final boolean found;
        public final String name;
        public final String phone;
        public final boolean hasPermission;

        public ContactLookupResult(boolean found, String name, String phone, boolean hasPermission) {
            this.found = found;
            this.name = name != null ? name : "";
            this.phone = phone != null ? phone : "";
            this.hasPermission = hasPermission;
        }
    }

    private static String normalizeLookupText(String input) {
        if (input == null) return "";
        String decomposed = Normalizer.normalize(input, Normalizer.Form.NFD)
            .replaceAll("[\\p{InCombiningDiacriticalMarks}]", "")
            .replace('đ', 'd')
            .replace('Đ', 'D')
            .toLowerCase(Locale.ROOT)
            .replaceAll("[^a-z0-9\\s]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        return decomposed;
    }

    private static String stripVietnameseHonorifics(String normalized) {
        if (normalized == null || normalized.isEmpty()) return "";
        return normalized
            .replaceFirst("^(?:anh|chi|em|chu|co|bac|ong|ba|di|cau|mo|thay|ban|khach|so)\\s+", "")
            .trim();
    }

    private static String extractDirectPhoneDigits(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        String digits = trimmed.replaceAll("[^\\d+]", "");
        String onlyDigits = digits.replaceAll("[^\\d]", "");
        if (onlyDigits.length() >= 8 && onlyDigits.length() <= 13) {
            return digits;
        }
        return "";
    }

    public static ContactLookupResult findBestContactPhone(Context ctx, String rawQuery, String fallbackPhone) {
        if (ctx == null) {
            return new ContactLookupResult(false, rawQuery, "", false);
        }
        String query = rawQuery != null ? rawQuery.trim() : "";
        String cleanFallback = fallbackPhone != null ? fallbackPhone.trim() : "";
        boolean hasContactsPerm = ctx.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED;

        if (!cleanFallback.isEmpty()) {
            return new ContactLookupResult(true, query.isEmpty() ? cleanFallback : query, cleanFallback, hasContactsPerm);
        }

        String directPhone = extractDirectPhoneDigits(query);
        if (!directPhone.isEmpty()) {
            return new ContactLookupResult(true, directPhone, directPhone, hasContactsPerm);
        }

        if (query.isEmpty() || !hasContactsPerm) {
            return new ContactLookupResult(false, query, "", hasContactsPerm);
        }

        String normQuery = normalizeLookupText(query);
        String strippedQuery = stripVietnameseHonorifics(normQuery);
        if (normQuery.isEmpty()) {
            return new ContactLookupResult(false, query, "", true);
        }

        String bestName = query;
        String bestPhone = "";
        int bestScore = 0;

        Cursor cursor = null;
        try {
            cursor = ctx.getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER
                },
                null,
                null,
                null
            );
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String displayName = cursor.getString(0);
                    String rawPhone = cursor.getString(1);
                    if (displayName == null || rawPhone == null) continue;
                    String phoneDigits = rawPhone.replaceAll("[^\\d+]", "");
                    if (phoneDigits.length() < 6) continue;

                    String normName = normalizeLookupText(displayName);
                    if (normName.isEmpty()) continue;
                    String strippedName = stripVietnameseHonorifics(normName);

                    int score = 0;
                    if (normName.equals(normQuery)) {
                        score = 120;
                    } else if (!strippedQuery.isEmpty() && (normName.equals(strippedQuery) || strippedName.equals(strippedQuery))) {
                        score = 110;
                    } else if (normName.contains(normQuery)) {
                        score = 85 - Math.min(20, Math.abs(normName.length() - normQuery.length()));
                    } else if (!strippedQuery.isEmpty() && strippedQuery.length() >= 2 && normName.contains(strippedQuery)) {
                        score = 78 - Math.min(20, Math.abs(normName.length() - strippedQuery.length()));
                    } else if (!strippedQuery.isEmpty() && strippedQuery.contains(normName) && normName.length() >= 3) {
                        score = 70;
                    } else {
                        String[] qTokens = (!strippedQuery.isEmpty() ? strippedQuery : normQuery).split("\\s+");
                        int matchedTokens = 0;
                        int totalTokens = 0;
                        for (String qt : qTokens) {
                            if (qt.length() < 2) continue;
                            totalTokens++;
                            if (normName.contains(qt)) {
                                matchedTokens++;
                            }
                        }
                        if (totalTokens > 0 && matchedTokens == totalTokens) {
                            score = 65;
                        } else if (matchedTokens > 0) {
                            score = 30 * matchedTokens;
                        }
                    }

                    if (score > bestScore) {
                        bestScore = score;
                        bestName = displayName.trim();
                        bestPhone = rawPhone.trim();
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Exception ignored) {
                }
            }
        }

        boolean found = bestScore >= 40 && !bestPhone.isEmpty();
        return new ContactLookupResult(found, bestName, found ? bestPhone : "", true);
    }

    public static boolean dialPhoneNumberInternal(Context ctx, String phone) {
        if (ctx == null || phone == null || phone.trim().isEmpty()) return false;
        String cleanDial = phone.trim().replaceAll("[^\\d+*#]", "");
        if (cleanDial.isEmpty()) return false;
        try {
            String action = ctx.checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED
                ? Intent.ACTION_CALL
                : Intent.ACTION_DIAL;
            Intent intent = new Intent(action, Uri.parse("tel:" + cleanDial));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            return true;
        } catch (Exception ignored) {
            try {
                Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + cleanDial));
                dialIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(dialIntent);
                return true;
            } catch (Exception ignored2) {
                return false;
            }
        }
    }

    @PluginMethod
    public void lookupContactPhone(PluginCall call) {
        final String query = call.getString("query", "");
        final String fallbackPhone = call.getString("fallbackPhone", "");
        BG_IO_EXECUTOR.execute(() -> {
            ContactLookupResult result = findBestContactPhone(getContext(), query, fallbackPhone);
            JSObject ret = new JSObject();
            ret.put("found", result.found);
            ret.put("name", result.name);
            ret.put("phone", result.phone);
            ret.put("hasPermission", result.hasPermission);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void findAndCallContact(PluginCall call) {
        final String query = call.getString("query", "");
        final String fallbackPhone = call.getString("fallbackPhone", "");
        BG_IO_EXECUTOR.execute(() -> {
            Context ctx = getContext();
            ContactLookupResult result = findBestContactPhone(ctx, query, fallbackPhone);
            boolean called = result.found && dialPhoneNumberInternal(ctx, result.phone);
            JSObject ret = new JSObject();
            ret.put("called", called);
            ret.put("found", result.found);
            ret.put("name", result.name);
            ret.put("phone", result.phone);
            ret.put("hasPermission", result.hasPermission);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void sendSms(PluginCall call) {
        String phone = call.getString("phone", "");
        String message = call.getString("message", "");
        boolean sent = false;
        if (!phone.isEmpty() && getContext().checkSelfPermission(Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED) {
            try {
                SmsManager smsManager = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? getContext().getSystemService(SmsManager.class)
                    : SmsManager.getDefault();
                if (smsManager != null) {
                    smsManager.sendTextMessage(phone, null, message, null, null);
                    sent = true;
                }
            } catch (Exception ignored) {
                sent = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("sent", sent);
        call.resolve(ret);
    }

    @PluginMethod
    public void startWakeWordService(PluginCall call) {
        boolean ok = AiForegroundService.setBackgroundAssistantEnabled(getContext(), true, "start_wake_word_service");
        try {
            JSObject ret = JSObject.fromJSONObject(AiForegroundService.getBackgroundAssistantStatusJson(getContext()));
            ret.put("active", ok && AiForegroundService.isBackgroundAssistantToggleActive());
            ret.put("ok", ok);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("active", ok);
            ret.put("ok", ok);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stopWakeWordService(PluginCall call) {
        AiForegroundService.setBackgroundAssistantEnabled(getContext(), false, "stop_wake_word_service");
        try {
            JSObject ret = JSObject.fromJSONObject(AiForegroundService.getBackgroundAssistantStatusJson(getContext()));
            ret.put("active", false);
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("ok", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void getBackgroundAssistantStatus(PluginCall call) {
        try {
            JSONObject status = AiForegroundService.getBackgroundAssistantStatusJson(getContext());
            call.resolve(JSObject.fromJSONObject(status));
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("enabled", AiForegroundService.isBackgroundAssistantToggleActive());
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setBackgroundAssistantEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        String reason = call.getString("reason", "js_toggle");
        boolean ok = AiForegroundService.setBackgroundAssistantEnabled(getContext(), enabled, reason);
        try {
            JSObject ret = JSObject.fromJSONObject(AiForegroundService.getBackgroundAssistantStatusJson(getContext()));
            ret.put("ok", ok);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            ret.put("enabled", AiForegroundService.isBackgroundAssistantToggleActive());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void setNotificationReaderEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        NotificationReaderService.setReaderEnabled(getContext(), enabled, "app_notification_reader_toggle");
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("enabled", NotificationReaderService.isReaderEnabled(getContext()));
        ret.put("assistantEnabled", AiForegroundService.isBackgroundAssistantToggleActive());
        call.resolve(ret);
    }

    @PluginMethod
    public void getQuickSettingsFeatureStates(PluginCall call) {
        AiForegroundService.loadConfig(getContext());
        JSObject ret = new JSObject();
        ret.put("assistantEnabled", AiForegroundService.isBackgroundAssistantToggleActive());
        ret.put("notificationReaderEnabled", NotificationReaderService.isReaderEnabled(getContext()));
        ret.put("notificationAccessGranted", NotificationReaderService.isNotificationAccessGranted(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void setProactiveNotificationConfig(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        boolean voiceEnabled = call.getBoolean("voiceEnabled", true);
        boolean quietEnabled = call.getBoolean("quietHoursEnabled", false);
        int quietStart = call.getInt("quietStartHour", 22);
        int quietEnd = call.getInt("quietEndHour", 7);
        NotificationReaderService.setProactiveAssistantEnabled(getContext(), enabled, voiceEnabled, quietEnabled, quietStart, quietEnd);
        JSObject result = new JSObject(); result.put("ok", true); result.put("enabled", enabled); result.put("voiceEnabled", voiceEnabled); result.put("quietHoursEnabled", quietEnabled); call.resolve(result);
    }

    @PluginMethod
    public void stopOfflineKwsTest(PluginCall call) {
        offlineKwsTestStopRequested.set(true);
        JSObject result = new JSObject(); result.put("ok", true); result.put("stopping", true); call.resolve(result);
    }

    @PluginMethod
    public void testOfflineKws(PluginCall call) {
        offlineKwsTestStopRequested.set(false);
        final Context appContext = getContext().getApplicationContext();
        if (appContext.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            JSObject denied = new JSObject(); denied.put("ok", false); denied.put("code", "MIC_PERMISSION"); denied.put("message", "Chưa cấp quyền micro cho bài nghe thử."); call.resolve(denied); return;
        }
        if (AiForegroundService.isMonitoringAudioActive() || AudioCoordinator.getInstance(appContext).isCommandMicBusy()) {
            JSObject busy = new JSObject(); busy.put("ok", false); busy.put("code", "MIC_BUSY"); busy.put("message", "Micro đang được trợ lý sử dụng. Hãy tạm dừng phiên nghe nền hoặc kết thúc phiên lệnh rồi thử lại để tránh tranh chấp micro."); call.resolve(busy); return;
        }
        BG_IO_EXECUTOR.execute(() -> {
            JSObject result = new JSObject(); AudioRecord recorder = null; OfflineKwsEngine engine = OfflineKwsEngine.getInstance();
            try {
                if (!engine.ensureInitialized(appContext, "OK trợ lý")) {
                    result.put("ok", false); result.put("code", "MODEL_NOT_READY"); result.put("message", engine.getStatusReason()); result.put("detail", engine.getEngineDetail());
                } else {
                    engine.reset(); int rate = 16000;
                    int minBuffer = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                    if (minBuffer <= 0) throw new IllegalStateException("AudioRecord.getMinBufferSize trả mã " + minBuffer);
                    int[] sources = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N ? new int[]{MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC, MediaRecorder.AudioSource.UNPROCESSED} : new int[]{MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC};
                    StringBuilder failures = new StringBuilder();
                    for (int source : sources) {
                        AudioRecord candidate = null;
                        try {
                            candidate = new AudioRecord(source, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer * 2, 8192));
                            if (candidate.getState() == AudioRecord.STATE_INITIALIZED) { candidate.startRecording(); if (candidate.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) { recorder = candidate; break; } }
                            failures.append("source ").append(source).append(" không khởi động; ");
                        } catch (Throwable sourceError) { failures.append("source ").append(source).append(": ").append(sourceError.getMessage()).append("; "); }
                        if (candidate != null) { try { candidate.release(); } catch (Exception ignored) {} }
                    }
                    if (recorder == null) throw new IllegalStateException("Không mở được AudioRecord. " + failures);
                    short[] buffer = new short[1600]; long endAt = SystemClock.elapsedRealtime() + 6000L; double peakDb = 0.0; boolean audioReceived = false; boolean detected = false; String transcript = "";
                    while (SystemClock.elapsedRealtime() < endAt && !detected && !offlineKwsTestStopRequested.get()) {
                        int read = recorder.read(buffer, 0, buffer.length);
                        if (read > 0) {
                            double sum = 0.0; for (int i = 0; i < read; i++) sum += buffer[i] * (double) buffer[i];
                            double rms = Math.sqrt(sum / read); double db = rms > 1 ? 20.0 * Math.log10(rms) : 0.0;
                            if (db > peakDb) peakDb = db; if (rms > 8) audioReceived = true;
                            OfflineKwsEngine.KwsMatchResult match = engine.feedAudio(buffer, read, "OK trợ lý");
                            if (match.matched) { detected = true; transcript = match.transcript; }
                        } else if (read < 0) throw new IllegalStateException("AudioRecord.read trả mã lỗi " + read + ".");
                    }
                    engine.reset(); result.put("ok", true); result.put("detected", detected); result.put("audioReceived", audioReceived); result.put("peakDb", Math.round(peakDb * 10.0) / 10.0); result.put("transcript", transcript);
                    result.put("code", offlineKwsTestStopRequested.get() ? "STOPPED" : detected ? "WAKE_WORD_RECOGNIZED" : audioReceived ? "NO_MATCH" : "NO_AUDIO");
                    result.put("message", offlineKwsTestStopRequested.get() ? "Đã dừng bài nghe thử." : detected ? "Vosk offline đã nhận diện: " + transcript : audioReceived ? "Micro đã thu được âm thanh nhưng chưa nhận diện ra câu gọi. Hãy nói 'OK trợ lý' với âm lượng bình thường và thử lại." : "Micro chưa thu được âm thanh đủ rõ trong 6 giây."); result.put("detail", engine.getEngineDetail());
                }
            } catch (Throwable t) {
                result.put("ok", false); result.put("detected", false); result.put("code", "AUDIO_RECORD_ERROR"); result.put("message", "Lỗi micro/AudioRecord khi nghe thử: " + (t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName()));
            } finally {
                engine.reset(); if (recorder != null) { try { recorder.stop(); } catch (Exception ignored) {} try { recorder.release(); } catch (Exception ignored) {} }
            }
            getActivity().runOnUiThread(() -> call.resolve(result));
        });
    }

    @PluginMethod
    public void getAdaptiveVoiceDiagnostics(PluginCall call) {
        try {
            JSONObject snapshot = AdaptiveVoiceDiagnosticProbe.collectSnapshotJson(getContext());
            call.resolve(JSObject.fromJSONObject(snapshot));
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void getBluetoothStatus(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) {
                ret.put("supported", false);
                ret.put("enabled", false);
                ret.put("permissionGranted", false);
                call.resolve(ret);
                return;
            }
            boolean permGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                || getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
            boolean enabled = false;
            try {
                enabled = adapter.isEnabled();
            } catch (SecurityException se) {
                permGranted = false;
            }
            ret.put("supported", true);
            ret.put("enabled", enabled);
            ret.put("permissionGranted", permGranted);
            ret.put("requiresConnectPermission", Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !permGranted);
        } catch (Exception e) {
            ret.put("supported", false);
            ret.put("enabled", false);
            ret.put("permissionGranted", false);
            ret.put("error", e.getMessage());
        }
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void requestEnableBluetooth(PluginCall call) {
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter == null) {
                JSObject ret = new JSObject();
                ret.put("supported", false);
                ret.put("enabled", false);
                ret.put("requested", false);
                ret.put("error", "Thiết bị không hỗ trợ Bluetooth.");
                call.resolve(ret);
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                Activity activity = getActivity();
                if (activity != null) {
                    ActivityCompat.requestPermissions(
                        activity,
                        new String[] { Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN },
                        4102
                    );
                }
                JSObject ret = new JSObject();
                ret.put("supported", true);
                ret.put("enabled", false);
                ret.put("requested", false);
                ret.put("permissionRequired", true);
                ret.put("error", "Vui lòng cấp quyền Thiết bị ở gần (Bluetooth) rồi thử lại.");
                call.resolve(ret);
                return;
            }
            if (adapter.isEnabled()) {
                JSObject ret = new JSObject();
                ret.put("supported", true);
                ret.put("enabled", true);
                ret.put("requested", false);
                call.resolve(ret);
                return;
            }
            Intent enableIntent = new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE);
            startActivityForResult(call, enableIntent, "bluetoothEnableResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("supported", true);
            ret.put("enabled", false);
            ret.put("requested", false);
            ret.put("error", "Không mở được hộp thoại bật Bluetooth: " + e.getMessage());
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void bluetoothEnableResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean enabled = false;
        try {
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            enabled = adapter != null && adapter.isEnabled();
        } catch (Exception ignored) {
            enabled = result != null && result.getResultCode() == Activity.RESULT_OK;
        }
        boolean cancelled = result != null && result.getResultCode() == Activity.RESULT_CANCELED && !enabled;
        JSObject ret = new JSObject();
        ret.put("supported", true);
        ret.put("enabled", enabled);
        ret.put("requested", true);
        ret.put("cancelled", cancelled);
        call.resolve(ret);
    }

    @PluginMethod
    public void getFirebaseAuthDiagnostics(PluginCall call) {
        JSObject ret = new JSObject();
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        ret.put("applicationId", pkg);
        boolean pluginClassPresent = false;
        try {
            Class.forName("io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin");
            pluginClassPresent = true;
        } catch (Throwable ignored) {
        }
        boolean pluginRegisteredInBridge = false;
        try {
            pluginRegisteredInBridge = getBridge() != null && getBridge().getPlugin("FirebaseAuthentication") != null;
        } catch (Throwable ignored) {
        }
        int googleAppIdRes = ctx.getResources().getIdentifier("google_app_id", "string", pkg);
        int webClientIdRes = ctx.getResources().getIdentifier("default_web_client_id", "string", pkg);
        int projectIdRes = ctx.getResources().getIdentifier("project_id", "string", pkg);
        String androidProjectId = projectIdRes != 0 ? ctx.getString(projectIdRes) : "";
        boolean firebaseInitialized = false;
        try {
            Class<?> firebaseAppCls = Class.forName("com.google.firebase.FirebaseApp");
            Object apps = firebaseAppCls.getMethod("getApps", Context.class).invoke(null, ctx);
            if (apps instanceof List && !((List<?>) apps).isEmpty()) {
                firebaseInitialized = true;
                if (androidProjectId == null || androidProjectId.trim().isEmpty()) {
                    Object defaultApp = ((List<?>) apps).get(0);
                    Object opts = defaultApp.getClass().getMethod("getOptions").invoke(defaultApp);
                    Object pid = opts.getClass().getMethod("getProjectId").invoke(opts);
                    if (pid != null) {
                        androidProjectId = String.valueOf(pid);
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        ret.put("pluginClassPresent", pluginClassPresent);
        ret.put("pluginRegisteredInBridge", pluginRegisteredInBridge);
        ret.put("googleServicesConfigured", googleAppIdRes != 0);
        ret.put("defaultWebClientIdPresent", webClientIdRes != 0);
        ret.put("firebaseAppInitialized", firebaseInitialized);
        ret.put("androidProjectId", androidProjectId != null ? androidProjectId : "");
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void scanBluetoothPrinters(PluginCall call) {
        JSArray devices = new JSArray();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                JSObject ret = new JSObject();
                ret.put("devices", devices);
                ret.put("permissionDenied", true);
                call.resolve(ret);
                return;
            }
            BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
            if (adapter != null && adapter.isEnabled()) {
                Set<BluetoothDevice> bonded = adapter.getBondedDevices();
                if (bonded != null) {
                    for (BluetoothDevice device : bonded) {
                        JSObject obj = new JSObject();
                        obj.put("name", device.getName() != null ? device.getName() : "Bluetooth Printer");
                        obj.put("address", device.getAddress());
                        devices.put(obj);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("devices", devices);
        call.resolve(ret);
    }

    @PluginMethod
    @SuppressLint("MissingPermission")
    public void printEscPos(PluginCall call) {
        String address = call.getString("address", "");
        String text = call.getString("text", "");
        if (address.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            ret.put("permissionDenied", true);
            call.resolve(ret);
            return;
        }
        BT_PRINT_EXECUTOR.execute(() -> {
            boolean printed = false;
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null) {
                    BluetoothDevice device = adapter.getRemoteDevice(address.trim());
                    socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    socket.connect();
                    OutputStream os = socket.getOutputStream();
                    os.write((text + "\n\n\n").getBytes(StandardCharsets.UTF_8));
                    os.flush();
                    printed = true;
                }
            } catch (Exception ignored) {
                printed = false;
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("printed", printed);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void scanWifiPrinters(PluginCall call) {
        BG_IO_EXECUTOR.execute(() -> {
            NsdManager nsdManager = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
            if (nsdManager == null) {
                JSObject ret = new JSObject();
                ret.put("supported", false);
                ret.put("printers", new JSArray());
                ret.put("error", "Thiết bị không hỗ trợ dịch vụ quét máy in Wi-Fi (NsdManager).");
                call.resolve(ret);
                return;
            }

            final CopyOnWriteArrayList<JSObject> found = new CopyOnWriteArrayList<>();
            final Set<String> dedupe = Collections.synchronizedSet(new HashSet<>());
            final String[] serviceTypes = new String[]{"_pdl-datastream._tcp.", "_printer._tcp.", "_ipp._tcp."};
            final List<NsdManager.DiscoveryListener> listeners = new ArrayList<>();

            for (final String svcType : serviceTypes) {
                try {
                    NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
                        @Override
                        public void onDiscoveryStarted(String regType) {}

                        @Override
                        public void onServiceFound(NsdServiceInfo serviceInfo) {
                            try {
                                nsdManager.resolveService(serviceInfo, new NsdManager.ResolveListener() {
                                    @Override
                                    public void onResolveFailed(NsdServiceInfo info, int errorCode) {}

                                    @Override
                                    public void onServiceResolved(NsdServiceInfo info) {
                                        InetAddress host = info.getHost();
                                        if (host == null) return;
                                        String ip = host.getHostAddress();
                                        int port = info.getPort() > 0 ? info.getPort() : 9100;
                                        String key = ip + ":" + port;
                                        if (dedupe.add(key)) {
                                            JSObject obj = new JSObject();
                                            obj.put("name", info.getServiceName() != null ? info.getServiceName() : "Wi-Fi Printer");
                                            obj.put("ip", ip);
                                            obj.put("port", port);
                                            obj.put("serviceType", svcType);
                                            found.add(obj);
                                        }
                                    }
                                });
                            } catch (Exception ignored) {
                            }
                        }

                        @Override
                        public void onServiceLost(NsdServiceInfo serviceInfo) {}

                        @Override
                        public void onDiscoveryStopped(String serviceType) {}

                        @Override
                        public void onStartDiscoveryFailed(String serviceType, int errorCode) {
                            try {
                                nsdManager.stopServiceDiscovery(this);
                            } catch (Exception ignored) {
                            }
                        }

                        @Override
                        public void onStopDiscoveryFailed(String serviceType, int errorCode) {}
                    };
                    nsdManager.discoverServices(svcType, NsdManager.PROTOCOL_DNS_SD, listener);
                    listeners.add(listener);
                } catch (Exception ignored) {
                }
            }

            try {
                Thread.sleep(3200L);
            } catch (InterruptedException ignored) {
            }

            for (NsdManager.DiscoveryListener listener : listeners) {
                try {
                    nsdManager.stopServiceDiscovery(listener);
                } catch (Exception ignored) {
                }
            }

            JSArray arr = new JSArray();
            for (JSObject item : found) {
                arr.put(item);
            }
            JSObject ret = new JSObject();
            ret.put("supported", true);
            ret.put("printers", arr);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void testWifiPrinter(PluginCall call) {
        String ip = call.getString("ip", "").trim();
        int port = call.getInt("port", 9100);
        if (ip.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("reachable", false);
            ret.put("error", "Thiếu địa chỉ IP máy in Wi-Fi.");
            call.resolve(ret);
            return;
        }
        BG_IO_EXECUTOR.execute(() -> {
            long start = System.currentTimeMillis();
            boolean reachable = false;
            String err = "";
            Socket socket = null;
            try {
                socket = new Socket();
                socket.connect(new InetSocketAddress(ip, port), 3000);
                reachable = socket.isConnected();
            } catch (Exception e) {
                err = e.getMessage() != null ? e.getMessage() : "Không kết nối được tới máy in.";
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("reachable", reachable);
            ret.put("latencyMs", System.currentTimeMillis() - start);
            if (!err.isEmpty()) ret.put("error", err);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void printOverWifi(PluginCall call) {
        String ip = call.getString("ip", "").trim();
        int port = call.getInt("port", 9100);
        String escPosBase64 = call.getString("escPosBase64", "");
        String text = call.getString("text", "");
        int copies = Math.max(1, Math.min(10, call.getInt("copies", 1)));

        if (ip.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("printed", false);
            ret.put("error", "Chưa nhập địa chỉ IP máy in Wi-Fi.");
            call.resolve(ret);
            return;
        }

        BT_PRINT_EXECUTOR.execute(() -> {
            boolean printed = false;
            String err = "";
            Socket socket = null;
            try {
                byte[] payload;
                if (escPosBase64 != null && !escPosBase64.isEmpty()) {
                    payload = Base64.decode(escPosBase64, Base64.DEFAULT);
                } else {
                    payload = (text + "\n\n\n").getBytes(StandardCharsets.UTF_8);
                }
                socket = new Socket();
                socket.connect(new InetSocketAddress(ip, port), 4500);
                OutputStream os = socket.getOutputStream();
                for (int i = 0; i < copies; i++) {
                    os.write(payload);
                }
                os.flush();
                printed = true;
            } catch (Exception e) {
                err = e.getMessage() != null ? e.getMessage() : "Lỗi gửi dữ liệu tới máy in Wi-Fi.";
                printed = false;
            } finally {
                if (socket != null) {
                    try {
                        socket.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            JSObject ret = new JSObject();
            ret.put("printed", printed);
            if (!err.isEmpty()) ret.put("error", err);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void printWithAndroidPrintManager(PluginCall call) {
        final String title = call.getString("title", "In_Vi_Luong_AI");
        final String html = call.getString("html", "");
        final String imageBase64 = call.getString("imageBase64", "");
        final String paperSize = call.getString("paperSize", "A4");
        final String orientation = call.getString("orientation", "portrait");

        final Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("error", "Không tìm thấy Activity hiện tại để mở trình in Android.");
            call.resolve(ret);
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                final WebView printWebView = new WebView(activity);
                printWebView.getSettings().setAllowFileAccess(false);
                printWebView.getSettings().setJavaScriptEnabled(false);

                String targetHtml;
                if (html != null && !html.trim().isEmpty()) {
                    targetHtml = html;
                } else if (imageBase64 != null && !imageBase64.trim().isEmpty()) {
                    String src = imageBase64.startsWith("data:")
                        ? imageBase64
                        : ("data:image/png;base64," + imageBase64);
                    targetHtml = "<!DOCTYPE html><html><head><meta charset='utf-8'/>"
                        + "<style>@page{margin:8mm;}body{margin:0;text-align:center;}img{max-width:100%;height:auto;}</style>"
                        + "</head><body><img src='" + src + "'/></body></html>";
                } else {
                    JSObject ret = new JSObject();
                    ret.put("started", false);
                    ret.put("error", "Không có nội dung HTML hoặc ảnh để in.");
                    call.resolve(ret);
                    return;
                }

                printWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager pm = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                        if (pm == null) {
                            JSObject ret = new JSObject();
                            ret.put("started", false);
                            ret.put("error", "Thiết bị không hỗ trợ Android PrintManager.");
                            call.resolve(ret);
                            return;
                        }
                        PrintAttributes.MediaSize mediaSize = PrintAttributes.MediaSize.ISO_A4;
                        if ("A5".equalsIgnoreCase(paperSize)) {
                            mediaSize = PrintAttributes.MediaSize.ISO_A5;
                        } else if ("58mm".equalsIgnoreCase(paperSize) || "80mm".equalsIgnoreCase(paperSize)) {
                            mediaSize = PrintAttributes.MediaSize.ISO_A6;
                        }
                        if ("landscape".equalsIgnoreCase(orientation)) {
                            mediaSize = mediaSize.asLandscape();
                        } else {
                            mediaSize = mediaSize.asPortrait();
                        }
                        PrintAttributes attrs = new PrintAttributes.Builder()
                            .setMediaSize(mediaSize)
                            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                            .build();
                        pm.print(title, view.createPrintDocumentAdapter(title), attrs);
                        JSObject ret = new JSObject();
                        ret.put("started", true);
                        call.resolve(ret);
                    }
                });
                printWebView.loadDataWithBaseURL(null, targetHtml, "text/html", "UTF-8", null);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("started", false);
                ret.put("error", e.getMessage() != null ? e.getMessage() : "Lỗi khởi chạy Android PrintManager.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void downloadDirectMediaUrl(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        String requestedName = call.getString("fileName", "media-download").trim();
        JSObject ret = new JSObject();
        try {
            Uri uri = Uri.parse(rawUrl);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(java.util.Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(java.util.Locale.ROOT);
            String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(java.util.Locale.ROOT);
            if (!("https".equals(scheme) || "http".equals(scheme)) || rawUrl.length() > 4096) {
                ret.put("started", false); ret.put("error", "URL tải không hợp lệ hoặc không an toàn."); call.resolve(ret); return;
            }
            String lowerUrl = rawUrl.toLowerCase(java.util.Locale.ROOT);
            if (host.contains("youtube.com") || host.contains("youtu.be") || host.contains("googlevideo.com")
                || path.endsWith(".m3u8") || path.endsWith(".mpd") || path.endsWith(".ism") || path.endsWith(".m4s")
                || lowerUrl.contains("widevine") || lowerUrl.contains("playready") || lowerUrl.contains("fairplay")
                || lowerUrl.contains("drm") || lowerUrl.contains("/license")) {
                ret.put("started", false); ret.put("error", "Nguồn là nền tảng/luồng phát được bảo vệ hoặc streaming phân mảnh; ứng dụng không tải hay ghép luồng này."); call.resolve(ret); return;
            }
            boolean directMedia = path.matches(".*\\.(mp4|webm|mov|mp3|m4a|aac|wav|ogg|jpg|jpeg|png|webp|gif|avif)$");
            if (!directMedia) {
                ret.put("started", false); ret.put("error", "Chỉ hỗ trợ URL tệp media trực tiếp (video/nhạc/hình ảnh). Không tải trang HTML hoặc cache tạm."); call.resolve(ret); return;
            }
            Context context = getContext();
            DownloadManager manager = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            if (manager == null) throw new IllegalStateException("Android DownloadManager không khả dụng.");
            DownloadManager.Request request = new DownloadManager.Request(uri);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            String cookie = CookieManager.getInstance().getCookie(rawUrl);
            if (cookie != null && !cookie.isEmpty()) request.addRequestHeader("Cookie", cookie);
            String userAgent = System.getProperty("http.agent");
            if (userAgent != null && !userAgent.isEmpty()) request.addRequestHeader("User-Agent", userAgent);
            request.addRequestHeader("Referer", uri.getScheme() + "://" + uri.getAuthority() + "/");
            String safeName = requestedName.replaceAll("[^A-Za-z0-9._-]", "_");
            if (safeName.isEmpty()) safeName = "media-download" + path.substring(path.lastIndexOf('.'));
            request.setTitle(safeName);
            request.setDescription("Đang tải media về thư mục Download/ViLuongAI");
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "ViLuongAI/" + safeName);
            long downloadId = manager.enqueue(request);
            ret.put("started", true); ret.put("downloadId", downloadId); ret.put("fileName", safeName);
            call.resolve(ret);
        } catch (Exception error) {
            ret.put("started", false); ret.put("error", error.getMessage() != null ? error.getMessage() : "Không thể bắt đầu tải media.");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void saveBinaryFileToDevice(PluginCall call) {
        final String fileName = call.getString("fileName", "viluong_export_" + System.currentTimeMillis() + ".png");
        final String base64 = call.getString("base64", "");
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        if (base64 == null || base64.trim().isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("saved", false);
            ret.put("error", "Dữ liệu tệp trống.");
            call.resolve(ret);
            return;
        }
        BG_IO_EXECUTOR.execute(() -> {
            try {
                String cleanBase64 = base64.contains(",") ? base64.substring(base64.indexOf(",") + 1) : base64;
                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                Context ctx = getContext();
                String savedPath = "";

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ViLuongAI");
                    Uri uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try (OutputStream os = ctx.getContentResolver().openOutputStream(uri)) {
                            if (os != null) {
                                os.write(bytes);
                                os.flush();
                            }
                        }
                        savedPath = "Download/ViLuongAI/" + fileName;
                    }
                }
                if (savedPath.isEmpty()) {
                    File dir = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "ViLuongAI");
                    if (!dir.exists()) dir.mkdirs();
                    File outFile = new File(dir, fileName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    savedPath = outFile.getAbsolutePath();
                }

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("path", savedPath);
                call.resolve(ret);
            } catch (Exception e) {
                JSObject ret = new JSObject();
                ret.put("saved", false);
                ret.put("error", e.getMessage() != null ? e.getMessage() : "Không thể lưu tệp vào bộ nhớ máy.");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void openAppNotificationDetails(PluginCall call) {
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("opened", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void getCurrentGpsLocation(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermissionCallback");
            return;
        }
        resolveNativeLocation(call);
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            resolveNativeLocation(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("permissionDenied", true);
            ret.put("message", "Chưa cấp quyền Vị trí (GPS) trong cài đặt ứng dụng.");
            call.resolve(ret);
        }
    }

    @SuppressLint("MissingPermission")
    private void resolveNativeLocation(PluginCall call) {
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) {
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("message", "Không tìm thấy dịch vụ định vị trên máy.");
                call.resolve(ret);
                return;
            }

            Location best = null;
            for (String provider : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER}) {
                try {
                    if (lm.isProviderEnabled(provider)) {
                        Location loc = lm.getLastKnownLocation(provider);
                        if (loc != null && (best == null || loc.getTime() > best.getTime())) {
                            best = loc;
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            if (best != null && (System.currentTimeMillis() - best.getTime()) < 180000L) {
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("lat", best.getLatitude());
                ret.put("lon", best.getLongitude());
                ret.put("accuracy", best.getAccuracy());
                call.resolve(ret);
                return;
            }

            final boolean[] settled = new boolean[]{false};
            final Handler handler = new Handler(Looper.getMainLooper());
            final Location fallbackLoc = best;
            final LocationListener listener = new LocationListener() {
                @Override
                public void onLocationChanged(Location location) {
                    if (settled[0]) return;
                    settled[0] = true;
                    try {
                        lm.removeUpdates(this);
                    } catch (Exception ignored) {
                    }
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("lat", location.getLatitude());
                    ret.put("lon", location.getLongitude());
                    ret.put("accuracy", location.getAccuracy());
                    call.resolve(ret);
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {}

                @Override
                public void onProviderEnabled(String provider) {}

                @Override
                public void onProviderDisabled(String provider) {}
            };

            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 0, 0, listener, Looper.getMainLooper());
            }

            handler.postDelayed(() -> {
                if (settled[0]) return;
                settled[0] = true;
                try {
                    lm.removeUpdates(listener);
                } catch (Exception ignored) {
                }
                JSObject ret = new JSObject();
                if (fallbackLoc != null) {
                    ret.put("ok", true);
                    ret.put("lat", fallbackLoc.getLatitude());
                    ret.put("lon", fallbackLoc.getLongitude());
                    ret.put("accuracy", fallbackLoc.getAccuracy());
                } else {
                    ret.put("ok", false);
                    ret.put("message", "GPS chưa bắt được tín hiệu, anh kiểm tra Vị trí/Location đang bật nhé.");
                }
                call.resolve(ret);
            }, 6000);
        } catch (Exception ex) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("message", "Không thể đọc tọa độ GPS trên thiết bị.");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void isGpsEnabled(PluginCall call) {
        boolean enabled = false;
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm != null) {
                enabled = lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                    || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            }
        } catch (Exception ignored) {
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        boolean opened = false;
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            opened = true;
        } catch (Exception ignored) {
            opened = false;
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void openGoogleMapsDirections(PluginCall call) {
        Double originLat = call.getDouble("originLat");
        Double originLon = call.getDouble("originLon");
        String originQuery = call.getString("originQuery", "");
        Double destLat = call.getDouble("destLat");
        Double destLon = call.getDouble("destLon");
        String destQuery = call.getString("destQuery", "");
        String travelMode = call.getString("travelMode", "driving");
        String explicitUrl = call.getString("url", "");

        String urlMode = "driving";
        if ("bike".equals(travelMode) || "bicycling".equals(travelMode)) {
            urlMode = "bicycling";
        } else if ("foot".equals(travelMode) || "walking".equals(travelMode)) {
            urlMode = "walking";
        }

        String dirUrlStr = (explicitUrl != null && explicitUrl.startsWith("https://"))
            ? explicitUrl
            : null;
        if (dirUrlStr == null) {
            String target = (destLat != null && destLon != null)
                ? (destLat + "," + destLon)
                : Uri.encode(destQuery != null ? destQuery : "");
            String originPart = "";
            if (originLat != null && originLon != null) {
                originPart = "&origin=" + originLat + "," + originLon;
            } else if (originQuery != null && !originQuery.trim().isEmpty()) {
                originPart = "&origin=" + Uri.encode(originQuery.trim());
            }
            dirUrlStr = "https://www.google.com/maps/dir/?api=1"
                + originPart
                + "&destination=" + target
                + "&travelmode=" + urlMode;
        }

        boolean opened = false;
        Uri dirUri = Uri.parse(dirUrlStr);
        PackageManager pm = getContext().getPackageManager();
        try {
            Intent mapIntent = new Intent(Intent.ACTION_VIEW, dirUri);
            mapIntent.setPackage("com.google.android.apps.maps");
            mapIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (mapIntent.resolveActivity(pm) != null) {
                getContext().startActivity(mapIntent);
                opened = true;
            }
        } catch (Exception ignored) {
            opened = false;
        }

        if (!opened) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, dirUri);
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (viewIntent.resolveActivity(pm) != null) {
                    getContext().startActivity(viewIntent);
                    opened = true;
                }
            } catch (Exception ignored) {
                opened = false;
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("url", dirUrlStr);
        call.resolve(ret);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String rawUrl = call.getString("url", "").trim();
        boolean opened = false;
        if (rawUrl.startsWith("https://")) {
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(browserIntent);
                opened = true;
            } catch (Exception ignored) {
                opened = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    private void emitSpeechStateEvent(
        String stage,
        long sessionId,
        int code,
        String text,
        String message
    ) {
        emitSpeechStateEvent(stage, sessionId, code, text, message, false);
    }

    private void emitSpeechStateEvent(
        String stage,
        long sessionId,
        int code,
        String text,
        String message,
        boolean unavailable
    ) {
        try {
            JSObject data = new JSObject();
            data.put("stage", stage);
            data.put("sessionId", sessionId);
            data.put("timestamp", System.currentTimeMillis());
            data.put("code", code);
            if (unavailable) {
                data.put("unavailable", true);
            }
            if (text != null) {
                data.put("text", text);
            }
            if (message != null && !message.isEmpty()) {
                data.put("message", message);
            }
            notifyListeners("nativeSpeechState", data);
        } catch (Throwable ignored) {
        }
    }

    @PluginMethod
    public void startNativeSpeechRecognition(PluginCall call) {
        if (getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            emitSpeechStateEvent("permission", speechSessionSeq.get(), 0, "", "Đang xin quyền micro");
            requestPermissionForAlias("microphone", call, "speechMicPermissionCallback");
            return;
        }
        startNativeSpeechInternal(call);
    }

    @PermissionCallback
    private void speechMicPermissionCallback(PluginCall call) {
        boolean granted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
        emitPermissionsMayHaveChanged();
        emitSpeechStateEvent(
            "permission",
            speechSessionSeq.get(),
            granted ? 0 : SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS,
            "",
            granted ? "Đã cấp quyền micro" : "Người dùng từ chối quyền micro"
        );
        if (granted) {
            AiForegroundService.refreshAfterPermissionGrant(getContext());
            QuickAssistantTileService.requestTileSync(getContext());
            emitAssistantBackgroundStateChanged(getContext(), "speech_mic_permission_granted");
            startNativeSpeechInternal(call);
        } else {
            QuickAssistantTileService.requestTileSync(getContext());
            emitAssistantBackgroundStateChanged(getContext(), "speech_mic_permission_denied");
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("permissionDenied", true);
            ret.put("errorMessage", "Ứng dụng chưa được cấp quyền sử dụng Micro.");
            call.resolve(ret);
        }
    }

    private void startNativeSpeechInternal(PluginCall call) {
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            String unavailableMsg = "Thiết bị chưa cài hoặc chưa bật dịch vụ nhận diện giọng nói Google/Hệ thống.";
            long failedSid = speechSessionSeq.incrementAndGet();
            emitSpeechStateEvent("error", failedSid, SpeechRecognizer.ERROR_CLIENT, "", unavailableMsg, true);
            JSObject ret = new JSObject();
            ret.put("started", false);
            ret.put("unavailable", true);
            ret.put("sessionId", failedSid);
            ret.put("errorMessage", unavailableMsg);
            call.resolve(ret);
            return;
        }

        final long bridgeSid = speechSessionSeq.incrementAndGet();
        emitSpeechStateEvent("mic_started", bridgeSid, 0, "", "Đang mở Micro nhận diện giọng nói");
        AiForegroundService.setWakeListenerPaused(true);
        AudioCoordinator.getInstance(getContext()).startCommandRecognition(new AudioCoordinator.CommandSpeechCallback() {
            private String lastPartialText = "";
            private boolean finalOrErrorEmitted = false;

            private boolean isStaleSession() {
                return finalOrErrorEmitted || speechSessionSeq.get() != bridgeSid;
            }

            @Override
            public void onReady() {
                if (isStaleSession()) return;
                isSpeechActive = true;
                emitSpeechStateEvent("started", bridgeSid, 0, "", "Micro sẵn sàng lắng nghe");
            }

            @Override
            public void onAudioReceived() {
                if (isStaleSession()) return;
                emitSpeechStateEvent("audio_received", bridgeSid, 0, "", "Đã nhận tín hiệu âm thanh micro");
            }

            @Override
            public void onPartial(String text) {
                if (isStaleSession()) return;
                String safeText = text != null ? text : "";
                if (!safeText.trim().isEmpty()) {
                    lastPartialText = safeText.trim();
                }
                JSObject data = new JSObject();
                data.put("sessionId", bridgeSid);
                data.put("text", safeText);
                data.put("isFinal", false);
                data.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechResult", data);
                emitSpeechStateEvent("partial", bridgeSid, 0, safeText, "");
            }

            @Override
            public void onResult(String text) {
                if (isStaleSession()) return;
                finalOrErrorEmitted = true;
                isSpeechActive = false;
                AiForegroundService.syncWakePauseFromSavedState();
                String safeText = (text != null && !text.trim().isEmpty()) ? text.trim() : lastPartialText;
                JSObject data = new JSObject();
                data.put("sessionId", bridgeSid);
                data.put("text", safeText);
                data.put("isFinal", true);
                data.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechResult", data);
                emitSpeechStateEvent("final", bridgeSid, 0, safeText, "");
                JSObject endEvent = new JSObject();
                endEvent.put("sessionId", bridgeSid);
                endEvent.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechEnd", endEvent);
            }

            @Override
            public void onError(int errorCode) {
                if (isStaleSession()) return;
                boolean hasPartial = !lastPartialText.isEmpty();
                if (hasPartial && (errorCode == SpeechRecognizer.ERROR_NO_MATCH || errorCode == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)) {
                    onResult(lastPartialText);
                    return;
                }
                finalOrErrorEmitted = true;
                isSpeechActive = false;
                AiForegroundService.syncWakePauseFromSavedState();
                JSObject err = new JSObject();
                err.put("sessionId", bridgeSid);
                err.put("code", errorCode);
                err.put("timestamp", System.currentTimeMillis());
                notifyListeners("nativeSpeechError", err);
                emitSpeechStateEvent("error", bridgeSid, errorCode, "", "SpeechRecognizer error code " + errorCode);
            }

            @Override
            public void onEnded() {
                if (speechSessionSeq.get() == bridgeSid && !finalOrErrorEmitted) {
                    isSpeechActive = false;
                    AiForegroundService.syncWakePauseFromSavedState();
                    JSObject endEvent = new JSObject();
                    endEvent.put("sessionId", bridgeSid);
                    endEvent.put("timestamp", System.currentTimeMillis());
                    notifyListeners("nativeSpeechEnd", endEvent);
                }
            }
        }, bridgeSid);

        isSpeechActive = true;
        JSObject ret = new JSObject();
        ret.put("started", true);
        ret.put("sessionId", bridgeSid);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeSpeechRecognition(PluginCall call) {
        long requestedSessionId = call.getLong("sessionId", -1L);
        long currentSessionId = speechSessionSeq.get();

        // A delayed stop callback from an older JS recognizer must not cancel a newer session.
        if (requestedSessionId >= 0L && requestedSessionId != currentSessionId) {
            JSObject staleRet = new JSObject();
            staleRet.put("stopped", true);
            staleRet.put("staleSession", true);
            staleRet.put("sessionId", requestedSessionId);
            staleRet.put("activeSessionId", currentSessionId);
            call.resolve(staleRet);
            return;
        }

        long sid = speechSessionSeq.getAndIncrement();
        boolean wasActive = isSpeechActive;
        isSpeechActive = false;
        AudioCoordinator.getInstance(getContext()).stopCommandRecognition();
        AiForegroundService.syncWakePauseFromSavedState();
        if (wasActive) {
            emitSpeechStateEvent("stopped", sid, 0, "", "Đã dừng phiên nghe");
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        ret.put("sessionId", sid);
        call.resolve(ret);
    }

    private static final String API_VAULT_PREFS = "vl_secure_api_vault";
    private static final String API_VAULT_KEY = "api_slots_enc";
    private static final String ANDROID_KEY_ALIAS = "ViLuongApiVaultAesKey";

    private SecretKey getOrCreateVaultSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ANDROID_KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(ANDROID_KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            ANDROID_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    @PluginMethod
    public void saveSecureApiKeys(PluginCall call) {
        String payload = call.getString("payload", "");
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        boolean encrypted = false;
        try {
            SecretKey key = getOrCreateVaultSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] cipherBytes = cipher.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[1 + iv.length + cipherBytes.length];
            combined[0] = (byte) iv.length;
            System.arraycopy(iv, 0, combined, 1, iv.length);
            System.arraycopy(cipherBytes, 0, combined, 1 + iv.length, cipherBytes.length);
            String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
            prefs.edit().putString(API_VAULT_KEY, encoded).putBoolean("is_enc", true).apply();
            encrypted = true;
        } catch (Exception ignored) {
            prefs.edit().putString(API_VAULT_KEY, payload).putBoolean("is_enc", false).apply();
        }
        JSObject ret = new JSObject();
        ret.put("saved", true);
        ret.put("encrypted", encrypted);
        call.resolve(ret);
    }

    @PluginMethod
    public void loadSecureApiKeys(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(API_VAULT_KEY, "");
        boolean isEnc = prefs.getBoolean("is_enc", false);
        String resultPayload = "";
        if (raw != null && !raw.isEmpty()) {
            if (!isEnc) {
                resultPayload = raw;
            } else {
                try {
                    byte[] combined = Base64.decode(raw, Base64.NO_WRAP);
                    int ivLen = combined[0] & 0xFF;
                    byte[] iv = new byte[ivLen];
                    byte[] cipherBytes = new byte[combined.length - 1 - ivLen];
                    System.arraycopy(combined, 1, iv, 0, ivLen);
                    System.arraycopy(combined, 1 + ivLen, cipherBytes, 0, cipherBytes.length);
                    SecretKey key = getOrCreateVaultSecretKey();
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                    byte[] plain = cipher.doFinal(cipherBytes);
                    resultPayload = new String(plain, StandardCharsets.UTF_8);
                } catch (Exception ignored) {
                    resultPayload = "";
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("payload", resultPayload);
        ret.put("encrypted", isEnc);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearSecureApiKeys(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(API_VAULT_PREFS, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAddQuickSettingsTile(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            try {
                android.app.StatusBarManager sbm = getContext().getSystemService(android.app.StatusBarManager.class);
                if (sbm != null) {
                    android.graphics.drawable.Icon assistantIcon = android.graphics.drawable.Icon.createWithResource(
                        getContext(), android.R.drawable.ic_btn_speak_now
                    );
                    android.graphics.drawable.Icon notificationIcon = android.graphics.drawable.Icon.createWithResource(
                        getContext(), R.drawable.ic_tile_notification
                    );
                    String appName = getContext().getString(R.string.app_name);
                    ComponentName assistantTile = new ComponentName(getContext(), QuickAssistantTileService.class);
                    ComponentName notificationTile = new ComponentName(getContext(), NotificationReaderTileService.class);
                    sbm.requestAddTileService(
                        assistantTile, appName, assistantIcon, getContext().getMainExecutor(), assistantResult -> {
                            try {
                                sbm.requestAddTileService(
                                    notificationTile, appName, notificationIcon, getContext().getMainExecutor(), notificationResult -> {
                                        JSObject ret = new JSObject();
                                        ret.put("requested", true);
                                        ret.put("assistantResult", assistantResult);
                                        ret.put("notificationResult", notificationResult);
                                        ret.put("message", "Đã gửi yêu cầu thêm cả hai ô OK Trợ lý AI và Đọc thông báo. Nếu ROM không hiện hộp xác nhận thứ hai, mở Sửa Quick Settings và kéo cả hai ô vào khu vực đang dùng.");
                                        call.resolve(ret);
                                    }
                                );
                            } catch (Exception secondError) {
                                JSObject ret = new JSObject();
                                ret.put("requested", true);
                                ret.put("assistantResult", assistantResult);
                                ret.put("message", "Đã yêu cầu thêm OK Trợ lý AI. Vui lòng kéo thêm ô Đọc thông báo trong danh sách ô của ứng dụng.");
                                call.resolve(ret);
                            }
                        }
                    );
                    return;
                }
            } catch (Exception ignored) { }
        }
        JSObject ret = new JSObject();
        ret.put("requested", false);
        ret.put("message", "Kéo Quick Settings từ trên xuống, chọn Sửa và thêm cả OK Trợ lý AI cùng Đọc thông báo trong nhóm VĨ LƯƠNG Ai BUSINESS.");
        call.resolve(ret);
    }

    @PluginMethod
    public void replayLastNotificationTenTimes(PluginCall call) {
        String fallbackText = call.getString("fallbackText", "");
        NotificationReaderService.replayLastNotificationTenTimes(getContext(), fallbackText);
        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncNotificationTtsConfig(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = call.getBoolean("enabled", true);
        int rawVolume = call.getInt("volume", 90);
        int clampedVolume = Math.max(0, Math.min(100, rawVolume));
        String persona = call.getString("persona", "gentle_girl");
        Float speechRateObj = call.getFloat("speechRate");
        float speechRate = speechRateObj != null ? speechRateObj : 1.0f;
        boolean shareRateWithNotifications = call.getBoolean("shareSpeechRateWithNotifications", true);
        boolean readDuringDnd = call.getBoolean("readDuringDnd", false);
        String readMode = call.getString("readMode", "selected");

        float customPitch = prefs.getFloat(NotificationReaderService.KEY_TTS_CUSTOM_PITCH, 0f);
        if (call.getData().has("customPitch")) {
            Float pitchObj = call.getFloat("customPitch");
            customPitch = pitchObj != null ? pitchObj : 0f;
        }
        String nativeVoiceName = prefs.getString(NotificationReaderService.KEY_TTS_NATIVE_VOICE, "");
        if (call.getData().has("nativeVoiceName")) {
            String v = call.getString("nativeVoiceName", "");
            nativeVoiceName = v != null ? v : "";
        }
        String ttsEngine = prefs.getString(NotificationReaderService.KEY_TTS_ENGINE, "");
        if (call.getData().has("ttsEngine")) {
            String eng = call.getString("ttsEngine", "");
            ttsEngine = eng != null ? eng : "";
        }

        NotificationReaderService.saveTtsConfig(
            getContext(),
            enabled,
            clampedVolume,
            persona,
            speechRate,
            shareRateWithNotifications,
            readDuringDnd,
            readMode,
            customPitch,
            nativeVoiceName,
            ttsEngine
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("volume", clampedVolume);
        ret.put("dndActive", NotificationReaderService.isDeviceInDoNotDisturb(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getNotificationTtsConfig(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean hasSavedConfig = prefs.contains(NotificationReaderService.KEY_TTS_VOLUME);
        int volume = Math.max(0, Math.min(100, prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90)));
        boolean enabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
        String persona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
        float speechRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
        boolean shareRate = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
        boolean readDuringDnd = prefs.getBoolean(NotificationReaderService.KEY_READ_DURING_DND, false);
        String readMode = prefs.getString(NotificationReaderService.KEY_READ_MODE, "selected");
        float customPitch = prefs.getFloat(NotificationReaderService.KEY_TTS_CUSTOM_PITCH, 0f);
        String nativeVoiceName = prefs.getString(NotificationReaderService.KEY_TTS_NATIVE_VOICE, "");
        String ttsEngine = prefs.getString(NotificationReaderService.KEY_TTS_ENGINE, "");

        JSObject ret = new JSObject();
        ret.put("hasSavedConfig", hasSavedConfig);
        ret.put("volume", volume);
        ret.put("enabled", enabled);
        ret.put("persona", persona != null ? persona : "gentle_girl");
        ret.put("speechRate", speechRate);
        ret.put("shareSpeechRateWithNotifications", shareRate);
        ret.put("readDuringDnd", readDuringDnd);
        ret.put("readMode", readMode != null ? readMode : "selected");
        ret.put("customPitch", customPitch);
        ret.put("nativeVoiceName", nativeVoiceName != null ? nativeVoiceName : "");
        ret.put("ttsEngine", ttsEngine != null ? ttsEngine : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void getNativeTtsVoices(PluginCall call) {
        JSONObject snap = AudioCoordinator.getInstance(getContext()).getTtsVoiceCatalogSnapshot();
        JSObject ret = new JSObject();
        ret.put("ready", snap.optBoolean("ready", false));
        ret.put("currentEngine", snap.optString("currentEngine", ""));
        ret.put("preferredEngine", snap.optString("preferredEngine", ""));
        ret.put("activeVoiceName", snap.optString("activeVoiceName", ""));
        ret.put("selectedVoiceName", snap.optString("selectedVoiceName", ""));
        ret.put("customPitch", snap.optDouble("customPitch", 0.0));
        ret.put("effectivePitch", snap.optDouble("effectivePitch", 1.0));
        ret.put("effectiveRate", snap.optDouble("effectiveRate", 1.0));

        JSArray engines = new JSArray();
        JSONArray rawEngines = snap.optJSONArray("engines");
        if (rawEngines != null) {
            for (int i = 0; i < rawEngines.length(); i++) {
                JSONObject e = rawEngines.optJSONObject(i);
                if (e == null) continue;
                JSObject jsE = new JSObject();
                jsE.put("name", e.optString("name", ""));
                jsE.put("label", e.optString("label", ""));
                engines.put(jsE);
            }
        }
        ret.put("engines", engines);

        JSArray voices = new JSArray();
        JSONArray rawVoices = snap.optJSONArray("voices");
        if (rawVoices != null) {
            for (int i = 0; i < rawVoices.length(); i++) {
                JSONObject v = rawVoices.optJSONObject(i);
                if (v == null) continue;
                JSObject jsV = new JSObject();
                jsV.put("name", v.optString("name", ""));
                jsV.put("locale", v.optString("locale", ""));
                jsV.put("quality", v.optInt("quality", 0));
                jsV.put("networkRequired", v.optBoolean("networkRequired", false));
                jsV.put("isVietnamese", v.optBoolean("isVietnamese", false));
                voices.put(jsV);
            }
        }
        ret.put("voices", voices);
        call.resolve(ret);
    }

    @PluginMethod
    public void setNativeTtsVoiceConfig(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
        boolean enabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
        int volume = Math.max(0, Math.min(100, prefs.getInt(NotificationReaderService.KEY_TTS_VOLUME, 90)));
        String persona = prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
        float speechRate = prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
        boolean shareRate = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
        boolean readDuringDnd = prefs.getBoolean(NotificationReaderService.KEY_READ_DURING_DND, false);
        String readMode = prefs.getString(NotificationReaderService.KEY_READ_MODE, "selected");

        float customPitch = prefs.getFloat(NotificationReaderService.KEY_TTS_CUSTOM_PITCH, 0f);
        if (call.getData().has("customPitch")) {
            Float pitchObj = call.getFloat("customPitch");
            customPitch = pitchObj != null ? pitchObj : 0f;
        }
        String nativeVoiceName = prefs.getString(NotificationReaderService.KEY_TTS_NATIVE_VOICE, "");
        if (call.getData().has("nativeVoiceName")) {
            String v = call.getString("nativeVoiceName", "");
            nativeVoiceName = v != null ? v : "";
        }
        String ttsEngine = prefs.getString(NotificationReaderService.KEY_TTS_ENGINE, "");
        if (call.getData().has("ttsEngine")) {
            String eng = call.getString("ttsEngine", "");
            ttsEngine = eng != null ? eng : "";
        }

        NotificationReaderService.saveTtsConfig(
            getContext(),
            enabled,
            volume,
            persona,
            speechRate,
            shareRate,
            readDuringDnd,
            readMode,
            customPitch,
            nativeVoiceName,
            ttsEngine
        );
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("customPitch", customPitch);
        ret.put("nativeVoiceName", nativeVoiceName);
        ret.put("ttsEngine", ttsEngine);
        call.resolve(ret);
    }

    @PluginMethod
    public void getRecentNativeNotifications(PluginCall call) {
        List<org.json.JSONObject> stored = NotificationReaderService.getStoredRecentNotifications(getContext());
        JSArray arr = new JSArray();
        for (org.json.JSONObject item : stored) {
            try {
                JSObject jsItem = new JSObject();
                jsItem.put("uniqueKey", item.optString("uniqueKey", ""));
                jsItem.put("notifId", item.optInt("notifId", 0));
                jsItem.put("postTime", item.optLong("postTime", 0L));
                jsItem.put("packageName", item.optString("packageName", ""));
                jsItem.put("appName", item.optString("appName", ""));
                jsItem.put("sender", item.optString("sender", ""));
                jsItem.put("message", item.optString("message", ""));
                jsItem.put("logLine", item.optString("logLine", ""));
                jsItem.put("timestamp", item.optLong("timestamp", 0L));
                arr.put(jsItem);
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("items", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void speakNativeTts(PluginCall call) {
        String text = call.getString("text", "");
        boolean interruptCurrent = call.getBoolean("interrupt", true);
        String token = call.getString("token", "");
        Integer volumeObj = call.getInt("volume");
        String persona = call.getString("persona", null);
        Float speechRateObj = call.getFloat("speechRate");
        Float customPitchObj = call.getData().has("customPitch") ? call.getFloat("customPitch") : null;
        String nativeVoiceNameObj = call.getData().has("nativeVoiceName") ? call.getString("nativeVoiceName", "") : null;
        String ttsEngineObj = call.getData().has("ttsEngine") ? call.getString("ttsEngine", "") : null;

        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        if (volumeObj != null || persona != null || speechRateObj != null || customPitchObj != null || nativeVoiceNameObj != null || ttsEngineObj != null) {
            SharedPreferences prefs = getContext().getSharedPreferences(NotificationReaderService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean enabled = prefs.getBoolean(NotificationReaderService.KEY_TTS_ENABLED, true);
            int targetVol = volumeObj != null
                ? Math.max(0, Math.min(100, volumeObj))
                : coordinator.getConfiguredVolumePercent();
            String targetPersona = persona != null
                ? persona
                : prefs.getString(NotificationReaderService.KEY_TTS_PERSONA, "gentle_girl");
            float targetRate = speechRateObj != null
                ? speechRateObj
                : prefs.getFloat(NotificationReaderService.KEY_TTS_SPEECH_RATE, 1.0f);
            boolean shareRate = prefs.getBoolean(NotificationReaderService.KEY_TTS_SHARE_RATE_NOTIF, true);
            boolean readDuringDnd = prefs.getBoolean(NotificationReaderService.KEY_READ_DURING_DND, false);
            String readMode = prefs.getString(NotificationReaderService.KEY_READ_MODE, "selected");
            float targetPitch = customPitchObj != null
                ? customPitchObj
                : prefs.getFloat(NotificationReaderService.KEY_TTS_CUSTOM_PITCH, 0f);
            String targetVoice = nativeVoiceNameObj != null
                ? nativeVoiceNameObj
                : prefs.getString(NotificationReaderService.KEY_TTS_NATIVE_VOICE, "");
            String targetEngine = ttsEngineObj != null
                ? ttsEngineObj
                : prefs.getString(NotificationReaderService.KEY_TTS_ENGINE, "");
            NotificationReaderService.saveTtsConfig(
                getContext(),
                enabled,
                targetVol,
                targetPersona,
                targetRate,
                shareRate,
                readDuringDnd,
                readMode,
                targetPitch,
                targetVoice,
                targetEngine
            );
        }

        String trimmed = text != null ? text.trim() : "";
        if (!trimmed.isEmpty()) {
            coordinator.enqueueAssistantSpeech(trimmed, interruptCurrent, token, null);
        }
        JSObject ret = new JSObject();
        ret.put("spoken", !trimmed.isEmpty());
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNativeSpeech(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopAllTts();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopNotificationSpeechOnly(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopNotificationTtsOnly();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopAssistantSpeechOnly(PluginCall call) {
        AudioCoordinator.getInstance(getContext()).stopAssistantTtsOnly();
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setNotificationPlaybackPaused(PluginCall call) {
        boolean paused = call.getBoolean("paused", false);
        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        if (paused) {
            coordinator.pauseNotificationTts();
        } else {
            coordinator.resumeNotificationTts();
        }
        JSObject ret = new JSObject();
        ret.put("paused", paused);
        call.resolve(ret);
    }

    @PluginMethod
    public void setJsTtsSpeaking(PluginCall call) {
        boolean speaking = call.getBoolean("speaking", false);
        AudioCoordinator.getInstance(getContext()).setJsTtsSpeaking(speaking);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAudioCoordinatorState(PluginCall call) {
        AudioCoordinator coordinator = AudioCoordinator.getInstance(getContext());
        JSObject ret = new JSObject();
        ret.put("audioState", coordinator.getAudioState().name());
        ret.put("micMode", coordinator.getMicMode().name());
        ret.put("commandMicBusy", coordinator.isCommandMicBusy());
        ret.put("nativeTtsSpeaking", coordinator.isNativeTtsSpeaking());
        ret.put("jsTtsSpeaking", coordinator.isJsTtsSpeaking());
        ret.put("ttsReady", coordinator.isTtsReady());
        ret.put("lastTtsError", coordinator.getLastTtsError());
        ret.put("notificationQueueSize", coordinator.getNotificationQueueSize());
        ret.put("assistantQueueSize", coordinator.getAssistantQueueSize());
        ret.put("notificationListenerConnected", NotificationReaderService.isListenerConnected());
        call.resolve(ret);
    }

    private static class YouTubeSearchOutcome {
        final JSArray items = new JSArray();
        String errorMsg = "";
    }

    private static YouTubeSearchOutcome fetchYouTubeSearchResultsInternal(String query, int limit) {
        YouTubeSearchOutcome out = new YouTubeSearchOutcome();
        HttpURLConnection conn = null;
        try {
            String encoded = URLEncoder.encode(query, "UTF-8");
            URL url = new URL("https://www.youtube.com/results?search_query=" + encoded + "&sp=EgIQAQ%253D%253D");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(6500);
            conn.setReadTimeout(7500);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
            );
            conn.setRequestProperty("Accept-Language", "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7");

            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                StringBuilder sb = new StringBuilder();
                try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    int maxChars = 900_000;
                    while ((line = br.readLine()) != null && sb.length() < maxChars) {
                        sb.append(line).append('\n');
                    }
                }
                JSArray parsed = parseYouTubeSearchHtmlStatic(sb.toString(), limit);
                for (int i = 0; i < parsed.length(); i++) {
                    out.items.put(parsed.opt(i));
                }
                if (out.items.length() == 0) {
                    out.errorMsg = "Không trích xuất được videoId từ kết quả tìm kiếm YouTube.";
                }
            } else {
                out.errorMsg = "YouTube trả về mã HTTP " + code;
            }
        } catch (Exception e) {
            out.errorMsg = "Không kết nối được YouTube từ thiết bị: " + (e.getMessage() != null ? e.getMessage() : "timeout");
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {
                }
            }
        }
        return out;
    }

    @PluginMethod
    public void resolveYouTubeTrack(PluginCall call) {
        final String query = call.getString("query", "").trim();
        final int limit = Math.max(1, Math.min(8, call.getInt("limit", 5)));
        if (query.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("items", new JSArray());
            ret.put("error", "Thiếu tên bài hát hoặc video để tìm trên YouTube.");
            call.resolve(ret);
            return;
        }

        BG_IO_EXECUTOR.execute(() -> {
            YouTubeSearchOutcome res = fetchYouTubeSearchResultsInternal(query, limit);
            JSObject ret = new JSObject();
            ret.put("ok", res.items.length() > 0);
            ret.put("items", res.items);
            if (!res.errorMsg.isEmpty()) {
                ret.put("error", res.errorMsg);
            }
            call.resolve(ret);
        });
    }

    private static boolean isSafePublicHttpTarget(String rawUrl) {
        if (rawUrl == null) return false;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > 2048) return false;
        try {
            URL parsed = new URL(trimmed);
            String protocol = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase(Locale.ROOT) : "";
            if (!"https".equals(protocol) && !"http".equals(protocol)) return false;
            String host = parsed.getHost() != null ? parsed.getHost().toLowerCase(Locale.ROOT).trim() : "";
            if (host.isEmpty() || "localhost".equals(host) || host.endsWith(".local") || host.endsWith(".internal")) {
                return false;
            }
            InetAddress[] addrs = InetAddress.getAllByName(host);
            if (addrs == null || addrs.length == 0) return false;
            for (InetAddress addr : addrs) {
                if (addr.isAnyLocalAddress()
                    || addr.isLoopbackAddress()
                    || addr.isLinkLocalAddress()
                    || addr.isSiteLocalAddress()
                    || addr.isMulticastAddress()) {
                    return false;
                }
                byte[] raw = addr.getAddress();
                if (raw != null && raw.length == 4) {
                    int b0 = raw[0] & 0xFF;
                    int b1 = raw[1] & 0xFF;
                    if (b0 == 0 || b0 == 10 || b0 == 127) return false;
                    if (b0 == 169 && b1 == 254) return false;
                    if (b0 == 172 && b1 >= 16 && b1 <= 31) return false;
                    if (b0 == 192 && b1 == 168) return false;
                    if (b0 == 100 && b1 >= 64 && b1 <= 127) return false;
                }
            }
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void fetchPublicWebUrl(PluginCall call) {
        final String rawUrl = call.getString("url", "").trim();
        final int timeoutMs = Math.max(3000, Math.min(12000, call.getInt("timeoutMs", 8000)));
        if (rawUrl.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("status", 0);
            ret.put("finalUrl", "");
            ret.put("contentType", "");
            ret.put("body", "");
            ret.put("error", "Thiếu URL cần tải.");
            call.resolve(ret);
            return;
        }

        BG_IO_EXECUTOR.execute(() -> {
            HttpURLConnection conn = null;
            String currentUrl = rawUrl;
            int status = 0;
            String contentType = "";
            String body = "";
            String errorMsg = "";
            try {
                for (int hop = 0; hop < 4; hop++) {
                    if (!isSafePublicHttpTarget(currentUrl)) {
                        errorMsg = "URL không hợp lệ hoặc không thuộc mạng công khai.";
                        break;
                    }
                    URL u = new URL(currentUrl);
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(timeoutMs);
                    conn.setReadTimeout(timeoutMs);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                    );
                    conn.setRequestProperty(
                        "Accept",
                        "application/json, application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8"
                    );
                    conn.setRequestProperty("Accept-Language", "vi-VN,vi;q=0.9,en;q=0.7");

                    status = conn.getResponseCode();
                    if (status >= 300 && status < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.trim().isEmpty()) {
                            errorMsg = "Chuyển hướng không hợp lệ.";
                            break;
                        }
                        URL next = new URL(u, loc.trim());
                        currentUrl = next.toString();
                        continue;
                    }

                    contentType = conn.getContentType() != null ? conn.getContentType() : "";
                    InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    if (stream != null) {
                        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        int maxBytes = 512 * 1024;
                        int totalRead = 0;
                        int n;
                        while (totalRead < maxBytes && (n = stream.read(chunk, 0, Math.min(chunk.length, maxBytes - totalRead))) != -1) {
                            buffer.write(chunk, 0, n);
                            totalRead += n;
                        }
                        try {
                            stream.close();
                        } catch (Exception ignored) {
                        }
                        body = new String(buffer.toByteArray(), StandardCharsets.UTF_8);
                    }
                    break;
                }
            } catch (Exception e) {
                errorMsg = e.getMessage() != null ? e.getMessage() : "Không thể tải trang web công khai.";
            } finally {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
            }

            boolean ok = errorMsg.isEmpty() && status >= 200 && status < 400 && !body.isEmpty();
            JSObject ret = new JSObject();
            ret.put("ok", ok);
            ret.put("status", status);
            ret.put("finalUrl", currentUrl);
            ret.put("contentType", contentType);
            ret.put("body", body);
            if (!errorMsg.isEmpty()) {
                ret.put("error", errorMsg);
            } else if (!ok && status >= 400) {
                ret.put("error", "Nguồn phản hồi HTTP " + status);
            }
            call.resolve(ret);
        });
    }

    private static JSArray parseYouTubeSearchHtmlStatic(String html, int limit) {
        JSArray out = new JSArray();
        if (html == null || html.isEmpty()) return out;
        Set<String> seenIds = new HashSet<>();

        try {
            String[] markers = new String[]{"var ytInitialData = ", "window[\"ytInitialData\"] = "};
            String jsonStr = null;
            for (String marker : markers) {
                int idx = html.indexOf(marker);
                if (idx >= 0) {
                    int start = html.indexOf('{', idx + marker.length());
                    if (start >= 0) {
                        int end = findBalancedJsonEnd(html, start);
                        if (end > start) {
                            jsonStr = html.substring(start, end + 1);
                            break;
                        }
                    }
                }
            }
            if (jsonStr != null) {
                JSONObject root = new JSONObject(jsonStr);
                collectVideoRenderersFromJson(root, out, seenIds, limit);
            }
        } catch (Exception ignored) {
        }

        if (out.length() == 0) {
            try {
                Pattern p = Pattern.compile("\"videoRenderer\":\\{\"videoId\":\"([a-zA-Z0-9_-]{11})\".*?\"title\":\\{\"runs\":\\[\\{\"text\":\"((?:\\\\.|[^\"\\\\])*)\"");
                Matcher m = p.matcher(html);
                while (m.find() && out.length() < limit) {
                    String vid = m.group(1);
                    String rawTitle = m.group(2);
                    if (vid == null || seenIds.contains(vid)) continue;
                    seenIds.add(vid);
                    String cleanTitle = rawTitle != null
                        ? rawTitle.replace("\\\"", "\"").replace("\\u0026", "&").replace("\\\\", "\\")
                        : vid;
                    JSObject item = new JSObject();
                    item.put("videoId", vid);
                    item.put("title", cleanTitle);
                    item.put("artist", "YouTube");
                    item.put("thumbnailUrl", "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg");
                    item.put("externalUrl", "https://www.youtube.com/watch?v=" + vid);
                    out.put(item);
                }
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static int findBalancedJsonEnd(String src, int openIdx) {
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        int len = src.length();
        for (int i = openIdx; i < len; i++) {
            char c = src.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (inString) {
                if (c == '\\') escaped = true;
                else if (c == '"') inString = false;
                continue;
            }
            if (c == '"') {
                inString = true;
            } else if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) return i;
            }
        }
        return -1;
    }

    private static void collectVideoRenderersFromJson(Object node, JSArray out, Set<String> seenIds, int limit) {
        if (node == null || out.length() >= limit) return;
        if (node instanceof JSONObject) {
            JSONObject obj = (JSONObject) node;
            JSONObject vr = obj.optJSONObject("videoRenderer");
            if (vr != null) {
                String videoId = vr.optString("videoId", "").trim();
                if (videoId.length() == 11 && !seenIds.contains(videoId)) {
                    String title = "";
                    JSONObject titleObj = vr.optJSONObject("title");
                    if (titleObj != null) {
                        JSONArray runs = titleObj.optJSONArray("runs");
                        if (runs != null && runs.length() > 0) {
                            title = runs.optJSONObject(0) != null ? runs.optJSONObject(0).optString("text", "") : "";
                        }
                        if (title.isEmpty()) {
                            title = titleObj.optString("simpleText", "");
                        }
                    }
                    String channel = "YouTube";
                    JSONObject ownerObj = vr.optJSONObject("ownerText");
                    if (ownerObj != null) {
                        JSONArray runs = ownerObj.optJSONArray("runs");
                        if (runs != null && runs.length() > 0 && runs.optJSONObject(0) != null) {
                            channel = runs.optJSONObject(0).optString("text", "YouTube");
                        }
                    }
                    String thumbUrl = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
                    JSONObject thumbObj = vr.optJSONObject("thumbnail");
                    if (thumbObj != null) {
                        JSONArray thumbs = thumbObj.optJSONArray("thumbnails");
                        if (thumbs != null && thumbs.length() > 0) {
                            JSONObject lastThumb = thumbs.optJSONObject(thumbs.length() - 1);
                            if (lastThumb != null && !lastThumb.optString("url", "").isEmpty()) {
                                thumbUrl = lastThumb.optString("url");
                            }
                        }
                    }
                    seenIds.add(videoId);
                    JSObject item = new JSObject();
                    item.put("videoId", videoId);
                    item.put("title", title.isEmpty() ? videoId : title);
                    item.put("artist", channel);
                    item.put("thumbnailUrl", thumbUrl);
                    item.put("externalUrl", "https://www.youtube.com/watch?v=" + videoId);
                    out.put(item);
                }
            }
            JSONArray names = obj.names();
            if (names != null) {
                for (int i = 0; i < names.length() && out.length() < limit; i++) {
                    String key = names.optString(i);
                    collectVideoRenderersFromJson(obj.opt(key), out, seenIds, limit);
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length() && out.length() < limit; i++) {
                collectVideoRenderersFromJson(arr.opt(i), out, seenIds, limit);
            }
        }
    }

    public static class MusicLaunchResult {
        public final boolean opened;
        public final String title;
        public final String method;
        public final boolean pendingUnlock;

        public MusicLaunchResult(boolean opened, String title, String method) {
            this(opened, title, method, false);
        }

        public MusicLaunchResult(boolean opened, String title, String method, boolean pendingUnlock) {
            this.opened = opened;
            this.title = title != null ? title : "";
            this.method = method != null ? method : "none";
            this.pendingUnlock = pendingUnlock;
        }
    }

    private static boolean tryLaunchMediaPlayFromSearch(Context ctx, PackageManager pm, String pkg, String query) {
        if (ctx == null || pm == null || pkg == null || pkg.isEmpty()) return false;
        try {
            Intent intent = new Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
            intent.setPackage(pkg);
            intent.putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*");
            intent.putExtra(SearchManager.QUERY, query);
            intent.putExtra("query", query);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (intent.resolveActivity(pm) != null) {
                ctx.startActivity(intent);
                return true;
            }
        } catch (ActivityNotFoundException error) {
            Log.w("ViLuongMedia", "ActivityNotFoundException ACTION_MEDIA_PLAY_FROM_SEARCH package=" + pkg + ", locked=" + isKeyguardLocked(ctx), error);
        } catch (SecurityException error) {
            Log.w("ViLuongMedia", "SecurityException ACTION_MEDIA_PLAY_FROM_SEARCH package=" + pkg + ", locked=" + isKeyguardLocked(ctx), error);
        } catch (Exception error) {
            Log.w("ViLuongMedia", "Media search launch failed package=" + pkg + ", locked=" + isKeyguardLocked(ctx), error);
        }
        return false;
    }

    private static boolean isKeyguardLocked(Context ctx) {
        try {
            KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Exception error) {
            Log.w("ViLuongMedia", "Could not read keyguard state", error);
            return false;
        }
    }

    private static MusicLaunchResult queueYouTubeUntilUnlock(Context ctx, String videoId, String query, String fallbackUrl) {
        String safeQuery = query != null ? query.trim() : "";
        String safeVideoId = videoId != null ? videoId.trim() : "";
        String safeUrl = fallbackUrl != null ? fallbackUrl.trim() : "";
        ctx.getSharedPreferences(PENDING_MEDIA_PREFS, Context.MODE_PRIVATE).edit()
            .putString(PENDING_MEDIA_QUERY, safeQuery)
            .putString(PENDING_MEDIA_VIDEO_ID, safeVideoId)
            .putString(PENDING_MEDIA_URL, safeUrl)
            .putLong("saved_at", System.currentTimeMillis())
            .apply();
        Log.i("ViLuongMedia", "YouTube launch deferred: isKeyguardLocked=true, targetPackage=com.google.android.youtube, query=" + safeQuery);
        try {
            AudioCoordinator.getInstance(ctx).enqueueAssistantSpeech(
                "Vui lòng mở khóa điện thoại để phát nhạc YouTube. Em đã lưu lệnh và sẽ thử phát khi ứng dụng hoạt động trở lại sau khi mở khóa.",
                true
            );
        } catch (Exception error) {
            Log.w("ViLuongMedia", "Could not announce deferred YouTube launch", error);
        }
        return new MusicLaunchResult(true, safeQuery, "pending_unlock", true);
    }

    public static void launchPendingYouTubeMediaIfUnlocked(Activity activity) {
        if (activity == null || isKeyguardLocked(activity)) return;
        android.content.SharedPreferences prefs = activity.getSharedPreferences(PENDING_MEDIA_PREFS, Context.MODE_PRIVATE);
        String query = prefs.getString(PENDING_MEDIA_QUERY, "");
        String videoId = prefs.getString(PENDING_MEDIA_VIDEO_ID, "");
        String url = prefs.getString(PENDING_MEDIA_URL, "");
        if ((query == null || query.trim().isEmpty()) && (videoId == null || videoId.trim().isEmpty())) return;
        // Clear first to avoid duplicate launches if onResume fires more than once.
        prefs.edit().remove(PENDING_MEDIA_QUERY).remove(PENDING_MEDIA_VIDEO_ID).remove(PENDING_MEDIA_URL).remove("saved_at").apply();
        MusicLaunchResult result = launchYouTubeMediaInternal(activity, videoId, query, url);
        Log.i("ViLuongMedia", "Deferred YouTube launch after unlock: opened=" + result.opened + ", method=" + result.method);
    }

    public static MusicLaunchResult launchYouTubeMediaInternal(
        Context ctx,
        String videoId,
        String query,
        String fallbackUrl
    ) {
        if (ctx == null) return new MusicLaunchResult(false, query, "none");
        PackageManager pm = ctx.getPackageManager();
        String safeVid = videoId != null ? videoId.trim() : "";
        String safeQuery = query != null ? query.trim() : "";
        String safeFallback = fallbackUrl != null ? fallbackUrl.trim() : "";
        if (isKeyguardLocked(ctx)) {
            return queueYouTubeUntilUnlock(ctx, safeVid, safeQuery, safeFallback);
        }
        boolean opened = false;
        String method = "none";

        if (!safeVid.isEmpty()) {
            try {
                Intent appIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:" + safeVid));
                appIntent.setPackage("com.google.android.youtube");
                appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (appIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(appIntent);
                    opened = true;
                    method = "youtube_app_video";
                }
            } catch (ActivityNotFoundException error) {
                Log.w("ViLuongMedia", "ActivityNotFoundException opening YouTube package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            } catch (SecurityException error) {
                Log.w("ViLuongMedia", "SecurityException opening YouTube package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            } catch (Exception error) {
                Log.w("ViLuongMedia", "YouTube launch failed package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            }
            if (!opened) {
                try {
                    Intent webIntent = new Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse("https://www.youtube.com/watch?v=" + safeVid)
                    );
                    webIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(webIntent);
                    opened = true;
                    method = "youtube_web_video";
                } catch (ActivityNotFoundException error) {
                    Log.w("ViLuongMedia", "ActivityNotFoundException opening YouTube web video package=browser, locked=" + isKeyguardLocked(ctx), error);
                } catch (SecurityException error) {
                    Log.w("ViLuongMedia", "SecurityException opening YouTube web video package=browser, locked=" + isKeyguardLocked(ctx), error);
                } catch (Exception error) {
                    Log.w("ViLuongMedia", "YouTube web video fallback failed package=browser, locked=" + isKeyguardLocked(ctx), error);
                }
            }
        }

        if (!opened && !safeQuery.isEmpty()) {
            try {
                Intent ytSearchIntent = new Intent(Intent.ACTION_SEARCH);
                ytSearchIntent.setPackage("com.google.android.youtube");
                ytSearchIntent.putExtra("query", safeQuery);
                ytSearchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (ytSearchIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(ytSearchIntent);
                    opened = true;
                    method = "youtube_app_search";
                }
            } catch (ActivityNotFoundException error) {
                Log.w("ViLuongMedia", "ActivityNotFoundException opening YouTube package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            } catch (SecurityException error) {
                Log.w("ViLuongMedia", "SecurityException opening YouTube package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            } catch (Exception error) {
                Log.w("ViLuongMedia", "YouTube launch failed package=com.google.android.youtube, locked=" + isKeyguardLocked(ctx), error);
            }
        }

        if (!opened) {
            String targetUrl = !safeFallback.isEmpty()
                ? safeFallback
                : ("https://www.youtube.com/results?search_query=" + Uri.encode(safeQuery));
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(browserIntent);
                opened = true;
                method = "browser_search";
            } catch (ActivityNotFoundException error) {
                Log.w("ViLuongMedia", "ActivityNotFoundException opening URL package=browser, locked=" + isKeyguardLocked(ctx), error);
            } catch (SecurityException error) {
                Log.w("ViLuongMedia", "SecurityException opening URL package=browser, locked=" + isKeyguardLocked(ctx), error);
            } catch (Exception error) {
                Log.w("ViLuongMedia", "Browser search fallback failed package=browser, locked=" + isKeyguardLocked(ctx), error);
            }
        }
        return new MusicLaunchResult(opened, safeQuery, method);
    }

    public static MusicLaunchResult launchMusicPlaybackNative(Context ctx, String rawQuery) {
        if (ctx == null) return new MusicLaunchResult(false, "", "none");
        PackageManager pm = ctx.getPackageManager();
        String norm = normalizeLookupText(rawQuery);

        String targetAppHint = "";
        if (norm.contains("spotify")) targetAppHint = "com.spotify.music";
        else if (norm.contains("zing") || norm.contains("zing mp3")) targetAppHint = "com.zing.mp3";
        else if (norm.contains("nhaccuatui") || norm.contains("nhac cua tui")) targetAppHint = "ht.nct";
        else if (norm.contains("youtube music") || norm.contains("yt music")) targetAppHint = "com.google.android.apps.youtube.music";

        String cleanedQuery = rawQuery != null ? rawQuery.trim() : "";
        cleanedQuery = cleanedQuery
            .replaceFirst("(?i)^(?:hãy\\s+)?(?:mở|nghe|phát|bật|tìm)\\s*(?:giúp\\s+tôi\\s+|cho\\s+tôi\\s+)?(?:bài\\s+hát|ca\\s+khúc|bài|nhạc|video|clip)?\\s*", "")
            .replaceAll("(?i)\\b(?:trên\\s+(?:youtube\\s+music|youtube|spotify|zing\\s+mp3|zing|nhaccuatui)|giúp\\s+tôi|cho\\s+tôi|nhé|nha)\\b", "")
            .replaceAll("\\s+", " ")
            .trim();
        if (cleanedQuery.isEmpty()) {
            cleanedQuery = "nhạc việt nhẹ nhàng";
        }

        boolean youtubeTarget = targetAppHint.isEmpty()
            || "com.google.android.youtube".equals(targetAppHint)
            || "com.google.android.apps.youtube.music".equals(targetAppHint);
        if (youtubeTarget && isKeyguardLocked(ctx)) {
            return queueYouTubeUntilUnlock(ctx, "", cleanedQuery, "");
        }

        if (!targetAppHint.isEmpty()) {
            if (tryLaunchMediaPlayFromSearch(ctx, pm, targetAppHint, cleanedQuery)) {
                return new MusicLaunchResult(true, cleanedQuery, "media_play_search:" + targetAppHint);
            }
            if ("com.spotify.music".equals(targetAppHint)) {
                try {
                    Intent spIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("spotify:search:" + Uri.encode(cleanedQuery)));
                    spIntent.setPackage("com.spotify.music");
                    spIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (spIntent.resolveActivity(pm) != null) {
                        ctx.startActivity(spIntent);
                        return new MusicLaunchResult(true, cleanedQuery, "spotify_uri");
                    }
                } catch (Exception ignored) {
                }
            }
            try {
                Intent appLaunch = pm.getLaunchIntentForPackage(targetAppHint);
                if (appLaunch != null) {
                    appLaunch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(appLaunch);
                    return new MusicLaunchResult(true, cleanedQuery, "app_launch:" + targetAppHint);
                }
            } catch (Exception ignored) {
            }
        }

        String resolvedVideoId = "";
        String resolvedTitle = cleanedQuery;
        try {
            YouTubeSearchOutcome yt = fetchYouTubeSearchResultsInternal(cleanedQuery, 1);
            if (yt.items.length() > 0) {
                JSONObject first = yt.items.optJSONObject(0);
                if (first != null) {
                    resolvedVideoId = first.optString("videoId", "");
                    String t = first.optString("title", "");
                    if (!t.isEmpty()) resolvedTitle = t;
                }
            }
        } catch (Exception ignored) {
        }

        if (!resolvedVideoId.isEmpty()) {
            MusicLaunchResult ytRes = launchYouTubeMediaInternal(ctx, resolvedVideoId, resolvedTitle, "");
            if (ytRes.opened) {
                return new MusicLaunchResult(true, resolvedTitle, ytRes.method);
            }
        }

        String[] fallbackApps = new String[]{
            "com.google.android.apps.youtube.music",
            "com.spotify.music",
            "com.zing.mp3",
            "ht.nct"
        };
        for (String pkg : fallbackApps) {
            if (tryLaunchMediaPlayFromSearch(ctx, pm, pkg, cleanedQuery)) {
                return new MusicLaunchResult(true, cleanedQuery, "media_play_search:" + pkg);
            }
        }

        return launchYouTubeMediaInternal(ctx, "", cleanedQuery, "");
    }

    @PluginMethod
    public void openYouTubeMedia(PluginCall call) {
        String videoId = call.getString("videoId", "").trim();
        String query = call.getString("query", "").trim();
        String fallbackUrl = call.getString("url", "").trim();
        MusicLaunchResult res = launchYouTubeMediaInternal(getContext(), videoId, query, fallbackUrl);
        JSObject ret = new JSObject();
        ret.put("opened", res.opened);
        ret.put("pendingUnlock", res.pendingUnlock);
        ret.put("method", res.method);
        call.resolve(ret);
    }

    private boolean isRoleAssistantHeldInternal() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleHeld(RoleManager.ROLE_ASSISTANT)) {
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        return false;
    }

    private String readSecureSettingSafe(String key) {
        try {
            String val = Settings.Secure.getString(getContext().getContentResolver(), key);
            return val != null ? val : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private boolean isDefaultAssistantHeldInternal() {
        if (isRoleAssistantHeldInternal()) {
            return true;
        }
        String pkg = getContext().getPackageName();
        String assistant = readSecureSettingSafe("assistant");
        String voiceInteraction = readSecureSettingSafe("voice_interaction_service");
        return assistant.contains(pkg) || voiceInteraction.contains(pkg);
    }

    private boolean isHonorOrHuaweiDevice() {
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.ROOT) : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(Locale.ROOT) : "";
        return manufacturer.contains("honor")
            || manufacturer.contains("huawei")
            || brand.contains("honor")
            || brand.contains("huawei");
    }

    @PluginMethod
    public void isDefaultAssistant(PluginCall call) {
        boolean roleAvailable = false;
        boolean roleHeld = isRoleAssistantHeldInternal();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                roleAvailable = rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT);
            } catch (Exception ignored) {
            }
        }
        String assistantSetting = readSecureSettingSafe("assistant");
        String voiceInteractionSetting = readSecureSettingSafe("voice_interaction_service");
        boolean micGranted = getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

        JSObject ret = new JSObject();
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        ret.put("roleAvailable", roleAvailable);
        ret.put("roleHeld", roleHeld);
        ret.put("assistantSetting", assistantSetting);
        ret.put("voiceInteractionSetting", voiceInteractionSetting);
        ret.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "");
        ret.put("brand", Build.BRAND != null ? Build.BRAND : "");
        ret.put("model", Build.MODEL != null ? Build.MODEL : "");
        ret.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("isHonorOrHuawei", isHonorOrHuaweiDevice());
        ret.put("micGranted", micGranted);
        ret.put("batteryIgnored", isBatteryIgnoredInternal());
        ret.put("overlayGranted", isOverlayGrantedInternal());
        ret.put("notificationListenerEnabled", isNotifListenerEnabledInternal());
        call.resolve(ret);
    }

    private boolean tryOpenVoiceInputOrDefaultAppsSettings() {
        Context ctx = getContext();
        String[] actions = new String[]{
            Settings.ACTION_VOICE_INPUT_SETTINGS,
            Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS
        };
        for (String action : actions) {
            try {
                Intent intent = new Intent(action);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        try {
            Intent details = new Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + ctx.getPackageName())
            );
            details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(details);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void requestDefaultAssistantRole(PluginCall call) {
        if (isDefaultAssistantHeldInternal()) {
            JSObject ret = new JSObject();
            ret.put("isDefault", true);
            ret.put("opened", false);
            ret.put("alreadyDefault", true);
            call.resolve(ret);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                RoleManager rm = getContext().getSystemService(RoleManager.class);
                if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_ASSISTANT)) {
                    Intent roleIntent = rm.createRequestRoleIntent(RoleManager.ROLE_ASSISTANT);
                    startActivityForResult(call, roleIntent, "defaultAssistantRoleCallback");
                    return;
                }
            } catch (Exception ignored) {
            }
        }

        boolean opened = tryOpenVoiceInputOrDefaultAppsSettings();
        JSObject ret = new JSObject();
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        ret.put("opened", opened);
        ret.put("usedSettingsScreen", true);
        call.resolve(ret);
    }

    @ActivityCallback
    private void defaultAssistantRoleCallback(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean nowDefault = isDefaultAssistantHeldInternal();
        JSObject ret = new JSObject();
        ret.put("isDefault", nowDefault);
        ret.put("opened", true);
        ret.put("cancelled", !nowDefault);
        call.resolve(ret);
    }

    @PluginMethod
    public void openDefaultAssistantSettings(PluginCall call) {
        boolean opened = tryOpenVoiceInputOrDefaultAppsSettings();
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("isDefault", isDefaultAssistantHeldInternal());
        call.resolve(ret);
    }

    @PluginMethod
    public void openHonorBackgroundSettings(PluginCall call) {
        Context ctx = getContext();
        PackageManager pm = ctx.getPackageManager();
        String[][] oemTargets = new String[][]{
            {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.hihonor.systemmanager", "com.hihonor.systemmanager.appcontrol.activity.StartupAppControlActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"}
        };
        for (String[] pair : oemTargets) {
            try {
                Intent intent = new Intent();
                intent.setComponent(new ComponentName(pair[0], pair[1]));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(pm) != null) {
                    ctx.startActivity(intent);
                    JSObject ret = new JSObject();
                    ret.put("opened", true);
                    ret.put("target", pair[1]);
                    call.resolve(ret);
                    return;
                }
            } catch (Exception ignored) {
            }
        }

        boolean opened = false;
        String fallbackTarget = "battery_optimization_settings";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent batIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                batIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (batIntent.resolveActivity(pm) != null) {
                    ctx.startActivity(batIntent);
                    opened = true;
                }
            } catch (Exception ignored) {
            }
        }
        if (!opened) {
            fallbackTarget = "app_details";
            try {
                Intent appDetails = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                appDetails.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(appDetails);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        ret.put("target", fallbackTarget);
        call.resolve(ret);
    }

    public static void emitEmbeddedBrowserEvent(JSObject payload) {
        ViLuongBridgePlugin inst = getLiveBridgeInstance();
        if (inst != null && payload != null) {
            try {
                inst.notifyListeners("embeddedBrowserEvent", payload);
            } catch (Throwable ignored) {
            }
        }
    }

    @PluginMethod
    public void setMediaFullscreenActive(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        FloatingBubbleService.setHiddenForMediaFullscreen(active);
        JSObject ret = new JSObject(); ret.put("ok", true); ret.put("active", active); call.resolve(ret);
    }

    @PluginMethod
    public void getVideoScreenBrightness(PluginCall call) {
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        if (activity instanceof MainActivity) {
            ret.put("ok", true);
            ret.put("value", ((MainActivity) activity).getVideoScreenBrightnessPercent());
        } else { ret.put("ok", false); ret.put("value", 100); }
        call.resolve(ret);
    }

    @PluginMethod
    public void setVideoOrientation(PluginCall call) {
        String mode = call.getString("mode", "auto");
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        if (activity instanceof MainActivity) {
            ((MainActivity) activity).setVideoOrientationMode(mode);
            ret.put("ok", true);
            ret.put("mode", "landscape".equalsIgnoreCase(mode) ? "landscape" : "auto");
        } else {
            ret.put("ok", false);
            ret.put("error", "MainActivity không khả dụng.");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void setVideoScreenBrightness(PluginCall call) {
        int value = call.getInt("value", -1);
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        if (activity instanceof MainActivity) {
            if (value < 0) ((MainActivity) activity).restoreVideoScreenBrightness();
            else ((MainActivity) activity).setVideoScreenBrightnessPercent(value);
            ret.put("ok", true);
        } else { ret.put("ok", false); ret.put("error", "MainActivity không khả dụng."); }
        call.resolve(ret);
    }

    @PluginMethod
    public void setImmersiveVideoMode(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            ((MainActivity) activity).setImmersiveVideoMode(enabled);
            JSObject ret = new JSObject(); ret.put("ok", true); ret.put("enabled", enabled); call.resolve(ret);
        } else {
            JSObject ret = new JSObject(); ret.put("ok", false); ret.put("error", "MainActivity không khả dụng."); call.resolve(ret);
        }
    }

    @PluginMethod
    public void openEmbeddedBrowser(PluginCall call) {
        String url = call.getString("url", "");
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = call.getInt("width", 0);
        int height = call.getInt("height", 0);
        boolean opened = EmbeddedBrowserManager.getInstance().open(getActivity(), url, x, y, width, height);
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void setEmbeddedBrowserBounds(PluginCall call) {
        int x = call.getInt("x", 0);
        int y = call.getInt("y", 0);
        int width = call.getInt("width", 0);
        int height = call.getInt("height", 0);
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        EmbeddedBrowserManager.getInstance().setBounds(x, y, width, height, visible);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void goBackEmbeddedBrowser(PluginCall call) {
        boolean navigated = EmbeddedBrowserManager.getInstance().goBackSyncState();
        JSObject ret = new JSObject();
        ret.put("navigated", navigated);
        call.resolve(ret);
    }

    @PluginMethod
    public void goForwardEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().goForward();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void reloadEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().reload();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void closeEmbeddedBrowser(PluginCall call) {
        EmbeddedBrowserManager.getInstance().close();
        JSObject ret = new JSObject();
        ret.put("closed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void pauseEmbeddedBrowserMedia(PluginCall call) {
        EmbeddedBrowserManager.getInstance().pauseEmbeddedMedia();
        JSObject ret = new JSObject();
        ret.put("paused", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void openOfficialAppOrWeb(PluginCall call) {
        String packageName = call.getString("packageName", "");
        String url = call.getString("url", "");
        boolean opened = EmbeddedBrowserManager.openOfficialAppOrWeb(getActivity(), packageName, url);
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncWeatherWidgetApiKey(PluginCall call) {
        String key = call.getString("apiKey", "").trim();
        WidgetSecretStore.save(getContext(), key);
        WeatherCalendarWidgetProvider.refreshAll(getContext());
        WeatherCalendarWidgetProvider.refreshWeather(getContext());
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getWeatherWidgetStyle(PluginCall call) {
        int style = getContext().getSharedPreferences("vl_weather_calendar_widget", Context.MODE_PRIVATE).getInt("style", 0);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("style", Math.max(0, Math.min(4, style)));
        call.resolve(ret);
    }

    @PluginMethod
    public void setWeatherWidgetStyle(PluginCall call) {
        int style = Math.max(0, Math.min(4, call.getInt("style", 0)));
        int widgetCount = WeatherCalendarWidgetProvider.setStyle(getContext(), style);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("style", style);
        ret.put("widgetCount", widgetCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void syncWeatherWidgetReminder(PluginCall call) {
        String text = call.getString("text", "Nhắc nợ · Lịch giao hàng");
        if (text == null || text.trim().isEmpty()) text = "Nhắc nợ · Lịch giao hàng";
        if (text.length() > 90) text = text.substring(0, 87) + "…";
        getContext().getSharedPreferences("vl_weather_calendar_widget", Context.MODE_PRIVATE).edit().putString("reminder", text).apply();
        WeatherCalendarWidgetProvider.refreshAll(getContext());
        JSObject ret = new JSObject(); ret.put("ok", true); call.resolve(ret);
    }

    @PluginMethod
    public void setSystemBarAppearance(PluginCall call) {
        String statusBarColor = call.getString("statusBarColor", "#EDE9FE");
        String navigationBarColor = call.getString("navigationBarColor", "#F0F9FF");
        boolean darkIcons = Boolean.TRUE.equals(call.getBoolean("darkIcons", true));
        Activity act = getActivity();
        if (act instanceof MainActivity) {
            ((MainActivity) act).applySystemBarAppearance(
                statusBarColor,
                navigationBarColor,
                darkIcons,
                true
            );
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
            }
                
