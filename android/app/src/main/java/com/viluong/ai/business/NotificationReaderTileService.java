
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

/**
 * Independent Quick Settings tile for notification reading.
 *
 * This tile controls notification reading only.
 * It does not control the assistant wake-word microphone.
 */
@TargetApi(Build.VERSION_CODES.N)
public class NotificationReaderTileService extends TileService {

    private static final String TAG = "NotifReaderTile";

    private static final int REQUEST_SETTINGS = 3022;

    private static final String REASON_PERMISSION =
            "quick_tile_notification_permission_requested";

    private static final String REASON_TILE =
            "quick_tile_notification_reader";

    /**
     * Request Android to refresh this Quick Settings tile.
     */
    public static void requestTileSync(Context context) {

        if (context == null
                || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            return;
        }

        try {

            Context app = context.getApplicationContext();

            if (app == null) {
                app = context;
            }

            TileService.requestListeningState(
                    app,
                    new ComponentName(
                            app,
                            NotificationReaderTileService.class
                    )
            );

        } catch (Exception error) {

            Log.w(
                    TAG,
                    "requestListeningState failed: "
                            + error.getMessage(),
                    error
            );
        }
    }

    /**
     * Update tile label, icon, subtitle and active state.
     */
    private void syncTileState() {

        try {

            Tile tile = getQsTile();

            if (tile == null) {
                return;
            }

            boolean enabled =
                    NotificationReaderService.isReaderEnabled(this);

            boolean accessGranted =
                    NotificationReaderService.isNotificationAccessGranted(this);

            // Use built-in Android resources to avoid missing app resources.
            tile.setLabel("Đọc thông báo");

            tile.setIcon(
                    Icon.createWithResource(
                            this,
                            android.R.drawable.ic_dialog_info
                    )
            );

            if (enabled && accessGranted) {

                tile.setState(Tile.STATE_ACTIVE);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.setSubtitle("Đang đọc thông báo");
                }

            } else {

                tile.setState(Tile.STATE_INACTIVE);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {

                    if (!accessGranted && enabled) {

                        tile.setSubtitle(
                                "Đã bật · cần quyền Notification Access"
                        );

                    } else if (!accessGranted) {

                        tile.setSubtitle(
                                "Chạm để cấp quyền đọc thông báo"
                        );

                    } else {

                        tile.setSubtitle(
                                "Đang tắt đọc thông báo"
                        );
                    }
                }
            }

            tile.updateTile();

        } catch (Exception error) {

            Log.e(
                    TAG,
                    "syncTileState failed",
                    error
            );
        }
    }

    @Override
    public void onTileAdded() {

        super.onTileAdded();

        syncTileState();
    }

    @Override
    public void onStartListening() {

        super.onStartListening();

        syncTileState();
    }

    /**
     * User taps notification-reader tile.
     */
    @Override
    public void onClick() {

        super.onClick();

        try {

            boolean accessGranted =
                    NotificationReaderService.isNotificationAccessGranted(this);

            // If notification access is missing, open Android settings.
            if (!accessGranted) {

                // Save user's intent before opening permission settings.
                NotificationReaderService.setReaderEnabled(
                        this,
                        true,
                        REASON_PERMISSION
                );

                openNotificationAccessSettings();

                syncTileState();

                return;
            }

            // Toggle only notification reader.
            // Does not modify assistant wake-word state.
            boolean current =
                    NotificationReaderService.isReaderEnabled(this);

            boolean next = !current;

            NotificationReaderService.setReaderEnabled(
                    this,
                    next,
                    REASON_TILE
            );

            Log.i(
                    TAG,
                    "Notification reader changed: "
                            + (next ? "ON" : "OFF")
            );

            syncTileState();

        } catch (Exception error) {

            Log.e(
                    TAG,
                    "onClick failed",
                    error
            );

            syncTileState();
        }
    }

    /**
     * Open Android Notification Access settings.
     */
    private void openNotificationAccessSettings() {

        Intent settingsIntent = new Intent(
                Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
        );

        settingsIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
        );

        try {

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {

                PendingIntent pendingIntent =
                        PendingIntent.getActivity(
                                this,
                                REQUEST_SETTINGS,
                                settingsIntent,
                                PendingIntent.FLAG_IMMUTABLE
                                        | PendingIntent.FLAG_UPDATE_CURRENT
                        );

                startActivityAndCollapse(pendingIntent);

            } else {

                startActivityAndCollapse(settingsIntent);
            }

        } catch (Exception error) {

            Log.w(
                    TAG,
                    "Cannot collapse tile to notification settings: "
                            + error.getMessage(),
                    error
            );

            try {

                startActivity(
                        new Intent(
                                Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS
                        ).addFlags(
                                Intent.FLAG_ACTIVITY_NEW_TASK
                        )
                );

            } catch (Exception fallbackError) {

                Log.e(
                        TAG,
                        "Cannot open notification access settings",
                        fallbackError
                );
            }
        }
    }
}
