package com.viluong.ai.business;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Real offline Vietnamese Keyword Spotting (KWS) engine powered by bundled Vosk
 * (vosk-model-small-vn-0.4 in assets/kws-vi).
 *
 * Runs locally on 16kHz PCM audio inside AiForegroundService BEFORE opening Android's
 * SpeechRecognizer, so random background noise or ordinary speech never triggers
 * SpeechRecognizer or drains battery/network.
 *
 * If the model or native library cannot initialize on a particular device/ABI, it
 * reports the exact failure reason via getStatusReason() so AiForegroundService
 * transitions transparently to NOISE_GATE_FALLBACK and surfaces it in diagnostics.
 */
public final class OfflineKwsEngine {
    private static final String TAG = "OfflineKwsEngine";
    private static final String ASSET_DIR = "kws-vi";
    private static final String VERSION_FILE = "kws-version.txt";
    private static final float SAMPLE_RATE = 16000.0f;

    public static final class KwsMatchResult {
        public final boolean matched;
        public final String transcript;
        public final String remainder;

        KwsMatchResult(boolean matched, String transcript, String remainder) {
            this.matched = matched;
            this.transcript = transcript != null ? transcript : "";
            this.remainder = remainder != null ? remainder : "";
        }
    }

    private static volatile OfflineKwsEngine instance;

    private Model model;
    private Recognizer recognizer;
    private volatile boolean available = false;
    private volatile boolean initializedAttempted = false;
    private volatile String engineDetail = "uninitialized";
    private volatile String statusReason = "Chưa khởi tạo mô hình nhận diện từ khóa offline.";
    private volatile String activeGrammarKey = "";
    private volatile long audioFramesFed = 0L;
    private volatile long recognitionResults = 0L;
    private volatile long wakeMatches = 0L;
    private volatile long feedErrors = 0L;
    private volatile String lastHypothesis = "";
    private volatile String lastFeedError = "";

    private OfflineKwsEngine() {}

    public static OfflineKwsEngine getInstance() {
        if (instance == null) {
            synchronized (OfflineKwsEngine.class) {
                if (instance == null) {
                    instance = new OfflineKwsEngine();
                }
            }
        }
        return instance;
    }

    public boolean isAvailable() {
        return available && model != null && recognizer != null;
    }

    public String getEngineDetail() {
        return engineDetail;
    }

    public String getStatusReason() {
        return statusReason;
    }

    public synchronized boolean ensureInitialized(Context context, String customWakeWord) {
        if (context == null) {
            available = false;
            engineDetail = "error";
            statusReason = "Context null khi khởi tạo KWS offline.";
            return false;
        }
        String normWake = normalizeWakeKey(customWakeWord);
        if (available && model != null && recognizer != null) {
            if (!normWake.equals(activeGrammarKey)) {
                rebuildRecognizer(normWake);
            }
            return isAvailable();
        }
        if (initializedAttempted && !available && model == null) {
            // Allow retry only if model wasn't loaded yet
        }
        initializedAttempted = true;

        try {
            LibVosk.setLogLevel(LogLevel.WARNINGS);
        } catch (Throwable t) {
            available = false;
            engineDetail = "native_lib_unavailable";
            statusReason = "Không nạp được thư viện native libvosk (" + t.getClass().getSimpleName() + ": " + safeMsg(t) + ").";
            Log.w(TAG, statusReason);
            return false;
        }

        File targetDir = new File(context.getApplicationContext().getFilesDir(), ASSET_DIR);
        try {
            ensureAssetsUnpacked(context.getApplicationContext().getAssets(), ASSET_DIR, targetDir);
        } catch (Throwable t) {
            available = false;
            engineDetail = "asset_unpack_failed";
            statusReason = "Không giải nén được mô hình KWS Tiếng Việt từ assets: " + safeMsg(t);
            Log.w(TAG, statusReason);
            return false;
        }

        try {
            if (model != null) {
                try {
                    model.close();
                } catch (Exception ignored) {
                }
                model = null;
            }
            model = new Model(targetDir.getAbsolutePath());
        } catch (Throwable t) {
            available = false;
            engineDetail = "model_load_failed";
            statusReason = "Không tải được mô hình Vosk KWS (" + safeMsg(t) + ").";
            Log.w(TAG, statusReason);
            return false;
        }

        rebuildRecognizer(normWake);
        return isAvailable();
    }

    private synchronized void rebuildRecognizer(String normWakeKey) {
        if (model == null) {
            available = false;
            return;
        }
        if (recognizer != null) {
            try {
                recognizer.close();
            } catch (Exception ignored) {
            }
            recognizer = null;
        }

        String grammarJson = buildGrammarJson(normWakeKey);
        try {
            recognizer = new Recognizer(model, SAMPLE_RATE, grammarJson);
            available = true;
            activeGrammarKey = normWakeKey;
            engineDetail = "vosk-grammar";
            statusReason = "Đang chạy Local KWS offline (Vosk Grammar Tiếng Việt: vosk-model-small-vn-0.4).";
            return;
        } catch (Throwable grammarErr) {
            Log.w(TAG, "Grammar Recognizer unavailable, trying full-vocab Vietnamese Recognizer: " + safeMsg(grammarErr));
        }

        try {
            recognizer = new Recognizer(model, SAMPLE_RATE);
            available = true;
            activeGrammarKey = normWakeKey;
            engineDetail = "vosk-full-vi";
            statusReason = "Đang chạy Local KWS offline (Vosk Tiếng Việt toàn từ điển: vosk-model-small-vn-0.4).";
        } catch (Throwable fullErr) {
            available = false;
            engineDetail = "recognizer_init_failed";
            statusReason = "Khởi tạo Vosk Recognizer thất bại: " + safeMsg(fullErr);
            Log.w(TAG, statusReason);
        }
    }

    private String buildGrammarJson(String customWakeKey) {
        Set<String> phrases = new LinkedHashSet<>();
        phrases.add("ok trợ lý");
        phrases.add("ô kê trợ lý");
        phrases.add("okê trợ lý");
        phrases.add("hey vĩ lương");
        phrases.add("hây vĩ lương");
        phrases.add("vĩ lương ơi");
        phrases.add("chào vĩ lương");
        if (customWakeKey != null && customWakeKey.length() >= 2) {
            phrases.add(customWakeKey);
        }
        phrases.add("[unk]");
        JSONArray arr = new JSONArray();
        for (String p : phrases) {
            arr.put(p);
        }
        return arr.toString();
    }

    public synchronized KwsMatchResult feedAudio(short[] pcm, int length, String customWakeWord) {
        if (!isAvailable() || pcm == null || length <= 0) {
            return new KwsMatchResult(false, "", "");
        }
        try {
            audioFramesFed++;
            boolean utteranceDone = recognizer.acceptWaveForm(pcm, length);
            String jsonRaw = utteranceDone ? recognizer.getResult() : recognizer.getPartialResult();
            String field = utteranceDone ? "text" : "partial";
            String hypothesis = extractJsonField(jsonRaw, field);
            if (hypothesis.isEmpty()) {
                return new KwsMatchResult(false, "", "");
            }
            recognitionResults++;
            lastHypothesis = hypothesis;
            lastFeedError = "";

            // Partial hypotheses are unstable: a temporary "ok tro ly" may later
            // become "ok tro ly oi" or an unrelated sentence. Only confirm the wake
            // phrase after Vosk closes the utterance and returns its final transcript.
            if (!utteranceDone) {
                return new KwsMatchResult(false, hypothesis, "");
            }
            if (matchesOfflineWakePhrase(hypothesis, customWakeWord)) {
                wakeMatches++;
                String rem = AiForegroundService.extractAfterWakeWord(hypothesis);
                try {
                    recognizer.reset();
                } catch (Exception ignored) {
                }
                return new KwsMatchResult(true, hypothesis, rem);
            }
        } catch (Throwable t) {
            feedErrors++;
            lastFeedError = safeMsg(t);
            Log.w(TAG, "OfflineKws feedAudio error: " + lastFeedError);
        }
        return new KwsMatchResult(false, "", "");
    }

    public JSONObject getDiagnosticsJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("available", isAvailable());
            out.put("engineDetail", engineDetail);
            out.put("statusReason", statusReason);
            out.put("audioFramesFed", audioFramesFed);
            out.put("recognitionResults", recognitionResults);
            out.put("wakeMatches", wakeMatches);
            out.put("feedErrors", feedErrors);
            out.put("lastHypothesis", lastHypothesis);
            out.put("lastFeedError", lastFeedError);
        } catch (Exception ignored) {}
        return out;
    }

    public synchronized void reset() {
        if (recognizer != null) {
            try {
                recognizer.reset();
            } catch (Exception ignored) {
            }
        }
    }

    public synchronized void release() {
        available = false;
        if (recognizer != null) {
            try {
                recognizer.close();
            } catch (Exception ignored) {
            }
            recognizer = null;
        }
        if (model != null) {
            try {
                model.close();
            } catch (Exception ignored) {
            }
            model = null;
        }
    }

    public static boolean matchesOfflineWakePhrase(String hypothesis, String customWakeWord) {
        if (hypothesis == null || hypothesis.trim().isEmpty()) return false;

        // Wake phrases must begin at a token boundary at the start of the transcript.
        // A substring search such as contains("ok tro ly") can mistake the tail of an
        // ordinary word (for example, "...smoke tro ly") for the configured wake phrase.
        // Reuse the single authoritative matcher so Vosk and Android fallback agree.
        if (AiForegroundService.isExactWakeWord(hypothesis)) {
            return true;
        }

        String norm = stripAccentsLower(hypothesis)
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        // Keep the previously rejected politeness suffix rejected even for a custom
        // wake phrase that is otherwise a prefix match.
        if (norm.equals("ok tro ly oi") || norm.startsWith("ok tro ly oi ")) {
            return false;
        }
        String customNorm = stripAccentsLower(normalizeWakeKey(customWakeWord))
            .replaceAll("[,.!?;:]+", " ")
            .replaceAll("\\s+", " ")
            .trim();
        return customNorm.length() >= 2
            && (norm.equals(customNorm) || norm.startsWith(customNorm + " "));
    }

    private static String extractJsonField(String jsonRaw, String field) {
        if (jsonRaw == null || jsonRaw.isEmpty()) return "";
        try {
            JSONObject obj = new JSONObject(jsonRaw);
            String val = obj.optString(field, "");
            return val != null ? val.trim() : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String normalizeWakeKey(String raw) {
        if (raw == null) return "ok trợ lý";
        String s = raw.toLowerCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
        return s.isEmpty() ? "ok trợ lý" : s;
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

    private static void ensureAssetsUnpacked(AssetManager assets, String assetPath, File targetDir) throws IOException {
        String expectedVersion = readAssetText(assets, assetPath + "/" + VERSION_FILE);
        File installedVersionFile = new File(targetDir, VERSION_FILE);
        if (targetDir.exists() && installedVersionFile.exists()) {
            String installedVersion = readFileText(installedVersionFile);
            File amMdl = new File(targetDir, "am/final.mdl");
            File graph = new File(targetDir, "graph/HCLr.fst");
            File mfcc = new File(targetDir, "conf/mfcc.conf");
            File cmvn = new File(targetDir, "ivector/global_cmvn.stats");
            if (expectedVersion.equals(installedVersion)
                && amMdl.isFile() && amMdl.length() > 1000L
                && graph.isFile() && graph.length() > 100L
                && mfcc.isFile() && cmvn.isFile()) {
                return;
            }
        }
        deleteRecursive(targetDir);
        copyAssetFolder(assets, assetPath, targetDir);
    }

    private static void copyAssetFolder(AssetManager assets, String assetPath, File targetDir) throws IOException {
        String[] children = assets.list(assetPath);
        if (children == null || children.length == 0) {
            // File leaf
            File parent = targetDir.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                throw new IOException("Cannot create dir " + parent);
            }
            try (InputStream in = assets.open(assetPath);
                 FileOutputStream out = new FileOutputStream(targetDir)) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    out.write(buffer, 0, n);
                }
            }
            return;
        }
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw new IOException("Cannot create dir " + targetDir);
        }
        for (String child : children) {
            copyAssetFolder(assets, assetPath + "/" + child, new File(targetDir, child));
        }
    }

    private static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) {
                    deleteRecursive(c);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    private static String readAssetText(AssetManager assets, String path) {
        try (InputStream is = assets.open(path);
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line = br.readLine();
            return line != null ? line.trim() : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String readFileText(File f) {
        try (InputStream is = new FileInputStream(f);
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line = br.readLine();
            return line != null ? line.trim() : "";
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String safeMsg(Throwable t) {
        if (t == null) return "unknown";
        String m = t.getMessage();
        return (m != null && !m.trim().isEmpty()) ? m.trim() : t.getClass().getSimpleName();
    }
}
