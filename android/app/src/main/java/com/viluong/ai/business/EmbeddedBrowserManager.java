package com.viluong.ai.business;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ContextMenu;
import android.view.ViewGroup;
import android.view.MotionEvent;
import android.webkit.CookieManager;
import android.webkit.HttpAuthHandler;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import java.lang.ref.WeakReference;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Manages a single hardened native Android WebView docked inside MainActivity's
 * content FrameLayout so websites open directly inside Tab Assistant's Mini Browser.
 *
 * Security guarantees:
 * - Only https:// and http:// URLs are loaded in WebView (blocks javascript:, file:, data:, content:).
 * - SSL errors are ALWAYS cancelled via handler.cancel() — never bypassed.
 * - File/content access and mixed content are strictly disabled.
 * - Official app URI schemes (shopee://, lazada://, tiktok://, sendo://, intent://, etc.)
 *   are intercepted and surfaced to React with an allowlisted package hint instead of crashing.
 */
public final class EmbeddedBrowserManager {
    private static final EmbeddedBrowserManager INSTANCE = new EmbeddedBrowserManager();

    private static final Set<String> ALLOWED_APP_PACKAGES = new HashSet<>(Arrays.asList(
        "com.shopee.vn",
        "com.lazada.android",
        "com.ss.android.ugc.trill",
        "com.zhiliaoapp.musically",
        "com.sendo",
        "vn.tiki.app.tikiandroid",
        "com.google.android.youtube",
        "com.chotot.vn",
        "com.zing.zalo"
    ));

    private static final String[] BLOCK_OR_CAPTCHA_MARKERS = new String[] {
        "/verify/captcha",
        "/captcha",
        "verify/traffic",
        "challenges.cloudflare.com",
        "x5secdata",
        "/punish",
        "sec.lazada",
        "robot-check",
        "/validate_captcha",
        "security-check"
    };

    private static final String[] LOGIN_WALL_MARKERS = new String[] {
        "shopee.vn/buyer/login",
        "member.lazada.vn/user/login",
        "tiktok.com/login"
    };

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WeakReference<Activity> activityRef = new WeakReference<>(null);
    private WebView webView;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private FrameLayout fullscreenContainer;
    private String currentUrl = "";
    private String currentTitle = "";
    private boolean isVisible = false;
    private int boundX = 0;
    private int boundY = 0;
    private int boundWidth = 0;
    private int boundHeight = 0;
    private long lastScrollEventAt = 0L;
    private float tabSwipeStartX = 0f;
    private float tabSwipeStartY = 0f;
    private boolean tabSwipeTracking = false;
    private boolean tabSwipeDispatched = false;

    private EmbeddedBrowserManager() {
    }

    public static EmbeddedBrowserManager getInstance() {
        return INSTANCE;
    }

    private static String normalizeSafeWebUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > 2048) return null;
        Uri parsed;
        try {
            parsed = Uri.parse(trimmed);
        } catch (Exception ignored) {
            return null;
        }
        String scheme = parsed.getScheme();
        if (scheme == null) return null;
        String lowerScheme = scheme.toLowerCase(Locale.ROOT);
        if (!"https".equals(lowerScheme) && !"http".equals(lowerScheme)) {
            return null;
        }
        String host = parsed.getHost();
        if (host == null || host.trim().isEmpty()) {
            return null;
        }
        return trimmed;
    }

    private static String inferPackageHint(String url) {
        if (url == null) return "";
        String lower = url.toLowerCase(Locale.ROOT);
        if (lower.startsWith("shopee") || lower.contains("shopee.vn")) return "com.shopee.vn";
        if (lower.startsWith("lazada") || lower.contains("lazada.vn")) return "com.lazada.android";
        if (lower.startsWith("tiktok") || lower.startsWith("snssdk") || lower.contains("tiktok.com")) {
            return "com.ss.android.ugc.trill";
        }
        if (lower.startsWith("sendo") || lower.contains("sendo.vn")) return "com.sendo";
        if (lower.startsWith("tiki") || lower.contains("tiki.vn")) return "vn.tiki.app.tikiandroid";
        if (lower.startsWith("vnd.youtube") || lower.startsWith("youtube") || lower.contains("youtube.com") || lower.contains("youtu.be")) {
            return "com.google.android.youtube";
        }
        if (lower.contains("chotot.com")) return "com.chotot.vn";
        return "";
    }

    private static boolean containsAnyMarker(String url, String[] markers) {
        if (url == null || url.isEmpty()) return false;
        String lower = url.toLowerCase(Locale.ROOT);
        for (String marker : markers) {
            if (lower.contains(marker)) return true;
        }
        return false;
    }

    private void emitEventPayload(JSObject payload) {
        ViLuongBridgePlugin.emitEmbeddedBrowserEvent(payload);
    }

    private void emitEvent(String eventType, String url, String title, int progress, int errorCode, String description, String packageHint) {
        JSObject payload = new JSObject();
        payload.put("event", eventType);
        payload.put("url", url != null ? url : currentUrl);
        payload.put("title", title != null ? title : currentTitle);
        payload.put("progress", progress);
        payload.put("canGoBack", webView != null && webView.canGoBack());
        payload.put("canGoForward", webView != null && webView.canGoForward());
        payload.put("visible", isVisible);
        if (errorCode != 0) {
            payload.put("errorCode", errorCode);
        }
        if (description != null && !description.isEmpty()) {
            payload.put("description", description);
        }
        String hint = (packageHint != null && !packageHint.isEmpty()) ? packageHint : inferPackageHint(url != null ? url : currentUrl);
        if (!hint.isEmpty()) {
            payload.put("packageHint", hint);
        }
        ViLuongBridgePlugin.emitEmbeddedBrowserEvent(payload);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    /**
     * Shopee still serves a small number of legacy image/resource URLs through
     * HTTP on some pages. Keep strict mixed-content blocking for every other
     * site, and use WebView's compatibility policy only while the top-level
     * document is on an official Shopee domain. SSL certificate errors remain
     * strictly cancelled in onReceivedSslError().
     */
    private boolean isShopeeHost(String rawUrl) {
        try {
            String host = Uri.parse(rawUrl).getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            return host.equals("shopee.vn")
                || host.endsWith(".shopee.vn")
                || host.equals("shopee.com")
                || host.endsWith(".shopee.com")
                || host.equals("shopeemobile.com")
                || host.endsWith(".shopeemobile.com")
                || host.equals("susercontent.com")
                || host.endsWith(".susercontent.com");
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void applySiteWebSettings(WebView view, String rawUrl) {
        if (view == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return;
        try {
            WebSettings settings = view.getSettings();
            settings.setLoadsImagesAutomatically(true);
            settings.setBlockNetworkImage(false);
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
            settings.setMixedContentMode(
                isShopeeHost(rawUrl)
                    ? WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    : WebSettings.MIXED_CONTENT_NEVER_ALLOW
            );
        } catch (Throwable error) {
            android.util.Log.w("ViLuongWebView", "Could not apply site WebView settings", error);
        }
    }

    private WebView ensureWebView(Activity activity) {
        Activity prev = activityRef.get();
        if (webView != null && prev == activity && webView.getParent() != null) {
            return webView;
        }
        destroyInternal();
        activityRef = new WeakReference<>(activity);

        WebView wv = new WebView(activity) {
            @Override
            public boolean dispatchTouchEvent(MotionEvent event) {
                final int action = event.getActionMasked();
                if (action == MotionEvent.ACTION_DOWN) {
                    tabSwipeStartX = event.getX();
                    tabSwipeStartY = event.getY();
                    tabSwipeTracking = true;
                    tabSwipeDispatched = false;
                    // Reset before the page receives ACTION_DOWN. Top-document touchstart may re-enable;
                    // touches originating inside cross-origin iframes remain blocked by default.
                    evaluateJavascript("window.__vlTabSwipeAllowed=false", null);
                } else if (action == MotionEvent.ACTION_UP && tabSwipeTracking && !tabSwipeDispatched) {
                    final float dx = event.getX() - tabSwipeStartX;
                    final float dy = event.getY() - tabSwipeStartY;
                    final int width = Math.max(1, getWidth());
                    final float density = getResources().getDisplayMetrics().density;
                    final float edgeGuard = 24f * density;
                    if (Math.abs(dx) >= 72f * density && Math.abs(dx) > Math.abs(dy) * 1.35f
                        && tabSwipeStartX > edgeGuard && tabSwipeStartX < width - edgeGuard) {
                        // Do not steal gestures from horizontally scrollable website content.
                        // The page-level capture listener marks whether the touch began on such content.
                        evaluateJavascript("window.__vlTabSwipeAllowed === true", value -> {
                            if (Boolean.TRUE.toString().equals(value)) {
                                JSObject payload = new JSObject();
                                payload.put("event", "tab_swipe");
                                payload.put("direction", dx < 0 ? "next" : "previous");
                                payload.put("visible", isVisible);
                                emitEventPayload(payload);
                            }
                        });
                        tabSwipeDispatched = true;
                    }
                } else if (action == MotionEvent.ACTION_CANCEL) {
                    tabSwipeTracking = false;
                    tabSwipeDispatched = false;
                }
                if (action == MotionEvent.ACTION_UP) tabSwipeTracking = false;
                // Always let WebView receive the original stream: scrolling, links, forms and taps remain native.
                return super.dispatchTouchEvent(event);
            }

            @Override
            protected void onScrollChanged(int left, int top, int oldLeft, int oldTop) {
                super.onScrollChanged(left, top, oldLeft, oldTop);
                long now = SystemClock.uptimeMillis();
                if (isVisible && now - lastScrollEventAt >= 120L) {
                    lastScrollEventAt = now;
                    emitEvent("scroll", currentUrl, currentTitle, 0, 0, null, null);
                }
            }
        };
        wv.setBackgroundColor(Color.WHITE);
        wv.setVerticalScrollBarEnabled(true);
        wv.setHorizontalScrollBarEnabled(false);
        wv.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setGeolocationEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        // Do not let an image-loading flag inherited from a previous page leave
        // product images blank when the WebView is reused for another website.
        settings.setLoadsImagesAutomatically(true);
        settings.setBlockNetworkImage(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
        // Standard mobile Chrome-compatible UA token without spoofing desktop/bot headers
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && defaultUa.contains("; wv)")) {
            settings.setUserAgentString(defaultUa.replace("; wv)", ")"));
        }

        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                cm.setAcceptThirdPartyCookies(wv, true);
            }
        } catch (Throwable ignored) {
        }

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                emitEvent("progress", view.getUrl(), view.getTitle(), newProgress, 0, null, null);
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null && !"about:blank".equalsIgnoreCase(title)) {
                    currentTitle = title;
                    emitEvent("title", view.getUrl(), title, view.getProgress(), 0, null, null);
                }
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (view == null) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                if (customView != null) {
                    exitCustomViewInternal();
                }
                Activity act = activityRef.get();
                if (act == null || act.isFinishing() || act.isDestroyed()) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                ViewGroup contentRoot = act.findViewById(android.R.id.content);
                if (contentRoot == null) {
                    if (callback != null) callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                FloatingBubbleService.setHiddenForMediaFullscreen(true);
                setImmersiveVideoUi(act, true);
                FrameLayout container = new FrameLayout(act);
                container.setBackgroundColor(Color.BLACK);
                container.setClickable(true);
                container.addView(
                    view,
                    new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
                fullscreenContainer = container;
                contentRoot.addView(
                    container,
                    new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
                if (webView != null) {
                    webView.setVisibility(View.GONE);
                }
                emitEvent("fullscreen_enter", currentUrl, currentTitle, 100, 0, null, null);
            }

            @Override
            public void onHideCustomView() {
                exitCustomViewInternal();
            }
        });

        wv.setWebViewClient(new WebViewClient() {
            private boolean handleUrlNavigation(String rawUrl) {
                if (rawUrl == null || rawUrl.trim().isEmpty()) return true;
                String lower = rawUrl.trim().toLowerCase(Locale.ROOT);
                if (lower.startsWith("https://") || lower.startsWith("http://")) {
                    applySiteWebSettings(webView, rawUrl);
                    if (containsAnyMarker(rawUrl, BLOCK_OR_CAPTCHA_MARKERS)) {
                        currentUrl = rawUrl;
                        emitEvent(
                            "blocked_or_captcha",
                            rawUrl,
                            currentTitle,
                            100,
                            0,
                            "Nền tảng yêu cầu xác minh CAPTCHA hoặc kiểm tra bảo mật.",
                            inferPackageHint(rawUrl)
                        );
                    }
                    return false;
                }
                if (lower.startsWith("javascript:") || lower.startsWith("file:") || lower.startsWith("data:") || lower.startsWith("content:")) {
                    return true;
                }
                // App deep link or intent:// — never crash with ERR_UNKNOWN_URL_SCHEME; offer user-controlled prompt
                String pkgHint = inferPackageHint(rawUrl);
                if (lower.startsWith("intent://")) {
                    try {
                        Intent parsed = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME);
                        String fallbackUrl = parsed.getStringExtra("browser_fallback_url");
                        String parsedPkg = parsed.getPackage();
                        if (parsedPkg != null && ALLOWED_APP_PACKAGES.contains(parsedPkg)) {
                            pkgHint = parsedPkg;
                        }
                        if (fallbackUrl != null && normalizeSafeWebUrl(fallbackUrl) != null) {
                            currentUrl = fallbackUrl;
                        }
                    } catch (Exception ignored) {
                    }
                }
                emitEvent(
                    "app_link",
                    currentUrl,
                    currentTitle,
                    100,
                    0,
                    "Trang này yêu cầu chuyển sang ứng dụng chính thức để xem tiếp.",
                    pkgHint
                );
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return true;
                return handleUrlNavigation(request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlNavigation(url);
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && !"about:blank".equals(url)) {
                    currentUrl = url;
                    applySiteWebSettings(view, url);
                    emitEvent("started", url, currentTitle, 10, 0, null, null);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (url == null || "about:blank".equals(url)) return;
                currentUrl = url;
                if (view.getTitle() != null && !view.getTitle().trim().isEmpty()) {
                    currentTitle = view.getTitle().trim();
                }
                if (containsAnyMarker(url, BLOCK_OR_CAPTCHA_MARKERS)) {
                    emitEvent(
                        "blocked_or_captcha",
                        url,
                        currentTitle,
                        100,
                        0,
                        "Trang đang yêu cầu xác minh bảo mật (CAPTCHA). Bạn có thể mở bằng ứng dụng chính thức hoặc trình duyệt ngoài.",
                        inferPackageHint(url)
                    );
                } else if (containsAnyMarker(url, LOGIN_WALL_MARKERS)) {
                    emitEvent(
                        "login_required",
                        url,
                        currentTitle,
                        100,
                        0,
                        "Nền tảng yêu cầu đăng nhập tài khoản để xem đầy đủ sản phẩm.",
                        inferPackageHint(url)
                    );
                }
                view.evaluateJavascript("(function(){if(window.__vlTabSwipeHooked)return;window.__vlTabSwipeHooked=true;window.__vlTabSwipeAllowed=false;document.addEventListener('touchstart',function(e){var n=e.target;var blocked=!!(n&&n.closest&&n.closest('a,button,input,textarea,select,[role=button],[role=slider],[contenteditable=true],video,audio,iframe'));while(!blocked&&n&&n!==document.documentElement){var st=window.getComputedStyle(n);if((st.overflowX==='auto'||st.overflowX==='scroll')&&n.scrollWidth>n.clientWidth+4){blocked=true;break;}n=n.parentElement;}window.__vlTabSwipeAllowed=!blocked;},true);document.addEventListener('touchend',function(){setTimeout(function(){window.__vlTabSwipeAllowed=false;},350);},true);})();", null);
                emitEvent("finished", url, currentTitle, 100, 0, null, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request == null || !request.isForMainFrame()) return;
                int code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null ? error.getErrorCode() : -1;
                String desc = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null && error.getDescription() != null
                    ? error.getDescription().toString()
                    : "Không thể tải trang web.";
                String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                setVisibilityInternal(false);
                emitEvent("error", failingUrl, currentTitle, 100, code, desc, inferPackageHint(failingUrl));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request == null || errorResponse == null) return;
                int status = errorResponse.getStatusCode();
                if (!request.isForMainFrame()) {
                    String mime = errorResponse.getMimeType();
                    if (mime != null && mime.toLowerCase(Locale.ROOT).startsWith("image/")) {
                        try {
                            String host = request.getUrl() != null ? request.getUrl().getHost() : "unknown";
                            android.util.Log.w(
                                "ViLuongWebView",
                                "Product/image resource HTTP " + status + " from " + host
                            );
                        } catch (Throwable ignored) {
                        }
                    }
                    return;
                }
                if (status == 403 || status == 429 || status == 503) {
                    String failingUrl = request.getUrl() != null ? request.getUrl().toString() : currentUrl;
                    emitEvent(
                        "blocked_or_captcha",
                        failingUrl,
                        currentTitle,
                        100,
                        status,
                        "Website tạm giới hạn truy cập từ WebView (HTTP " + status + "). Hãy thử tải lại hoặc mở bằng ứng dụng chính thức.",
                        inferPackageHint(failingUrl)
                    );
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // Strictly cancel unsafe SSL requests — never call handler.proceed()
                if (handler != null) {
                    handler.cancel();
                }
                String failingUrl = error != null && error.getUrl() != null ? error.getUrl() : currentUrl;
                setVisibilityInternal(false);
                emitEvent(
                    "ssl_error",
                    failingUrl,
                    currentTitle,
                    100,
                    error != null ? error.getPrimaryError() : -200,
                    "Chứng chỉ bảo mật HTTPS của trang web không hợp lệ. Đã tự động chặn để bảo vệ an toàn.",
                    inferPackageHint(failingUrl)
                );
            }

            @Override
            public void onReceivedHttpAuthRequest(WebView view, HttpAuthHandler handler, String host, String realm) {
                if (handler != null) {
                    handler.cancel();
                }
            }
        });

        ViewGroup contentRoot = activity.findViewById(android.R.id.content);
        if (contentRoot != null) {
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                Math.max(1, boundWidth),
                Math.max(1, boundHeight)
            );
            lp.leftMargin = Math.max(0, boundX);
            lp.topMargin = Math.max(0, boundY);
            wv.setLayoutParams(lp);
            wv.setVisibility(View.GONE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                wv.setElevation(12f);
            }
            contentRoot.addView(wv);
        }

        wv.setOnCreateContextMenuListener(this::onCreateContextMenu);
        this.webView = wv;
        return wv;
    }

    private void onCreateContextMenu(ContextMenu menu, View view, ContextMenu.ContextMenuInfo menuInfo) {
        if (!(view instanceof WebView)) return;
        WebView target = (WebView) view;
        WebView.HitTestResult hit = target.getHitTestResult();
        if (hit == null) return;
        String mediaUrl = hit.getExtra();
        if (mediaUrl == null || !isDirectDownloadableMedia(mediaUrl)) return;
        menu.setHeaderTitle("Tệp media");
        menu.add("Tải về thiết bị").setOnMenuItemClickListener(item -> {
            enqueueDirectMediaDownload(target, mediaUrl);
            return true;
        });
    }

    private boolean isDirectDownloadableMedia(String rawUrl) {
        try {
            Uri uri = Uri.parse(rawUrl);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
            String full = rawUrl.toLowerCase(Locale.ROOT);
            if (!("https".equals(scheme) || "http".equals(scheme))) return false;
            if (host.contains("youtube.com") || host.contains("youtu.be") || host.contains("googlevideo.com")) return false;
            if (full.contains("widevine") || full.contains("playready") || full.contains("fairplay") || full.contains("drm") || full.contains("/license")) return false;
            return path.matches(".*\\.(mp4|webm|mov|mp3|m4a|aac|wav|ogg|jpg|jpeg|png|webp|gif|avif)$");
        } catch (Throwable ignored) { return false; }
    }

    private void enqueueDirectMediaDownload(WebView source, String rawUrl) {
        Activity activity = activityRef.get();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        try {
            DownloadManager manager = (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
            if (manager == null) throw new IllegalStateException("Android DownloadManager không khả dụng.");
            Uri uri = Uri.parse(rawUrl);
            String path = uri.getPath() == null ? "media" : uri.getPath();
            String name = path.substring(path.lastIndexOf('/') + 1);
            if (name.isEmpty()) name = "media-download";
            name = name.replaceAll("[^A-Za-z0-9._-]", "_");
            DownloadManager.Request request = new DownloadManager.Request(uri);
            request.setTitle(name);
            request.setDescription("Đang tải media về Download/ViLuongAI");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            String cookie = CookieManager.getInstance().getCookie(rawUrl);
            if (cookie != null && !cookie.isEmpty()) request.addRequestHeader("Cookie", cookie);
            String ua = source.getSettings().getUserAgentString();
            if (ua != null && !ua.isEmpty()) request.addRequestHeader("User-Agent", ua);
            if (source.getUrl() != null) request.addRequestHeader("Referer", source.getUrl());
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "ViLuongAI/" + name);
            manager.enqueue(request);
            android.widget.Toast.makeText(activity, "Đã bắt đầu tải: " + name, android.widget.Toast.LENGTH_SHORT).show();
        } catch (Throwable error) {
            new AlertDialog.Builder(activity)
                .setMessage("Không thể tải tệp trực tiếp: " + (error.getMessage() == null ? "Lỗi không xác định" : error.getMessage()))
                .setPositiveButton("Đóng", null).show();
        }
    }

    private void applyBoundsInternal(int x, int y, int width, int height) {
        boundX = Math.max(0, x);
        boundY = Math.max(0, y);
        boundWidth = Math.max(0, width);
        boundHeight = Math.max(0, height);
        if (webView == null) return;
        ViewGroup.LayoutParams rawLp = webView.getLayoutParams();
        if (rawLp instanceof FrameLayout.LayoutParams) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) rawLp;
            lp.leftMargin = boundX;
            lp.topMargin = boundY;
            lp.width = Math.max(1, boundWidth);
            lp.height = Math.max(1, boundHeight);
            webView.setLayoutParams(lp);
        }
        if (boundWidth < 40 || boundHeight < 40) {
            webView.setVisibility(View.GONE);
        } else if (isVisible) {
            webView.setVisibility(View.VISIBLE);
        }
    }

    private void setImmersiveVideoUi(Activity activity, boolean immersive) {
        try {
            Window window = activity.getWindow();
            if (window == null) return;
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller == null) return;
            if (immersive) {
                controller.hide(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars());
                controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            } else {
                controller.show(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.navigationBars());
            }
        } catch (Throwable error) {
            android.util.Log.w("ViLuongWebView", "Could not update immersive video system UI", error);
        }
    }

    private void exitCustomViewInternal() {
        try {
            if (fullscreenContainer != null) {
                ViewGroup parent = (ViewGroup) fullscreenContainer.getParent();
                if (parent != null) {
                    parent.removeView(fullscreenContainer);
                }
                fullscreenContainer.removeAllViews();
                fullscreenContainer = null;
            }
        } catch (Throwable ignored) {
            fullscreenContainer = null;
        }
        try {
            if (customViewCallback != null) {
                customViewCallback.onCustomViewHidden();
            }
        } catch (Throwable ignored) {
        }
        customViewCallback = null;
        customView = null;
        Activity activity = activityRef.get();
        FloatingBubbleService.setHiddenForMediaFullscreen(false);
        if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
            setImmersiveVideoUi(activity, false);
        }
        if (webView != null) {
            if (isVisible && boundWidth >= 40 && boundHeight >= 40) {
                webView.setVisibility(View.VISIBLE);
                webView.bringToFront();
            } else {
                webView.setVisibility(View.GONE);
            }
        }
        emitEvent("fullscreen_exit", currentUrl, currentTitle, 100, 0, null, null);
    }

    private void pauseMediaInWebViewInternal() {
        if (webView == null) return;
        try {
            webView.evaluateJavascript(
                "(function(){try{document.querySelectorAll('video,audio').forEach(function(m){try{m.pause();}catch(e){}});}catch(e){}})();",
                null
            );
        } catch (Throwable ignored) {
        }
    }

    public boolean exitFullscreenIfActive() {
        if (customView == null && fullscreenContainer == null) {
            return false;
        }
        mainHandler.post(this::exitCustomViewInternal);
        return true;
    }

    public void pauseEmbeddedMedia() {
        mainHandler.post(this::pauseMediaInWebViewInternal);
    }

    private void setVisibilityInternal(boolean visible) {
        isVisible = visible;
        if (webView == null) return;
        if (visible && boundWidth >= 40 && boundHeight >= 40) {
            if (customView == null) {
                webView.setVisibility(View.VISIBLE);
                webView.bringToFront();
            }
        } else {
            exitCustomViewInternal();
            pauseMediaInWebViewInternal();
            webView.setVisibility(View.GONE);
        }
    }

    public boolean open(Activity activity, String rawUrl, int x, int y, int width, int height) {
        String safeUrl = normalizeSafeWebUrl(rawUrl);
        if (activity == null || activity.isFinishing() || safeUrl == null) {
            return false;
        }
        mainHandler.post(() -> {
            try {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                WebView wv = ensureWebView(activity);
                applyBoundsInternal(x, y, width, height);
                setVisibilityInternal(true);
                if (!safeUrl.equals(currentUrl)) {
                    currentUrl = safeUrl;
                    applySiteWebSettings(wv, safeUrl);
                    wv.loadUrl(safeUrl);
                } else {
                    emitEvent("shown", currentUrl, currentTitle, wv.getProgress(), 0, null, null);
                }
            } catch (Throwable t) {
                emitEvent("error", safeUrl, currentTitle, 100, -1, "Không thể mở trình duyệt nội bộ trên thiết bị này.", inferPackageHint(safeUrl));
            }
        });
        return true;
    }

    public void setBounds(int x, int y, int width, int height, boolean visible) {
        mainHandler.post(() -> {
            try {
                applyBoundsInternal(x, y, width, height);
                setVisibilityInternal(visible);
            } catch (Throwable ignored) {
            }
        });
    }

    public void setVisible(boolean visible) {
        mainHandler.post(() -> {
            try {
                setVisibilityInternal(visible);
            } catch (Throwable ignored) {
            }
        });
    }

    public boolean goBackSyncState() {
        if (customView != null || fullscreenContainer != null) {
            mainHandler.post(this::exitCustomViewInternal);
            return true;
        }
        WebView wv = this.webView;
        boolean can = wv != null && isVisible && wv.canGoBack();
        if (can) {
            mainHandler.post(() -> {
                try {
                    if (webView != null && webView.canGoBack()) {
                        webView.goBack();
                    }
                } catch (Throwable ignored) {
                }
            });
        }
        return can;
    }

    public void goForward() {
        mainHandler.post(() -> {
            try {
                if (webView != null && webView.canGoForward()) {
                    webView.goForward();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void reload() {
        mainHandler.post(() -> {
            try {
                if (webView != null) {
                    setVisibilityInternal(true);
                    if (currentUrl != null && !currentUrl.isEmpty() && "about:blank".equals(webView.getUrl())) {
                        webView.loadUrl(currentUrl);
                    } else {
                        webView.reload();
                    }
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void close() {
        mainHandler.post(() -> {
            try {
                exitCustomViewInternal();
                pauseMediaInWebViewInternal();
                setVisibilityInternal(false);
                if (webView != null) {
                    webView.stopLoading();
                    webView.loadUrl("about:blank");
                }
                currentUrl = "";
                currentTitle = "";
            } catch (Throwable ignored) {
            }
        });
    }

    public void onActivityPause() {
        mainHandler.post(() -> {
            try {
                exitCustomViewInternal();
                pauseMediaInWebViewInternal();
                if (webView != null) {
                    webView.onPause();
                }
                // Persist Shopee/Lazada session cookies before the activity is backgrounded.
                // This flushes the existing cookie jar; it does not clear cookies or web storage.
                CookieManager cookieManager = CookieManager.getInstance();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    cookieManager.flush();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void onActivityResume() {
        mainHandler.post(() -> {
            try {
                if (webView != null) {
                    webView.onResume();
                }
            } catch (Throwable ignored) {
            }
        });
    }

    public void destroy() {
        mainHandler.post(this::destroyInternal);
    }

    private void destroyInternal() {
        try {
            isVisible = false;
            exitCustomViewInternal();
            pauseMediaInWebViewInternal();
            currentUrl = "";
            currentTitle = "";
            if (webView != null) {
                webView.stopLoading();
                ViewGroup parent = (ViewGroup) webView.getParent();
                if (parent != null) {
                    parent.removeView(webView);
                }
                webView.destroy();
                webView = null;
            }
        } catch (Throwable ignored) {
            webView = null;
        }
    }

    public static boolean openOfficialAppOrWeb(Activity activity, String packageName, String fallbackWebUrl) {
        if (activity == null) return false;
        String safeUrl = normalizeSafeWebUrl(fallbackWebUrl);
        PackageManager pm = activity.getPackageManager();
        if (packageName != null && ALLOWED_APP_PACKAGES.contains(packageName)) {
            if (safeUrl != null) {
                try {
                    Intent targeted = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
                    targeted.setPackage(packageName);
                    targeted.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (targeted.resolveActivity(pm) != null) {
                        activity.startActivity(targeted);
                        return true;
                    }
                } catch (Exception ignored) {
                }
            }
            try {
                Intent launch = pm.getLaunchIntentForPackage(packageName);
                if (launch != null) {
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(launch);
                    return true;
                }
            } catch (Exception ignored) {
            }
        }
        if (safeUrl != null) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
                viewIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                activity.startActivity(viewIntent);
                return true;
            } catch (Exception ignored) {
            }
        }
        return false;
    }
}
