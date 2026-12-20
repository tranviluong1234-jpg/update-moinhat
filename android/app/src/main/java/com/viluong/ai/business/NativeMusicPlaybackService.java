
package com.viluong.ai.business;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.media.app.NotificationCompat.MediaStyle;

import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

public final class NativeMusicPlaybackService extends Service {

    private static final String TAG = "VLNativeMusic";
    private static final String CHANNEL_ID = "vl_native_music_playback";
    private static final int NOTIFICATION_ID = 4207;

    private static final String PREFS = "vl_native_music_playback";
    private static final String KEY_QUEUE = "queue_json";
    private static final String KEY_INDEX = "queue_index";
    private static final String KEY_POSITION = "position_ms";
    private static final String KEY_PLAYING = "is_playing";
    private static final String KEY_VOLUME = "volume";
    private static final String KEY_ERROR = "last_error";

    public static final String ACTION_START_QUEUE =
            "com.viluong.ai.business.music.START_QUEUE";
    public static final String ACTION_PLAY =
            "com.viluong.ai.business.music.PLAY";
    public static final String ACTION_PAUSE =
            "com.viluong.ai.business.music.PAUSE";
    public static final String ACTION_NEXT =
            "com.viluong.ai.business.music.NEXT";
    public static final String ACTION_PREVIOUS =
            "com.viluong.ai.business.music.PREVIOUS";
    public static final String ACTION_STOP =
            "com.viluong.ai.business.music.STOP";
    public static final String ACTION_SEEK =
            "com.viluong.ai.business.music.SEEK";
    public static final String ACTION_VOLUME =
            "com.viluong.ai.business.music.VOLUME";

    public static final String EXTRA_QUEUE_JSON = "queue_json";
    public static final String EXTRA_START_INDEX = "start_index";
    public static final String EXTRA_POSITION_MS = "position_ms";
    public static final String EXTRA_VOLUME = "volume";
    public static final String EXTRA_BY_USER = "by_user";

    private final Handler mainHandler =
            new Handler(Looper.getMainLooper());

    private final List<Track> queue = new ArrayList<>();

    private MediaPlayer player;
    private MediaSessionCompat mediaSession;
    private PowerManager.WakeLock playbackWakeLock;

    private int currentIndex = -1;
    private int volume = 100;

    private boolean prepared = false;
    private boolean playWhenReady = true;
    private boolean foregroundStarted = false;

    private long pendingSeekMs = 0L;
    private String lastError = "";

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (player != null && prepared && isPlaying()) {
                persistState();
                updateSessionAndNotification(false);
                emitState(false, null);
                mainHandler.postDelayed(this, 1000L);
            }
        }
    };

    private static final class Track {

        final String id;
        final String title;
        final String artist;
        final String url;
        final long durationMs;

        Track(JSONObject json) {
            id = json.optString("id", "");
            title = json.optString("title", "Đang phát nhạc");
            artist = json.optString("artist", "VĨ LƯƠNG BUSINESS");
            url = json.optString("audioPreviewUrl", "");

            durationMs = Math.max(
                    0L,
                    (long) (json.optDouble("durationSec", 0d) * 1000d)
            );
        }

        JSONObject toJson() {
            JSONObject value = new JSONObject();

            try {
                value.put("id", id);
                value.put("title", title);
                value.put("artist", artist);
                value.put("audioPreviewUrl", url);

                if (durationMs > 0L) {
                    value.put("durationSec", durationMs / 1000d);
                }
            } catch (Exception ignored) {
            }

            return value;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();

        Log.i(TAG, "Native mediaPlayback service created");

        createNotificationChannel();

        mediaSession = new MediaSessionCompat(this, TAG);

        mediaSession.setFlags(
                MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                        | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );

        mediaSession.setCallback(new MediaSessionCompat.Callback() {

            @Override
            public void onPlay() {
                play(true);
            }

            @Override
            public void onPause() {
                pause(true);
            }

            @Override
            public void onStop() {
                stopPlayback(true);
            }

            @Override
            public void onSkipToNext() {
                skipNext(true);
            }

            @Override
            public void onSkipToPrevious() {
                skipPrevious(true);
            }

            @Override
            public void onSeekTo(long pos) {
                seekTo(pos);
            }
        });

        mediaSession.setActive(true);

        PowerManager pm =
                (PowerManager) getSystemService(POWER_SERVICE);

        if (pm != null) {
            playbackWakeLock = pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "VILUONG::NativeMusicPlayback"
            );

            playbackWakeLock.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {

        String action = intent != null ? intent.getAction() : null;

        Log.i(
                TAG,
                "onStartCommand action=" +
                        (action == null ? "RESTART" : action)
        );

        // Publish foreground notification immediately.
        if (!ensureForegroundNotification()) {
            stopSelf(startId);
            return START_NOT_STICKY;
        }

        if (ACTION_START_QUEUE.equals(action)) {

            loadQueue(
                    intent.getStringExtra(EXTRA_QUEUE_JSON),
                    intent.getIntExtra(EXTRA_START_INDEX, 0)
            );

            volume = clampVolume(
                    intent.getIntExtra(EXTRA_VOLUME, volume)
            );

            pendingSeekMs = 0L;
            playWhenReady = true;

            persistState();
            prepareCurrentTrack(true, 0L);

        } else {

            // Restore saved queue before processing cold-start commands.
            // Do not prepare here: each command controls preparation itself.
            if (!ACTION_STOP.equals(action) && queue.isEmpty()) {
                restoreQueueDataOnly();
            }

            if (ACTION_PLAY.equals(action)) {

                boolean byUser =
                        intent != null &&
                        intent.getBooleanExtra(EXTRA_BY_USER, false);

                play(byUser);

            } else if (ACTION_PAUSE.equals(action)) {

                boolean byUser =
                        intent != null &&
                        intent.getBooleanExtra(EXTRA_BY_USER, false);

                pause(byUser);

            } else if (ACTION_NEXT.equals(action)) {

                boolean byUser =
                        intent != null &&
                        intent.getBooleanExtra(EXTRA_BY_USER, false);

                skipNext(byUser);

            } else if (ACTION_PREVIOUS.equals(action)) {

                boolean byUser =
                        intent != null &&
                        intent.getBooleanExtra(EXTRA_BY_USER, false);

                skipPrevious(byUser);

            } else if (ACTION_STOP.equals(action)) {

                boolean byUser =
                        intent == null ||
                        intent.getBooleanExtra(EXTRA_BY_USER, true);

                stopPlayback(byUser);

            } else if (ACTION_SEEK.equals(action)) {

                long position = intent != null
                        ? intent.getLongExtra(EXTRA_POSITION_MS, 0L)
                        : 0L;

                seekTo(position);

            } else if (ACTION_VOLUME.equals(action)) {

                int newVolume = intent != null
                        ? intent.getIntExtra(EXTRA_VOLUME, volume)
                        : volume;

                setVolume(newVolume);

            } else if (action == null) {

                restorePersistedQueue();
            }
        }

        return START_STICKY;
    }

    private boolean ensureForegroundNotification() {

        if (foregroundStarted) {
            return true;
        }

        try {
            Notification notification = buildNotification();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {

                startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );

            } else {

                startForeground(
                        NOTIFICATION_ID,
                        notification
                );
            }

            foregroundStarted = true;
            return true;

        } catch (Exception error) {

            Log.e(
                    TAG,
                    "Unable to start mediaPlayback foreground service",
                    error
            );

            lastError =
                    "Không thể khởi chạy dịch vụ phát nhạc nền: "
                            + error.getMessage();

            emitState(false, lastError);

            return false;
        }
    }

    private void createNotificationChannel() {

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }

        NotificationManager manager =
                getSystemService(NotificationManager.class);

        if (manager == null) {
            return;
        }

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Nhạc nền VĨ LƯƠNG",
                NotificationManager.IMPORTANCE_LOW
        );

        channel.setDescription(
                "Điều khiển nhạc nền độc lập với giao diện ứng dụng."
        );

        channel.setLockscreenVisibility(
                Notification.VISIBILITY_PUBLIC
        );

        manager.createNotificationChannel(channel);
    }

    private void loadQueue(String json, int index) {

        queue.clear();
        lastError = "";

        try {

            JSONArray array = new JSONArray(
                    json == null ? "[]" : json
            );

            for (int i = 0; i < array.length(); i++) {

                JSONObject item = array.optJSONObject(i);

                if (item == null) {
                    continue;
                }

                Track track = new Track(item);

                // Only accept direct HTTPS audio streams.
                if (track.url != null
                        && track.url.startsWith("https://")
                        && !track.id.isEmpty()) {

                    queue.add(track);
                }
            }

            currentIndex = queue.isEmpty()
                    ? -1
                    : Math.max(
                            0,
                            Math.min(queue.size() - 1, index)
                    );

            if (queue.isEmpty()) {
                lastError =
                        "Danh sách không có luồng âm thanh HTTPS hợp lệ.";
            }

        } catch (Exception error) {

            currentIndex = -1;

            lastError =
                    "Danh sách nhạc nền không hợp lệ: "
                            + error.getMessage();

            Log.e(TAG, lastError, error);
        }
    }

    private void restoreQueueDataOnly() {

        SharedPreferences prefs =
                getSharedPreferences(PREFS, MODE_PRIVATE);

        String json = prefs.getString(KEY_QUEUE, "[]");

        int index = prefs.getInt(KEY_INDEX, -1);

        volume = clampVolume(
                prefs.getInt(KEY_VOLUME, 100)
        );

        String savedError = prefs.getString(KEY_ERROR, "");

        loadQueue(json, index);

        if (lastError.isEmpty() && !savedError.isEmpty()) {
            lastError = savedError;
        }

        pendingSeekMs = Math.max(
                0L,
                prefs.getLong(KEY_POSITION, 0L)
        );
    }

    private void prepareCurrentTrack(
            boolean autoPlay,
            long startPositionMs
    ) {

        mainHandler.removeCallbacks(progressTicker);

        releasePlayer();

        if (currentIndex < 0 || currentIndex >= queue.size()) {

            playWhenReady = false;

            lastError =
                    "Không có luồng âm thanh trực tiếp được hỗ trợ để phát nền.";

            persistState();
            updateSessionAndNotification(true);
            emitState(false, lastError);

            return;
        }

        Track track = queue.get(currentIndex);

        playWhenReady = autoPlay;

        pendingSeekMs = Math.max(0L, startPositionMs);

        prepared = false;
        lastError = "";

        try {

            MediaPlayer next = new MediaPlayer();

            player = next;

            next.setAudioAttributes(
                    new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
            );

            next.setVolume(
                    volume / 100f,
                    volume / 100f
            );

            next.setOnPreparedListener(mp -> {

                if (player != mp) {
                    return;
                }

                prepared = true;

                long duration = Math.max(
                        0L,
                        mp.getDuration()
                );

                if (pendingSeekMs > 0L && duration > 0L) {

                    try {
                        mp.seekTo(
                                (int) Math.min(
                                        pendingSeekMs,
                                        duration
                                )
                        );
                    } catch (Exception ignored) {
                    }
                }

                if (playWhenReady) {

                    try {

                        mp.start();

                        acquirePlaybackWakeLock();

                        Log.i(
                                TAG,
                                "PLAYING trackId=" + track.id
                                        + " title=" + track.title
                        );

                    } catch (Exception error) {

                        lastError =
                                "Không thể bắt đầu phát nhạc: "
                                        + error.getMessage();

                        playWhenReady = false;

                        releasePlaybackWakeLock();
                    }
                }

                persistState();

                updateSessionAndNotification(true);

                emitState(
                        true,
                        lastError.isEmpty() ? null : lastError
                );

                if (isPlaying()) {
                    scheduleProgressTicker();
                } else {
                    mainHandler.removeCallbacks(progressTicker);
                }
            });

            next.setOnCompletionListener(mp -> {

                if (player != mp) {
                    return;
                }

                if (currentIndex >= 0
                        && currentIndex < queue.size() - 1) {

                    currentIndex++;

                    prepareCurrentTrack(true, 0L);

                } else {

                    playWhenReady = false;

                    try {
                        if (player == mp && prepared) {
                            mp.seekTo(0);
                        }
                    } catch (Exception ignored) {
                    }

                    pendingSeekMs = 0L;

                    mainHandler.removeCallbacks(progressTicker);

                    releasePlaybackWakeLock();

                    persistState();

                    updateSessionAndNotification(true);

                    emitState(true, null);
                }
            });

            next.setOnErrorListener((mp, what, extra) -> {

                Log.e(
                        TAG,
                        "MediaPlayer error what=" + what
                                + " extra=" + extra
                );

                lastError =
                        "Nguồn nhạc nền lỗi ("
                                + what + "/" + extra + ").";

                playWhenReady = false;
                prepared = false;

                mainHandler.removeCallbacks(progressTicker);

                if (player == mp) {
                    releasePlayer();
                }

                releasePlaybackWakeLock();

                persistState();

                updateSessionAndNotification(true);

                emitState(true, lastError);

                return true;
            });

            next.setDataSource(track.url);

            updateSessionAndNotification(true);

            emitState(true, null);

            next.prepareAsync();

        } catch (
                IOException |
                IllegalArgumentException |
                SecurityException error
        ) {

            lastError =
                    "Không tải được luồng nhạc nền: "
                            + error.getMessage();

            prepared = false;
            playWhenReady = false;

            releasePlayer();
            releasePlaybackWakeLock();

            persistState();

            updateSessionAndNotification(true);

            emitState(true, lastError);

            Log.e(TAG, lastError, error);
        }
    }

    private void play(boolean byUser) {

        if (queue.isEmpty()
                || currentIndex < 0
                || currentIndex >= queue.size()) {

            lastError = "Không có danh sách nhạc để phát.";

            persistState();
            updateSessionAndNotification(true);
            emitState(byUser, lastError);

            return;
        }

        playWhenReady = true;

        if (player == null) {

            prepareCurrentTrack(
                    true,
                    getSavedPosition()
            );

            return;
        }

        if (prepared) {

            try {

                if (getDuration() > 0L
                        && getCurrentPosition() >= getDuration()) {

                    player.seekTo(0);
                }

                player.start();

                acquirePlaybackWakeLock();

            } catch (Exception error) {

                lastError =
                        "Không thể tiếp tục phát nhạc: "
                                + error.getMessage();

                playWhenReady = false;

                releasePlaybackWakeLock();

                Log.e(TAG, lastError, error);
            }
        }

        persistState();

        updateSessionAndNotification(true);

        emitState(byUser, lastError.isEmpty() ? null : lastError);

        if (isPlaying()) {
            scheduleProgressTicker();
        }
    }

    private void pause(boolean byUser) {

        playWhenReady = false;

        mainHandler.removeCallbacks(progressTicker);

        if (player != null && prepared) {

            try {

                if (player.isPlaying()) {
                    player.pause();
                }

            } catch (Exception error) {
                Log.w(TAG, "Pause error", error);
            }
        }

        releasePlaybackWakeLock();

        Log.i(
                TAG,
                "PAUSED byUser=" + byUser
                        + " trackIndex=" + currentIndex
        );

        persistState();

        updateSessionAndNotification(true);

        emitState(byUser, null);
    }

    private void skipNext(boolean byUser) {

        if (queue.isEmpty()) {
            return;
        }

        currentIndex = (currentIndex + 1) % queue.size();

        prepareCurrentTrack(true, 0L);

        emitState(byUser, null);
    }

    private void skipPrevious(boolean byUser) {

        if (queue.isEmpty()) {
            return;
        }

        long position = getCurrentPosition();

        if (position > 3500L) {

            seekTo(0L);

            return;
        }

        currentIndex = currentIndex <= 0
                ? queue.size() - 1
                : currentIndex - 1;

        prepareCurrentTrack(true, 0L);

        emitState(byUser, null);
    }

    private void seekTo(long positionMs) {

        long duration = getDuration();

        long clamped = Math.max(
                0L,
                duration > 0L
                        ? Math.min(positionMs, duration)
                        : positionMs
        );

        if (player != null && prepared) {

            try {

                player.seekTo((int) clamped);

                pendingSeekMs = clamped;

            } catch (Exception error) {

                Log.w(TAG, "Seek error", error);
            }

        } else {

            pendingSeekMs = clamped;
        }

        persistState();

        updateSessionAndNotification(true);

        emitState(false, null);
    }

    private void setVolume(int value) {

        volume = clampVolume(value);

        if (player != null) {

            try {

                player.setVolume(
                        volume / 100f,
                        volume / 100f
                );

            } catch (Exception error) {

                Log.w(TAG, "Set volume error", error);
            }
        }

        persistState();

        updateSessionAndNotification(true);

        emitState(false, null);
    }

    private int clampVolume(int value) {
        return Math.max(0, Math.min(100, value));
    }

    private void stopPlayback(boolean byUser) {

        playWhenReady = false;

        mainHandler.removeCallbacks(progressTicker);

        releasePlayer();

        releasePlaybackWakeLock();

        queue.clear();

        currentIndex = -1;
        pendingSeekMs = 0L;
        lastError = "";

        persistState();

        if (mediaSession != null) {

            mediaSession.setPlaybackState(
                    new PlaybackStateCompat.Builder()
                            .setActions(PlaybackStateCompat.ACTION_PLAY)
                            .setState(
                                    PlaybackStateCompat.STATE_STOPPED,
                                    0L,
                                    0f
                            )
                            .build()
            );

            mediaSession.setActive(false);
        }

        NotificationManager manager =
                getSystemService(NotificationManager.class);

        if (manager != null) {
            manager.cancel(NOTIFICATION_ID);
        }

        emitState(byUser, null);

        if (foregroundStarted) {
            stopForeground(true);
            foregroundStarted = false;
        }

        stopSelf();
    }

    private void releasePlayer() {

        MediaPlayer old = player;

        player = null;
        prepared = false;

        if (old != null) {

            try {

                old.setOnPreparedListener(null);
                old.setOnCompletionListener(null);
                old.setOnErrorListener(null);

            } catch (Exception ignored) {
            }

            try {
                old.reset();
            } catch (Exception ignored) {
            }

            try {
                old.release();
            } catch (Exception ignored) {
            }
        }
    }

    private long getCurrentPosition() {

        if (player != null && prepared) {

            try {
                return Math.max(0L, player.getCurrentPosition());
            } catch (Exception ignored) {
            }
        }

        return pendingSeekMs;
    }

    private long getDuration() {

        if (player != null && prepared) {

            try {
                return Math.max(0L, player.getDuration());
            } catch (Exception ignored) {
            }
        }

        if (currentIndex >= 0 && currentIndex < queue.size()) {
            return queue.get(currentIndex).durationMs;
        }

        return 0L;
    }

    private long getSavedPosition() {

        return getSharedPreferences(PREFS, MODE_PRIVATE)
                .getLong(KEY_POSITION, 0L);
    }

    private boolean isPlaying() {

        if (player != null && prepared) {

            try {
                return player.isPlaying();
            } catch (Exception ignored) {
            }
        }

        return false;
    }

    private void acquirePlaybackWakeLock() {

        try {

            if (playbackWakeLock != null
                    && !playbackWakeLock.isHeld()) {

                playbackWakeLock.acquire(
                        6L * 60L * 60L * 1000L
                );
            }

        } catch (Exception error) {

            Log.w(
                    TAG,
                    "Playback WakeLock unavailable: "
                            + error.getMessage()
            );
        }
    }

    private void releasePlaybackWakeLock() {

        try {

            if (playbackWakeLock != null
                    && playbackWakeLock.isHeld()) {

                playbackWakeLock.release();

                Log.i(TAG, "PARTIAL_WAKE_LOCK released");
            }

        } catch (Exception ignored) {
        }
    }

    private void scheduleProgressTicker() {

        mainHandler.removeCallbacks(progressTicker);

        mainHandler.postDelayed(
                progressTicker,
                1000L
        );
    }

    private void persistState() {

        SharedPreferences.Editor editor =
                getSharedPreferences(PREFS, MODE_PRIVATE).edit();

        JSONArray arr = new JSONArray();

        for (Track track : queue) {
            arr.put(track.toJson());
        }

        editor.putString(KEY_QUEUE, arr.toString());

        editor.putInt(KEY_INDEX, currentIndex);

        editor.putLong(
                KEY_POSITION,
                getCurrentPosition()
        );

        editor.putBoolean(
                KEY_PLAYING,
                playWhenReady && isPlaying()
        );

        editor.putInt(KEY_VOLUME, volume);

        editor.putString(KEY_ERROR, lastError);

        editor.apply();
    }

    private void restorePersistedQueue() {

        SharedPreferences prefs =
                getSharedPreferences(PREFS, MODE_PRIVATE);

        boolean shouldPlay =
                prefs.getBoolean(KEY_PLAYING, false);

        long position =
                Math.max(0L, prefs.getLong(KEY_POSITION, 0L));

        restoreQueueDataOnly();

        if (currentIndex >= 0) {

            prepareCurrentTrack(
                    shouldPlay,
                    position
            );

        } else {

            playWhenReady = false;

            persistState();

            updateSessionAndNotification(true);

            emitState(false, lastError);
        }
    }

    private Notification buildNotification() {

        Track track =
                currentIndex >= 0 && currentIndex < queue.size()
                        ? queue.get(currentIndex)
                        : null;

        String title = track != null
                ? track.title
                : "Nhạc nền VĨ LƯƠNG";

        String subtitle = track != null
                ? track.artist
                : "Đang khởi động trình phát";

        boolean playing =
                isPlaying()
                        || (playWhenReady && player != null && !prepared);

        PendingIntent openPi = PendingIntent.getActivity(
                this,
                4200,
                new Intent(this, MainActivity.class)
                        .addFlags(
                                Intent.FLAG_ACTIVITY_SINGLE_TOP
                                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        ),
                pendingFlags()
        );

        NotificationCompat.Builder builder =
                new NotificationCompat.Builder(this, CHANNEL_ID)

                        .setSmallIcon(android.R.drawable.ic_media_play)

                        .setContentTitle(title)

                        .setContentText(subtitle)

                        .setContentIntent(openPi)

                        .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

                        .setOngoing(true)

                        .setOnlyAlertOnce(true)

                        .addAction(
                                new NotificationCompat.Action(
                                        android.R.drawable.ic_media_previous,
                                        "Trước",
                                        actionPendingIntent(ACTION_PREVIOUS, 4201)
                                )
                        )

                        .addAction(
                                new NotificationCompat.Action(
                                        playing
                                                ? android.R.drawable.ic_media_pause
                                                : android.R.drawable.ic_media_play,
                                        playing ? "Tạm dừng" : "Phát",
                                        actionPendingIntent(
                                                playing ? ACTION_PAUSE : ACTION_PLAY,
                                                4202
                                        )
                                )
                        )

                        .addAction(
                                new NotificationCompat.Action(
                                        android.R.drawable.ic_media_next,
                                        "Tiếp",
                                        actionPendingIntent(ACTION_NEXT, 4203)
                                )
                        )

                        .addAction(
                                new NotificationCompat.Action(
                                        android.R.drawable.ic_menu_close_clear_cancel,
                                        "Dừng",
                                        actionPendingIntent(ACTION_STOP, 4204)
                                )
                        );

        if (mediaSession != null) {

            builder.setStyle(
                    new MediaStyle()
                            .setMediaSession(mediaSession.getSessionToken())
                            .setShowActionsInCompactView(0, 1, 2)
            );
        }

        return builder.build();
    }

    private int pendingFlags() {

        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT
                    | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
    }

    private PendingIntent actionPendingIntent(
            String action,
            int requestCode
    ) {

        Intent intent = new Intent(
                this,
                NativeMusicPlaybackService.class
        ).setAction(action);

        intent.putExtra(EXTRA_BY_USER, true);

        return PendingIntent.getService(
                this,
                requestCode,
                intent,
                pendingFlags()
        );
    }

    private void updateSessionAndNotification(boolean notify) {

        Track track =
                currentIndex >= 0 && currentIndex < queue.size()
                        ? queue.get(currentIndex)
                        : null;

        if (mediaSession != null) {

            if (track != null) {

                MediaMetadataCompat metadata =
                        new MediaMetadataCompat.Builder()

                                .putString(
                                        MediaMetadataCompat.METADATA_KEY_TITLE,
                                        track.title
                                )

                                .putString(
                                        MediaMetadataCompat.METADATA_KEY_ARTIST,
                                        track.artist
                                )

                                .putLong(
                                        MediaMetadataCompat.METADATA_KEY_DURATION,
                                        getDuration()
                                )

                                .build();

                mediaSession.setMetadata(metadata);

                long actions =
                        PlaybackStateCompat.ACTION_PLAY
                                | PlaybackStateCompat.ACTION_PAUSE
                                | PlaybackStateCompat.ACTION_PLAY_PAUSE
                                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                                | PlaybackStateCompat.ACTION_SEEK_TO
                                | PlaybackStateCompat.ACTION_STOP;

                int state = isPlaying()
                        ? PlaybackStateCompat.STATE_PLAYING
                        : (playWhenReady
                            ? PlaybackStateCompat.STATE_BUFFERING
                            : PlaybackStateCompat.STATE_PAUSED);

                mediaSession.setPlaybackState(
                        new PlaybackStateCompat.Builder()
                                .setActions(actions)
                                .setState(
                                        state,
                                        getCurrentPosition(),
                                        isPlaying() ? 1f : 0f
                                )
                                .build()
                );

                mediaSession.setActive(true);

            } else {

                mediaSession.setPlaybackState(
                        new PlaybackStateCompat.Builder()
                                .setActions(
                                        PlaybackStateCompat.ACTION_PLAY
                                )
                                .setState(
                                        PlaybackStateCompat.STATE_STOPPED,
                                        0L,
                                        0f
                                )
                                .build()
                );
            }
        }

        if (notify) {

            NotificationManager manager =
                    getSystemService(NotificationManager.class);

            if (manager != null) {

                manager.notify(
                        NOTIFICATION_ID,
                        buildNotification()
                );
            }
        }
    }

    private void emitState(boolean byUser, String error) {

        Track track =
                currentIndex >= 0 && currentIndex < queue.size()
                        ? queue.get(currentIndex)
                        : null;

        JSONObject payload = new JSONObject();

        try {

            payload.put("active", track != null);

            payload.put("stopped", track == null);

            payload.put(
                    "trackId",
                    track != null ? track.id : ""
            );

            payload.put(
                    "title",
                    track != null ? track.title : ""
            );

            payload.put(
                    "artist",
                    track != null ? track.artist : ""
            );

            payload.put(
                    "audioPreviewUrl",
                    track != null ? track.url : ""
            );

            payload.put("playing", isPlaying());

            payload.put(
                    "loading",
                    playWhenReady && player != null && !prepared
            );

            payload.put("positionMs", getCurrentPosition());

            payload.put("durationMs", getDuration());

            payload.put("index", currentIndex);

            payload.put(
                    "queueJson",
                    getSharedPreferences(PREFS, MODE_PRIVATE)
                            .getString(KEY_QUEUE, "[]")
            );

            payload.put("byUser", byUser);

            payload.put(
                    "error",
                    error == null ? lastError : error
            );

            payload.put(
                    "timestamp",
                    System.currentTimeMillis()
            );

        } catch (Exception ignored) {
        }

        ViLuongBridgePlugin.emitNativeMusicState(payload);
    }

    public static JSONObject getSnapshot(Context context) {

        SharedPreferences prefs =
                context.getApplicationContext()
                        .getSharedPreferences(PREFS, MODE_PRIVATE);

        JSONObject result = new JSONObject();

        try {

            String queueJson =
                    prefs.getString(KEY_QUEUE, "[]");

            int index =
                    prefs.getInt(KEY_INDEX, -1);

            JSONArray queue = new JSONArray(queueJson);

            JSONObject track =
                    index >= 0 && index < queue.length()
                            ? queue.optJSONObject(index)
                            : null;

            result.put("active", track != null);

            result.put(
                    "trackId",
                    track != null ? track.optString("id", "") : ""
            );

            result.put(
                    "title",
                    track != null ? track.optString("title", "") : ""
            );

            result.put(
                    "artist",
                    track != null ? track.optString("artist", "") : ""
            );

            result.put(
                    "audioPreviewUrl",
                    track != null
                            ? track.optString("audioPreviewUrl", "")
                            : ""
            );

            result.put(
                    "playing",
                    prefs.getBoolean(KEY_PLAYING, false)
            );

            result.put(
                    "positionMs",
                    prefs.getLong(KEY_POSITION, 0L)
            );

            result.put("index", index);

            result.put("queueJson", queueJson);

            result.put(
                    "error",
                    prefs.getString(KEY_ERROR, "")
            );

        } catch (Exception error) {

            Log.e(TAG, "Unable to create music snapshot", error);
        }

        return result;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {

        // Keep playback alive when the user swipes the app away.
        Log.i(
                TAG,
                "onTaskRemoved: keeping mediaPlayback foreground service alive"
        );

        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {

        Log.w(
                TAG,
                "Native mediaPlayback service is being destroyed"
        );

        mainHandler.removeCallbacksAndMessages(null);

        releasePlayer();

        releasePlaybackWakeLock();

        if (mediaSession != null) {

            try {

                mediaSession.setActive(false);

                mediaSession.release();

            } catch (Exception ignored) {
            }

            mediaSession = null;
        }

        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
