package com.viluong.ai.business;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.Location;
import android.location.LocationManager;
import android.os.CancellationSignal;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.widget.RemoteViews;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/** One configurable home-screen widget provider; the in-app selector chooses among five glass skins. */
public class WeatherCalendarWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_MIC = "com.viluong.ai.business.WIDGET_MIC";
    public static final String ACTION_NEXT_STYLE = "com.viluong.ai.business.WIDGET_NEXT_STYLE";
    private static final String PREFS = "vl_weather_calendar_widget";
    private static final String KEY_STYLE = "style";
    private static final String KEY_WEATHER = "weather_cache";
    private static final String[] STYLE_LABELS = {
        "Ngang cổ điển · Classic 3D",
        "Tầng tách rời · Split Glass",
        "Tâm điểm 3D · Hero Center",
        "Kính siêu trong · Ultra Clear",
        "Chân trời đổi sắc · Horizon 3D"
    };

    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refreshAll(context, manager, ids);
        refreshWeatherAsync(context);
    }

    public static void refreshAll(Context context) {
        AppWidgetManager manager=AppWidgetManager.getInstance(context);
        int[] ids=manager.getAppWidgetIds(new ComponentName(context,WeatherCalendarWidgetProvider.class));
        refreshAll(context,manager,ids);
    }

    /** Persist the selected glass skin and notify Android's widget host immediately. */
    public static int setStyle(Context context, int requestedStyle) {
        int style = Math.floorMod(requestedStyle, STYLE_LABELS.length);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putInt(KEY_STYLE, style).apply();
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, WeatherCalendarWidgetProvider.class));
        if (ids.length == 0) return 0;
        Intent update = new Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        update.setComponent(new ComponentName(context, WeatherCalendarWidgetProvider.class));
        update.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        context.sendBroadcast(update);
        return ids.length;
    }

    private static void refreshAll(Context c, AppWidgetManager manager, int[] ids) {
        LocalDate date=LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh"));
        int[] lunar=VietnameseLunarCalendar.fromSolar(date);
        String holiday=VietnameseLunarCalendar.holidayLabel(date,lunar[0],lunar[1]);
        if (holiday.isEmpty()) {
            for (int i=1;i<=30;i++) {
                LocalDate candidate=date.plusDays(i); int[] l=VietnameseLunarCalendar.fromSolar(candidate);
                if (l[0]==1 && l[1]==1 && l[3]==0) { holiday="Còn "+i+" ngày đến Tết"; break; }
            }
        }
        String dow=date.format(DateTimeFormatter.ofPattern("EEE",new Locale("vi","VN")));
        String solar=dow+", "+date.format(DateTimeFormatter.ofPattern("dd/MM"))+" · Âm lịch Việt Nam · offline";
        String lunarText="✿ Âm lịch & ngày lễ Việt Nam · ÂL "+lunar[0]+"/"+lunar[1]+(lunar[3]==1?" nhuận":"")+(holiday.isEmpty()?"":" · "+holiday);
        SharedPreferences p=c.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
        String weather=p.getString(KEY_WEATHER,"Chạm để cập nhật thời tiết");
        String reminder=p.getString("reminder","Nhắc nợ · Lịch giao hàng");
        int style=p.getInt(KEY_STYLE,0);
        for(int id:ids){
            int[] layouts={R.layout.widget_lunar_weather,R.layout.widget_weather_calendar_split,R.layout.widget_weather_calendar_hero,R.layout.widget_weather_calendar_clear,R.layout.widget_weather_calendar_horizon};
            RemoteViews v=new RemoteViews(c.getPackageName(),layouts[Math.floorMod(style,5)]);
            v.setTextViewText(R.id.widget_time,java.time.LocalTime.now(ZoneId.of("Asia/Ho_Chi_Minh")).format(DateTimeFormatter.ofPattern("HH:mm")));
            v.setTextViewText(R.id.widget_solar,solar);
            v.setTextViewText(R.id.widget_lunar,lunarText);
            v.setTextViewText(R.id.widget_weather,compactWeatherLabel(weather));
            String lowerWeather=weather.toLowerCase(new Locale("vi","VN"));
            int hour=java.time.LocalTime.now(ZoneId.of("Asia/Ho_Chi_Minh")).getHour();
            int weatherIcon;
            if(lowerWeather.contains("dông")||lowerWeather.contains("giông")||lowerWeather.contains("sấm")||lowerWeather.contains("thunder")||lowerWeather.contains("storm")) {
                weatherIcon=R.drawable.widget_weather_thunder;
            } else if(lowerWeather.contains("mưa")||lowerWeather.contains("rain")||lowerWeather.contains("drizzle")) {
                weatherIcon=R.drawable.widget_weather_rain;
            } else if(hour>=18||hour<6) {
                weatherIcon=R.drawable.widget_weather_night;
            } else {
                weatherIcon=R.drawable.widget_weather_sun_cloud;
            }
            v.setImageViewResource(R.id.widget_weather_icon,weatherIcon);
            v.setTextViewText(R.id.widget_reminder,reminder);
            v.setTextViewText(R.id.widget_style,STYLE_LABELS[Math.floorMod(style,STYLE_LABELS.length)]);
            int[] bgs={R.drawable.widget_glass_classic,R.drawable.widget_glass_split,R.drawable.widget_glass_hero,R.drawable.widget_glass_clear,R.drawable.widget_glass_horizon};
            int background=bgs[Math.floorMod(style,5)];
            if(style==4){background=hour<11?R.drawable.widget_glass_horizon_morning:(hour<18?R.drawable.widget_glass_horizon_evening:R.drawable.widget_glass_horizon_night); if(!holiday.isEmpty()) background=R.drawable.widget_glass_horizon_evening;}
            v.setInt(R.id.widget_root,"setBackgroundResource",background);
            Intent mic=new Intent(c,WidgetActionReceiver.class).setAction(ACTION_MIC);
            v.setOnClickPendingIntent(R.id.widget_mic,PendingIntent.getBroadcast(c,4100+id,mic,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
            Intent next=new Intent(c,WidgetActionReceiver.class).setAction(ACTION_NEXT_STYLE);
            v.setOnClickPendingIntent(R.id.widget_style,PendingIntent.getBroadcast(c,4200+id,next,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
            Intent open=new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP);
            v.setOnClickPendingIntent(R.id.widget_root,PendingIntent.getActivity(c,4300+id,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE));
            manager.updateAppWidget(id,v);
        }
    }

    private static String compactWeatherLabel(String weather) {
        if (weather == null || weather.trim().isEmpty()) return "Thời tiết";
        String[] parts = weather.split("\\s*·\\s*");
        if (parts.length >= 3) {
            String temperature = parts[1].replace("°C", "°").trim();
            String description = parts[2].trim();
            if (!description.isEmpty()) {
                description = description.substring(0, 1).toUpperCase(new Locale("vi", "VN")) + description.substring(1);
            }
            return (temperature + " · " + description).trim();
        }
        if (weather.toLowerCase(new Locale("vi", "VN")).contains("chạm để cập nhật")) return "Chạm để cập nhật";
        return weather;
    }

    public static void refreshWeather(Context c) { refreshWeatherAsync(c); }

    private static void refreshWeatherAsync(Context c) {
        new Thread(() -> {
            HttpURLConnection conn=null;
            try {
                SharedPreferences p=c.getSharedPreferences(PREFS,Context.MODE_PRIVATE);
                String key=WidgetSecretStore.read(c);
                if(key.trim().isEmpty()) return;
                LocationManager lm=(LocationManager)c.getSystemService(Context.LOCATION_SERVICE);
                Location loc=null;
                try {
                    if(lm!=null && Build.VERSION.SDK_INT>=Build.VERSION_CODES.R) {
                        AtomicReference<Location> found=new AtomicReference<>(); CountDownLatch latch=new CountDownLatch(1);
                        CancellationSignal cancel=new CancellationSignal();
                        try { lm.getCurrentLocation(LocationManager.NETWORK_PROVIDER,cancel,c.getMainExecutor(),value->{found.set(value);latch.countDown();}); latch.await(2200,TimeUnit.MILLISECONDS); }
                        catch(Exception ignored) { cancel.cancel(); }
                        loc=found.get();
                    }
                    if(loc==null && lm!=null) loc=lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                    if(loc==null && lm!=null) loc=lm.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                } catch(SecurityException ignored) {}
                if(loc==null) return;
                String url="https://api.openweathermap.org/data/2.5/weather?lat="+loc.getLatitude()+"&lon="+loc.getLongitude()+"&appid="+key+"&units=metric&lang=vi";
                conn=(HttpURLConnection)new URL(url).openConnection(); conn.setConnectTimeout(3500); conn.setReadTimeout(3500); conn.setRequestProperty("User-Agent","ViLuongBusiness-WeatherWidget/1.0");
                if(conn.getResponseCode()==200){ java.io.InputStream in=conn.getInputStream(); java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream(); byte[] b=new byte[2048]; int n; while((n=in.read(b))>0) out.write(b,0,n); JSONObject j=new JSONObject(out.toString("UTF-8")); double temp=j.getJSONObject("main").getDouble("temp"); String desc=j.getJSONArray("weather").getJSONObject(0).optString("description","Thời tiết"); String city=j.optString("name",""); p.edit().putString(KEY_WEATHER,String.format(Locale.US,"%s · %.0f°C · %s",city,temp,desc)).putLong("weather_cached_at",System.currentTimeMillis()).apply(); refreshAll(c); }
            } catch(Exception ignored) { /* retain last successful app-owned cache */ }
            finally { if(conn!=null) conn.disconnect(); }
        },"vl-widget-weather").start();
    }
}
