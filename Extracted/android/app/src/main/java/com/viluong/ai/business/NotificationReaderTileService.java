package com.viluong.ai.business;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.provider.Settings;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import android.util.Log;

/** Independent Quick Settings tile for notification reading (does not control wake-word mic). */
@TargetApi(Build.VERSION_CODES.N)
public class NotificationReaderTileService extends TileService {
    private static final String TAG = "NotifReaderTile";

    public static void requestTileSync(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        try {
            Context app = context.getApplicationContext();
            TileService.requestListeningState(app, new ComponentName(app, NotificationReaderTileService.class));
        } catch (Throwable t) {
            Log.w(TAG, "requestListeningState: " + t.getMessage());
        }
    }

    private void syncTileState() {
        Tile tile = getQsTile();
        if (tile == null) return;
        boolean enabled = NotificationReaderService.isReaderEnabled(this);
        boolean access = NotificationReaderService.isNotificationAccessGranted(this);
        tile.setLabel(getString(R.string.quick_tile_notification_label));
        tile.setIcon(Icon.createWithResource(this, R.drawable.ic_tile_notification));
        if (enabled && access) {
            tile.setState(Tile.STATE_ACTIVE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tile.setSubtitle("Đang đọc thông báo");
        } else {
            tile.setState(Tile.STATE_INACTIVE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                tile.setSubtitle(access
                    ? "Đang tắt đọc thông báo"
                    : (enabled ? "Đã bật · cần quyền Notification Access" : "Chạm để cấp quyền đọc thông báo"));
            }
        }
        tile.updateTile();
    }

    @Override public void onTileAdded() { super.onTileAdded(); syncTileState(); }
    @Override public void onStartListening() { super.onStartListening(); syncTileState(); }

    @Override
    public void onClick() {
        super.onClick();
        boolean accessGranted = NotificationReaderService.isNotificationAccessGranted(this);
        if (!accessGranted) {
            // Persist the user's intent before opening Android's permission screen. The tile
            // stays inactive until access is granted, then onListenerConnected refreshes it.
            NotificationReaderService.setReaderEnabled(this, true, "quick_tile_notification_permission_requested");
            try {
                Intent settings = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    PendingIntent pi = PendingIntent.getActivity(this, 3022, settings,
                        PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
                    startActivityAndCollapse(pi);
                } else {
                    startActivityAndCollapse(settings);
                }
            } catch (Exception e) {
                Log.w(TAG, "Cannot open notification access settings: " + e.getMessage());
                try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch (Exception ignored) { }
            }
            syncTileState();
            return;
        }
        boolean next = !NotificationReaderService.isReaderEnabled(this);
        NotificationReaderService.setReaderEnabled(this, next, "quick_tile_notification_reader");
        syncTileState();
    }
}
