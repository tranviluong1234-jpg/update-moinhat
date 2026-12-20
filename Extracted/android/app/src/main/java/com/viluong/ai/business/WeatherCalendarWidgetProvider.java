package com.viluong.ai.business;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/** One configurable home-screen widget provider with five glass styles and cached live weather. */
public class WeatherCalendarWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_MIC = "com.viluong.ai.business.WIDGET_MIC";
    public static final String ACTION_NEXT_STYLE = "com.viluong.ai.business.WIDGET_NEXT_STYLE";
    public static final String ACTION_REFRESH_WEATHER = "com.viluong.ai.business.WIDGET_REFRESH_WEATHER";
    public static final String ACTION_PERIODIC_WEATHER = "com.viluong.ai.business.WIDGET_PERIODIC_WEATHER";

    private static final String PREFS = "vl_weather_calendar_widget";
    private static final String KEY_STYLE = "style";
    private static final String KEY_WEATHER = "weather_cache";
    private static final String KEY_WEATHER_CACHED_AT = "weather_cached_at";
    private static final String KEY_WEATHER_CODE = "weather_code";
    private static final String KEY_LATITUDE = "weather_latitude";
    private static final String KEY_LONGITUDE = "weather_longitude";
    private static final long WEATHER_REFRESH_INTERVAL_MS = 6L * 60L * 60L * 1000L;
    private static final AtomicBoolean WEATHER_REFRESHING = new AtomicBoolean(false);
    private static final ZoneId VIETNAM_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        scheduleWeatherRefresh(context);
        refreshAll(context, manager, ids);
        // Route the first refresh through the receiver so goAsync() keeps its broadcast alive.
        Intent weatherRefresh = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_PERIODIC_WEATHER);
        context.sendBroadcast(weatherRefresh);
    }

    @Override
    public void onEnabled(Context context) {
        scheduleWeatherRefresh(context);
    }

    @Override
    public void onDisabled(Context context) {
        cancelWeatherRefresh(context);
    }

    public static void refreshAll(Context context) {
        Context appContext = context.getApplicationContext();
        AppWidgetManager manager = AppWidgetManager.getInstance(appContext);
        int[] ids = manager.getAppWidgetIds(new ComponentName(appContext, WeatherCalendarWidgetProvider.class));
        refreshAll(appContext, manager, ids);
    }

    /** Persist the selected glass skin and notify Android's widget host immediately. */
    public static int setStyle(Context context, int requestedStyle) {
        int style = Math.floorMod(requestedStyle, 5);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putInt(KEY_STYLE, style).apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, WeatherCalendarWidgetProvider.class));
        if (ids.length == 0) return 0;
        Intent update = new Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                .setComponent(new ComponentName(context, WeatherCalendarWidgetProvider.class));
        update.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(update);
        return ids.length;
    }

    private static void refreshAll(Context context, AppWidgetManager manager, int[] ids) {
        if (ids == null || ids.length == 0) return;

        LocalDate date = LocalDate.now(VIETNAM_ZONE);
        int[] lunar = VietnameseLunarCalendar.fromSolar(date);
        String dow = date.format(DateTimeFormatter.ofPattern("EEE", new Locale("vi", "VN")));
        String lunarDate = "AL " + lunar[0] + "/" + lunar[1] + (lunar[3] == 1 ? " nhuận" : "");
        String solar = dow + ", " + date.format(DateTimeFormatter.ofPattern("dd/MM")) + " · " + lunarDate;

        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String weather = getCachedWeather(prefs);
        String reminder = prefs.getString("reminder", "Nhắc nợ · Lịch giao hàng");
        int style = Math.floorMod(prefs.getInt(KEY_STYLE, 0), 5);
        int[] layouts = {
                R.layout.widget_lunar_weather,
                R.layout.widget_weather_calendar_split,
                R.layout.widget_weather_calendar_hero,
                R.layout.widget_weather_calendar_clear,
                R.layout.widget_weather_calendar_horizon
        };
        int[] backgrounds = {
                R.drawable.widget_glass_classic,
                R.drawable.widget_glass_split,
                R.drawable.widget_glass_hero,
                R.drawable.widget_glass_clear,
                R.drawable.widget_glass_horizon
        };

        for (int id : ids) {
            RemoteViews views = new RemoteViews(context.getPackageName(), layouts[style]);
            views.setTextViewText(R.id.widget_time,
                    LocalTime.now(VIETNAM_ZONE).format(DateTimeFormatter.ofPattern("HH:mm")));
            views.setTextViewText(R.id.widget_solar, solar);
            views.setTextViewText(R.id.widget_weather,
                    WEATHER_REFRESHING.get() ? "Đang cập nhật..." : weather);
            views.setImageViewResource(R.id.widget_weather_icon,
                    weatherIconResource(prefs.getInt(KEY_WEATHER_CODE, -1), weather));
            views.setTextViewText(R.id.widget_reminder, reminder);
            int background = backgrounds[style];
            if (style == 4) {
                int hour = LocalTime.now(VIETNAM_ZONE).getHour();
                background = hour < 11 ? R.drawable.widget_glass_horizon_morning
                        : (hour < 18 ? R.drawable.widget_glass_horizon_evening
                        : R.drawable.widget_glass_horizon_night);
            }
            views.setInt(R.id.widget_root, "setBackgroundResource", background);

            Intent mic = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_MIC);
            views.setOnClickPendingIntent(R.id.widget_mic, PendingIntent.getBroadcast(
                    context, 4100 + id, mic, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            Intent nextStyle = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_NEXT_STYLE);
            views.setOnClickPendingIntent(R.id.widget_time, PendingIntent.getBroadcast(
                    context, 4200 + id, nextStyle, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            Intent refresh = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_REFRESH_WEATHER);
            views.setOnClickPendingIntent(R.id.widget_weather_refresh, PendingIntent.getBroadcast(
                    context, 4400 + id, refresh, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

            Intent open = new Intent(context, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(
                    context, 4300 + id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            manager.updateAppWidget(id, views);
        }
    }

    private static String getCachedWeather(SharedPreferences prefs) {
        String cached = prefs.getString(KEY_WEATHER, "");
        if (cached == null || cached.trim().isEmpty()) return "Chưa có dữ liệu · chạm ↻";
        String lower = cached.toLowerCase(new Locale("vi", "VN"));
        if (lower.contains("chạm để cập nhật") || lower.contains("đang cập nhật")
                || lower.contains("offline") || !lower.contains("°c")) {
            return "Chưa có dữ liệu · chạm ↻";
        }
        return compactWeatherLabel(cached);
    }

    private static String compactWeatherLabel(String weather) {
        if (weather == null || weather.trim().isEmpty()) return "Chưa có dữ liệu · chạm ↻";
        String value = weather.trim();
        // Migrate the earlier cache format: city · 28°C · mây rải rác.
        String[] parts = value.split("\\s*·\\s*");
        if (parts.length >= 3) value = parts[1].trim() + " · " + parts[2].trim();
        value = value.replace("° ·", "°C ·").trim();
        return value;
    }

    public static void refreshWeather(Context context) {
        refreshWeather(context, null);
    }

    /** Optional completion callback lets a BroadcastReceiver safely use goAsync(). */
    public static void refreshWeather(Context context, Runnable completion) {
        Context appContext = context.getApplicationContext();
        if (!hasValidatedInternet(appContext)) {
            // An unavailable network is not a permanent widget state: retain the last good cache.
            refreshAll(appContext);
            runCompletion(completion);
            return;
        }
        if (!WEATHER_REFRESHING.compareAndSet(false, true)) {
            runCompletion(completion);
            return;
        }
        refreshAll(appContext);

        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                SharedPreferences prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                Location location = resolveLocation(appContext, prefs);
                if (location == null) throw new IllegalStateException("Không có vị trí để lấy thời tiết.");

                String endpoint = "https://api.open-meteo.com/v1/forecast?latitude="
                        + location.getLatitude() + "&longitude=" + location.getLongitude()
                        + "&current=temperature_2m,weather_code&timezone=Asia%2FBangkok";
                connection = (HttpURLConnection) new URL(endpoint).openConnection();
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setRequestMethod("GET");
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("User-Agent", "ViLuongBusiness-WeatherWidget/1.1");

                int responseCode = connection.getResponseCode();
                if (responseCode != HttpURLConnection.HTTP_OK) {
                    throw new IllegalStateException("Weather endpoint returned HTTP " + responseCode);
                }
                String response = readFully(connection.getInputStream());
                JSONObject root = new JSONObject(response);
                JSONObject current = root.getJSONObject("current");
                double temperature = current.getDouble("temperature_2m");
                int weatherCode = current.getInt("weather_code");
                String description = weatherDescriptionVi(weatherCode);
                String formatted = String.format(Locale.US, "%.0f°C · %s", temperature, description);

                prefs.edit()
                        .putString(KEY_WEATHER, formatted)
                        .putInt(KEY_WEATHER_CODE, weatherCode)
                        .putLong(KEY_WEATHER_CACHED_AT, System.currentTimeMillis())
                        .putFloat(KEY_LATITUDE, (float) location.getLatitude())
                        .putFloat(KEY_LONGITUDE, (float) location.getLongitude())
                        .apply();
            } catch (Exception error) {
                android.util.Log.w("VLWeatherWidget", "Cập nhật thời tiết thất bại; giữ cache hợp lệ.", error);
            } finally {
                if (connection != null) connection.disconnect();
                WEATHER_REFRESHING.set(false);
                refreshAll(appContext);
                runCompletion(completion);
            }
        }, "vl-widget-weather").start();
    }

    private static void runCompletion(Runnable completion) {
        if (completion == null) return;
        try {
            completion.run();
        } catch (Exception error) {
            android.util.Log.w("VLWeatherWidget", "Widget refresh completion callback failed.", error);
        }
    }

    private static boolean hasValidatedInternet(Context context) {
        try {
            ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (manager == null) return false;
            Network active = manager.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(active);
            return capabilities != null
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Exception ignored) {
            return false;
        }
    }

    private static Location resolveLocation(Context context, SharedPreferences prefs) {
        LocationManager manager = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
        Location location = null;
        boolean hasFine = context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = context.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        if (manager != null && (hasFine || hasCoarse)) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    AtomicReference<Location> found = new AtomicReference<>();
                    CountDownLatch latch = new CountDownLatch(1);
                    CancellationSignal cancellation = new CancellationSignal();
                    try {
                        manager.getCurrentLocation(LocationManager.NETWORK_PROVIDER, cancellation,
                                context.getMainExecutor(), result -> {
                                    found.set(result);
                                    latch.countDown();
                                });
                        latch.await(2500, TimeUnit.MILLISECONDS);
                    } catch (Exception ignored) {
                        cancellation.cancel();
                    }
                    location = found.get();
                }
                if (location == null && manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                    location = manager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                }
                if (location == null && hasFine && manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    location = manager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                }
                if (location == null && manager.isProviderEnabled(LocationManager.PASSIVE_PROVIDER)) {
                    location = manager.getLastKnownLocation(LocationManager.PASSIVE_PROVIDER);
                }
            } catch (SecurityException ignored) {
                // Fall back to the last coordinates saved during a previous successful update.
            }
        }
        if (location != null) return location;
        if (prefs.contains(KEY_LATITUDE) && prefs.contains(KEY_LONGITUDE)) {
            Location cached = new Location("widget-cache");
            cached.setLatitude(prefs.getFloat(KEY_LATITUDE, 0f));
            cached.setLongitude(prefs.getFloat(KEY_LONGITUDE, 0f));
            return cached;
        }
        return null;
    }

    private static String readFully(InputStream input) throws Exception {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            return out.toString("UTF-8");
        }
    }

    private static String weatherDescriptionVi(int code) {
        switch (code) {
            case 0: return "Trời quang";
            case 1: return "Ít mây";
            case 2: return "Mây rải rác";
            case 3: return "Nhiều mây";
            case 45:
            case 48: return "Sương mù";
            case 51:
            case 53:
            case 55: return "Mưa phùn";
            case 56:
            case 57: return "Mưa phùn lạnh";
            case 61:
            case 63:
            case 65: return "Mưa";
            case 66:
            case 67: return "Mưa lạnh";
            case 71:
            case 73:
            case 75:
            case 77: return "Tuyết";
            case 80:
            case 81:
            case 82: return "Mưa rào";
            case 85:
            case 86: return "Mưa tuyết";
            case 95: return "Dông";
            case 96:
            case 99: return "Dông, mưa đá";
            default: return "Thời tiết thay đổi";
        }
    }

    private static int weatherIconResource(int code, String weatherText) {
        if (code == 95 || code == 96 || code == 99) return R.drawable.widget_weather_thunder;
        if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code == 85 || code == 86) {
            return R.drawable.widget_weather_rain;
        }
        if (code == 0 && LocalTime.now(VIETNAM_ZONE).getHour() >= 18) return R.drawable.widget_weather_night;
        if (code == 45 || code == 48) return R.drawable.widget_weather_night;
        if (code >= 0) return R.drawable.widget_weather_sun_cloud;
        String lower = weatherText == null ? "" : weatherText.toLowerCase(new Locale("vi", "VN"));
        if (lower.contains("dông") || lower.contains("giông") || lower.contains("sấm")) {
            return R.drawable.widget_weather_thunder;
        }
        if (lower.contains("mưa")) return R.drawable.widget_weather_rain;
        return LocalTime.now(VIETNAM_ZONE).getHour() >= 18
                ? R.drawable.widget_weather_night : R.drawable.widget_weather_sun_cloud;
    }

    private static void scheduleWeatherRefresh(Context context) {
        try {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;
            Intent intent = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_PERIODIC_WEATHER);
            PendingIntent pending = PendingIntent.getBroadcast(context, 4501, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            alarmManager.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    SystemClock.elapsedRealtime() + TimeUnit.MINUTES.toMillis(30),
                    WEATHER_REFRESH_INTERVAL_MS, pending);
        } catch (Exception error) {
            android.util.Log.w("VLWeatherWidget", "Không thể lên lịch cập nhật thời tiết định kỳ.", error);
        }
    }

    private static void cancelWeatherRefresh(Context context) {
        try {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            Intent intent = new Intent(context, WidgetActionReceiver.class).setAction(ACTION_PERIODIC_WEATHER);
            PendingIntent pending = PendingIntent.getBroadcast(context, 4501, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            if (alarmManager != null) alarmManager.cancel(pending);
            pending.cancel();
        } catch (Exception ignored) {
        }
    }
}
