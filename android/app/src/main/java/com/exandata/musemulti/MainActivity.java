package com.exandata.musemulti;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebViewClient;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.Toast;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import org.json.JSONArray;
import org.json.JSONObject;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

// Muse Multi Mirror — thin WebView wrapper around the laptop's /mirror page.
// The phone never gets Muse cookies/logins: it pairs with a one-time code,
// sends commands, and the laptop tile executes them (mirror/PROTOCOL.md).
// Sideload only, no Play Store.
public class MainActivity extends Activity {

    // Pure load-state tracker (no Android types, unit-testable on the VM).
    // v1.0.33 root-cause fix: onPageFinished fires even for a FAILED main
    // navigation (server off), and the old code cleared the offline UI
    // unconditionally there — Connect bounced back to setup with no error
    // and no Retry. Now a failed main-frame load is tracked per navigation
    // and the error UI is cleared ONLY after a confirmed successful finish
    // of that same load.
    static final class LoadTracker {
        static final int FINISH_IGNORE = 0;   // about:blank / stale load
        static final int FINISH_SUCCESS = 1;  // confirmed success: clear error UI
        static final int FINISH_FAILED = 2;   // failed load: KEEP error UI
        int seq = 0;
        String pendingUrl = "";
        boolean hardFailed = false;  // onReceivedError / HTTP error, main frame
        boolean timedOut = false;    // no finish within the timeout window
        boolean finished = false;    // confirmed success

        int begin(String url) {
            seq++;
            pendingUrl = url == null ? "" : url;
            hardFailed = false;
            timedOut = false;
            finished = false;
            return seq;
        }
        void onPageStarted(String url) {
            // Follow redirects of the current load only.
            if (url != null && (url.startsWith("http://") || url.startsWith("https://"))
                    && !finished && !hardFailed) pendingUrl = url;
        }
        void onMainFrameError() { hardFailed = true; }
        void onMainFrameHttpError(int statusCode) { if (statusCode >= 400) hardFailed = true; }
        // Returns true when the timeout should surface the offline UI.
        boolean onTimeout(int forSeq) {
            if (forSeq != seq || finished || hardFailed) return false;
            timedOut = true;
            return true;
        }
        int onPageFinished(String url) {
            if (url == null || url.isEmpty() || url.startsWith("about:")) return FINISH_IGNORE;
            if (hardFailed) return FINISH_FAILED; // error page finish: never clear
            finished = true;
            timedOut = false;
            return FINISH_SUCCESS;
        }
        boolean offlineVisible() { return hardFailed || timedOut; }
    }

    // ---- v1.0.43 in-app self-update (pure logic, VM unit-testable) ----
    // Checks GitHub releases of MRShaonY/muse-multi-account for the QA
    // APK asset + its .sha256 asset. Install is REFUSED unless: SHA-256
    // matches the published .sha256, signer cert equals the pinned QA
    // cert, package matches, and versionCode is strictly greater
    // (monotonic, no downgrade). Same package+signer upgrade preserves
    // app data (pairing token, drafts, WebView cache untouched).
    static final class UpdateLogic {
        static final String EXPECTED_CERT_SHA256 =
            "017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06";
        static final String RELEASES_API =
            "https://api.github.com/repos/MRShaonY/muse-multi-account/releases/latest";
        // v1.0.47: basic check must not depend on api.github.com (60/h
        // unauthenticated rate limit, shared/NAT IPs hit HTTP 403).
        // github.com/releases/latest 302-redirects to /releases/tag/vX.Y.Z
        // with no API quota; asset URLs are constructed from the tag.
        static final String RELEASES_LATEST_WEB =
            "https://github.com/MRShaonY/muse-multi-account/releases/latest";
        static final String RELEASE_DOWNLOAD_BASE =
            "https://github.com/MRShaonY/muse-multi-account/releases/download/";
        static boolean isRateLimited(int httpStatus) {
            return httpStatus == 403 || httpStatus == 429;
        }
        // ".../releases/tag/v1.0.47" -> "1.0.47"; null when no tag.
        static String parseTagVersion(String location) {
            if (location == null) return null;
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("/releases/tag/v?(\\d+\\.\\d+\\.\\d+)").matcher(location);
            return m.find() ? m.group(1) : null;
        }
        static String apkAssetName(String version) {
            return "Muse-Multi-Mirror-" + version + "-qa.apk";
        }
        static String apkUrlForVersion(String version) {
            return RELEASE_DOWNLOAD_BASE + "v" + version + "/" + apkAssetName(version);
        }
        static String shaUrlForVersion(String version) {
            return apkUrlForVersion(version) + ".sha256";
        }
        // Resume auto-continue decision (pure): only when a verified APK
        // is pending AND install permission is now granted.
        static boolean shouldAutoContinueInstall(boolean pendingVerified,
                boolean canInstall) {
            return pendingVerified && canInstall;
        }
        // v1.0.76: a persisted pending-install name is only ever the
        // exact asset basename for its version — no separators, no
        // traversal, no swapped filename.
        // v1.0.77 HTTPS + GitHub hosts only for every update fetch
        // (initial URL and every redirect hop).
        static boolean isAllowedUpdateUrl(String url) {
            if (url == null) return false;
            try {
                java.net.URL u = new java.net.URL(url);
                if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
                String h = u.getHost() == null ? "" : u.getHost().toLowerCase();
                return h.equals("github.com") || h.equals("api.github.com")
                    || h.equals("release-assets.githubusercontent.com")
                    || h.equals("objects.githubusercontent.com");
            } catch (Exception e) { return false; }
        }
        // v1.0.77 APK + SHA must be the exact pair for the SAME
        // version (the API fallback used to pick any APK asset and
        // any .sha256 independently — mismatched versions possible).
        static boolean isExactAssetPair(String apkName, String shaName,
                String version) {
            return version != null
                && apkAssetName(version).equals(apkName)
                && (apkAssetName(version) + ".sha256").equals(shaName);
        }
        static final long MAX_TEXT_BYTES = 1024 * 1024; // API JSON / .sha256
        static final long MAX_APK_BYTES = 50L * 1024 * 1024;
        static boolean withinCap(long bytes, long cap) {
            return bytes >= 0 && bytes <= cap;
        }
        static boolean isSafePendingName(String name, String version) {
            return name != null && version != null
                && name.equals(apkAssetName(version))
                && name.indexOf('/') < 0 && name.indexOf('\\') < 0
                && !name.contains("..");
        }
        // "1.0.43" -> 1043 (1000+patch); -1 when unparsable.
        static int versionCodeOf(String versionName) {
            if (versionName == null) return -1;
            String v = versionName.trim().replaceFirst("^v", "");
            String[] parts = v.split("\\.");
            if (parts.length != 3) return -1;
            try {
                int major = Integer.parseInt(parts[0]);
                int minor = Integer.parseInt(parts[1]);
                int patch = Integer.parseInt(parts[2].replaceAll("[^0-9].*$", ""));
                if (major < 0 || minor < 0 || patch < 0) return -1;
                return major * 100000 + minor * 1000 + 1000 + patch - 100000;
                // 1.0.x -> 1000+x exactly as packaged (1000+patch)
            } catch (NumberFormatException e) { return -1; }
        }
        static String versionNameOfAsset(String assetName) {
            if (assetName == null) return null;
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("Muse-Multi-Mirror-(\\d+\\.\\d+\\.\\d+)-qa\\.apk$")
                .matcher(assetName);
            return m.find() ? m.group(1) : null;
        }
        static boolean isNewer(int candidateCode, int currentCode) {
            return candidateCode > currentCode && candidateCode > 0;
        }
        static String parseSha256File(String content) {
            if (content == null) return null;
            java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("(?i)\\b([0-9a-f]{64})\\b").matcher(content);
            return m.find() ? m.group(1).toLowerCase() : null;
        }
        static String hex(byte[] bytes) {
            StringBuilder sb = new StringBuilder();
            for (byte b : bytes) sb.append(String.format("%02x", b));
            return sb.toString();
        }
        // Returns null when install may proceed, else a plain reason key.
        static String refuseReason(int currentCode, int candidateCode,
                String expectedSha, String actualSha,
                String actualCertSha, String candidatePackage, String ownPackage) {
            if (candidateCode <= 0) return "bad-version";
            if (!isNewer(candidateCode, currentCode)) return "downgrade-or-same";
            if (expectedSha == null || actualSha == null
                    || !expectedSha.equalsIgnoreCase(actualSha)) return "hash-mismatch";
            if (actualCertSha == null
                    || !EXPECTED_CERT_SHA256.equalsIgnoreCase(actualCertSha)) return "signer-mismatch";
            if (candidatePackage == null || !candidatePackage.equals(ownPackage)) return "package-mismatch";
            return null;
        }
    }

    private static final long LOAD_TIMEOUT_MS = 8000;

    private WebView web;
    private LinearLayout setup;
    private EditText urlInput;
    private TextView status;
    private Button retry;
    private String currentUrl = "";
    private SharedPreferences prefs;
    private final LoadTracker tracker = new LoadTracker();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Runnable timeoutRunnable;
    private TextView updateStatus;
    private ProgressBar updateProgress;
    private LinearLayout updateBar;
    private boolean updateBusy = false;
    private long lastUpdateCheckAt = 0;
    // v1.0.47: verified APK waiting on install permission; auto-continues
    // on resume once granted (mirrored in prefs for process death).
    private java.io.File pendingInstallApk;
    private String pendingInstallVersion;
    private String pendingInstallSha; // v1.0.76 expected SHA, re-verified before install
    private boolean awaitingInstallPermission = false;
    private BroadcastReceiver installReceiver;

    // Emulator-only URL (10.0.2.2 = host loopback alias) must not be shown
    // as a hint on real phones, where it can never work.
    static boolean isEmulator() {
        String fp = Build.FINGERPRINT == null ? "" : Build.FINGERPRINT;
        String model = Build.MODEL == null ? "" : Build.MODEL;
        String manufacturer = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER;
        String brand = Build.BRAND == null ? "" : Build.BRAND;
        String device = Build.DEVICE == null ? "" : Build.DEVICE;
        String product = Build.PRODUCT == null ? "" : Build.PRODUCT;
        return fp.startsWith("generic") || fp.startsWith("unknown")
                || model.contains("google_sdk") || model.contains("Emulator")
                || model.contains("Android SDK built for")
                || manufacturer.contains("Genymotion")
                || (brand.startsWith("generic") && device.startsWith("generic"))
                || product.contains("sdk_gphone") || product.contains("sdk_google")
                || product.contains("google_sdk") || product.contains("emulator");
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("mirror", MODE_PRIVATE);
        boolean emulator = isEmulator();

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        setup = new LinearLayout(this);
        setup.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        setup.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Muse Multi Mirror\nLaptop server URL:");
        title.setTextSize(16);
        setup.addView(title);

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        if (emulator) {
            urlInput.setHint("http://10.0.2.2:4780/mirror");
            urlInput.setText(prefs.getString("url", "http://10.0.2.2:4780/mirror"));
        } else {
            // Real phone: no emulator URL anywhere. Laptop Wi-Fi URL from
            // Settings (LAN on, same Wi-Fi).
            urlInput.setHint("http://192.168.x.x:4780/mirror");
            urlInput.setText(prefs.getString("url", ""));
        }
        setup.addView(urlInput);

        Button connect = new Button(this);
        connect.setText("Connect / সংযোগ করুন");
        connect.setOnClickListener(v -> connectFromInput());
        setup.addView(connect);

        TextView hint = new TextView(this);
        if (emulator) {
            // 10.0.2.2 is the emulator's alias for the host PC loopback, so
            // it reaches the laptop's localhost-only server with LAN OFF.
            hint.setText("Emulator: http://10.0.2.2:4780/mirror reaches the laptop "
                    + "loopback — LAN can stay OFF in laptop Settings (adb reverse also works). "
                    + "Then pair with your Muse Multi ID + the code shown on the laptop. "
                    + "Work runs on the laptop — no Muse login is copied to this phone.");
        } else {
            hint.setText("Real phone: turn LAN ON in Muse Multi Settings on the laptop, "
                    + "keep phone and laptop on the same Wi-Fi, allow Muse Multi on Private "
                    + "networks if Windows Firewall asks, and enter the Wi-Fi URL shown in Settings. "
                    + "Then pair with your Muse Multi ID + the code shown on the laptop. "
                    + "Work runs on the laptop — no Muse login is copied to this phone.");
        }
        setup.addView(hint);

        status = new TextView(this);
        status.setText("");
        setup.addView(status);

        retry = new Button(this);
        retry.setText("Retry / আবার চেষ্টা করুন");
        retry.setVisibility(View.GONE);
        // Retry uses the (editable) URL field, so a corrected URL works too.
        retry.setOnClickListener(v -> connectFromInput());
        setup.addView(retry);
        root.addView(setup);

        // v1.0.43 self-update bar (hidden until check/manual/update).
        updateBar = new LinearLayout(this);
        updateBar.setOrientation(LinearLayout.VERTICAL);
        updateBar.setPadding(pad, pad / 2, pad, pad / 2);
        updateStatus = new TextView(this);
        updateBar.addView(updateStatus);
        updateProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        updateProgress.setMax(100);
        updateProgress.setVisibility(View.GONE);
        updateBar.addView(updateProgress);
        Button updateBtn = new Button(this);
        updateBtn.setText("Update app / অ্যাপ আপডেট");
        updateBtn.setOnClickListener(v -> checkForUpdate(true));
        updateBar.addView(updateBtn);
        updateBar.setVisibility(View.GONE);
        root.addView(updateBar);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // pairing session + pending command survive restart
        // Mirror page 'Update app' button bridge: triggers a check only,
        // exposes no data. In a plain browser the page shows a note.
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void checkForUpdate() {
                runOnUiThread(() -> MainActivity.this.checkForUpdate(true));
            }
            @JavascriptInterface public String versionName() { return currentVersionName(); }
        }, "MuseMultiAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                tracker.onPageStarted(url);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && !request.isForMainFrame()) return;
                tracker.onMainFrameError();
                showOffline();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request != null && !request.isForMainFrame()) return;
                tracker.onMainFrameHttpError(response == null ? 0 : response.getStatusCode());
                if (tracker.offlineVisible()) showOffline();
            }
            @Override public void onPageFinished(WebView view, String url) {
                int result = tracker.onPageFinished(url);
                if (result == LoadTracker.FINISH_SUCCESS) {
                    cancelTimeout();
                    status.setText("");
                    retry.setVisibility(View.GONE);
                    setup.setVisibility(View.GONE);
                    web.setVisibility(View.VISIBLE);
                } else if (result == LoadTracker.FINISH_FAILED) {
                    // Failed load's finish event: error UI stays. This is
                    // the exact v1.0.32 bug — never clear it here.
                    showOffline();
                }
            }
        });
        web.setVisibility(View.GONE);
        root.addView(web, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);

        String saved = prefs.getString("url", "");
        if (!saved.isEmpty()) openMirror(saved);
        checkForUpdate(false); // launch check (quiet unless update found)
    }

    @Override protected void onResume() {
        super.onResume();
        // v1.0.47: returning from install-permission settings with a
        // verified APK pending continues the install automatically.
        maybeAutoContinueInstall();
        // Resume check, throttled to once per 30 min.
        if (System.currentTimeMillis() - lastUpdateCheckAt > 30 * 60 * 1000L) {
            checkForUpdate(false);
        }
    }

    private void connectFromInput() {
        hideKeyboard();
        String url = urlInput.getText().toString().trim();
        if (url.isEmpty()) url = currentUrl;
        if (url.isEmpty()) return;
        if (!url.startsWith("http://") && !url.startsWith("https://")) url = "http://" + url;
        if (!url.contains("/mirror")) url = url.replaceAll("/+$", "") + "/mirror";
        prefs.edit().putString("url", url).apply();
        openMirror(url);
    }

    private void showOffline() {
        cancelTimeout();
        web.setVisibility(View.GONE);
        setup.setVisibility(View.VISIBLE);
        retry.setVisibility(View.VISIBLE);
        // URL stays visible and editable for correction + Retry.
        if (!currentUrl.isEmpty() && !currentUrl.equals(urlInput.getText().toString().trim())) {
            urlInput.setText(currentUrl);
        }
        status.setText("Server unreachable / সার্ভার পাওয়া যাচ্ছে না — check Muse Multi is open "
                + "and logged in on the laptop, mirror Listening in Settings, and the URL/port "
                + "above (you can edit it). Then Retry.");
    }

    private void cancelTimeout() {
        if (timeoutRunnable != null) {
            handler.removeCallbacks(timeoutRunnable);
            timeoutRunnable = null;
        }
    }

    private void hideKeyboard() {
        // v1.0.31: keyboard must not cover pairing controls after Connect.
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            View focus = getCurrentFocus();
            if (imm != null && focus != null) imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
            if (urlInput != null) urlInput.clearFocus();
        } catch (Exception ignored) {}
    }

    private void openMirror(String url) {
        hideKeyboard();
        currentUrl = url;
        final int seq = tracker.begin(url);
        status.setText("");
        retry.setVisibility(View.GONE);
        setup.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        cancelTimeout();
        timeoutRunnable = () -> {
            // No finish in ~8s: surface unreachable + Retry instead of
            // hanging on a blank WebView. A late real success still clears.
            if (tracker.onTimeout(seq)) showOffline();
        };
        handler.postDelayed(timeoutRunnable, LOAD_TIMEOUT_MS);
        web.loadUrl(url);
    }


    // ---------------- v1.0.43 self-update implementation ----------------
    private String currentVersionName() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionName == null ? "?" : pi.versionName;
        } catch (Exception e) { return "?"; }
    }
    private int currentVersionCode() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return (int) (Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
        } catch (Exception e) { return UpdateLogic.versionCodeOf(currentVersionName()); }
    }
    private void showUpdateStatus(String text) {
        runOnUiThread(() -> {
            updateBar.setVisibility(View.VISIBLE);
            updateStatus.setText(text);
        });
    }
    static final class HttpStatusException extends Exception {
        final int code;
        HttpStatusException(int code) { super("HTTP " + code); this.code = code; }
    }
    // v1.0.77 manual redirects: every hop must stay HTTPS on a
    // GitHub host; HttpURLConnection auto-follow is disabled.
    private HttpURLConnection openAllowed(String url, String method)
            throws Exception {
        String current = url;
        for (int hop = 0; hop <= 5; hop++) {
            if (!UpdateLogic.isAllowedUpdateUrl(current)) {
                throw new Exception("update URL refused (not HTTPS/GitHub host)");
            }
            HttpURLConnection c =
                (HttpURLConnection) new URL(current).openConnection();
            c.setInstanceFollowRedirects(false);
            if (method != null) c.setRequestMethod(method);
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setRequestProperty("User-Agent",
                "MuseMultiMirror/" + currentVersionName());
            c.setConnectTimeout(10000); c.setReadTimeout(30000);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) throw new HttpStatusException(code);
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return c;
        }
        throw new Exception("too many redirects");
    }
    private String httpGetText(String url) throws Exception {
        HttpURLConnection c = openAllowed(url, "GET");
        try {
            int code = c.getResponseCode();
            if (code >= 400) throw new HttpStatusException(code);
            if (!UpdateLogic.withinCap(Math.max(0, c.getContentLengthLong()),
                    UpdateLogic.MAX_TEXT_BYTES)
                    && c.getContentLengthLong() > 0) {
                throw new Exception("update text over size cap");
            }
            try (InputStream in = c.getInputStream()) {
                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192]; int n; long total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (!UpdateLogic.withinCap(total, UpdateLogic.MAX_TEXT_BYTES)) {
                        throw new Exception("update text over size cap");
                    }
                    out.write(buf, 0, n);
                }
                return out.toString("UTF-8");
            }
        } finally { c.disconnect(); }
    }
    // v1.0.47: latest version via github.com 302 redirect (no API quota).
    // Returns version string or null; throws on network failure.
    private String latestVersionViaRedirect() throws Exception {
        HttpURLConnection c = (HttpURLConnection)
            new URL(UpdateLogic.RELEASES_LATEST_WEB).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "MuseMultiMirror/" + currentVersionName());
        c.setConnectTimeout(10000); c.setReadTimeout(15000);
        try {
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                return UpdateLogic.parseTagVersion(c.getHeaderField("Location"));
            }
            if (code >= 400) throw new HttpStatusException(code);
            return null;
        } finally { c.disconnect(); }
    }
    private boolean httpHeadOk(String url) {
        try {
            HttpURLConnection c = openAllowed(url, "HEAD");
            int code = c.getResponseCode();
            c.disconnect();
            return code >= 200 && code < 400;
        } catch (Exception e) { return false; }
    }
    private void maybeAutoContinueInstall() {
        if (pendingInstallApk == null) {
            String name = prefs.getString("pendingInstallName", "");
            String ver = prefs.getString("pendingInstallVersion", "");
            String sha = prefs.getString("pendingInstallSha", "");
            // v1.0.76: basename must be the exact asset name for the
            // version and the file must canonically live in updates/.
            if (UpdateLogic.isSafePendingName(name, ver) && !sha.isEmpty()) {
                try {
                    java.io.File dir = new java.io.File(getFilesDir(), "updates");
                    java.io.File f = new java.io.File(dir, name);
                    if (f.exists() && dir.getCanonicalPath().equals(
                            f.getCanonicalFile().getParent())) {
                        pendingInstallApk = f;
                        pendingInstallVersion = ver;
                        pendingInstallSha = sha;
                        awaitingInstallPermission = true;
                    }
                } catch (Exception ignored) {}
            }
        }
        boolean canInstall = Build.VERSION.SDK_INT < 26
            || getPackageManager().canRequestPackageInstalls();
        if (UpdateLogic.shouldAutoContinueInstall(
                awaitingInstallPermission && pendingInstallApk != null
                    && pendingInstallApk.exists(), canInstall)) {
            awaitingInstallPermission = false;
            // v1.0.76: RE-VERIFY SHA-256 + signer + package + version
            // immediately before installing a pending APK — the file
            // sat on disk while permission was granted and must not
            // be trusted from the earlier check alone.
            final java.io.File apk = pendingInstallApk;
            final String ver = pendingInstallVersion;
            final String sha = pendingInstallSha;
            new Thread(() -> {
                String refuse = verifyApkFile(apk, sha);
                runOnUiThread(() -> {
                    if (refuse != null) {
                        clearPendingInstall();
                        showUpdateStatus("Update refused (" + refuse
                            + ") — not installed. Current v" + currentVersionName()
                            + " / আপডেট বাতিল (" + refuse + ") — ইনস্টল হয়নি।");
                        return;
                    }
                    showUpdateStatus("Verified v" + ver
                        + " (SHA-256 + signer OK). Installing…"
                        + " / যাচাই ঠিক আছে। ইনস্টল হচ্ছে…");
                    installApk(apk, ver, sha);
                });
            }).start();
        }
    }
    // SHA-256 + signer + package + monotonic versionCode, or a reason.
    private String verifyApkFile(File dest, String expectedSha) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new FileInputStream(dest)) {
                byte[] buf = new byte[16384]; int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            String actualSha = UpdateLogic.hex(md.digest());
            PackageManager pm = getPackageManager();
            int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
            PackageInfo archive = pm.getPackageArchiveInfo(dest.getAbsolutePath(), flags);
            String certSha = null; int candCode = -1; String candPkg = null;
            if (archive != null) {
                candPkg = archive.packageName;
                candCode = (int) (Build.VERSION.SDK_INT >= 28
                    ? archive.getLongVersionCode() : archive.versionCode);
                Signature[] sigs = null;
                if (Build.VERSION.SDK_INT >= 28 && archive.signingInfo != null) {
                    sigs = archive.signingInfo.getApkContentsSigners();
                } else if (archive.signatures != null) sigs = archive.signatures;
                if (sigs != null && sigs.length > 0) {
                    certSha = UpdateLogic.hex(MessageDigest.getInstance("SHA-256")
                        .digest(sigs[0].toByteArray()));
                }
            }
            return UpdateLogic.refuseReason(currentVersionCode(), candCode,
                expectedSha, actualSha, certSha, candPkg, getPackageName());
        } catch (Exception e) {
            return "verify-failed";
        }
    }
    private void clearPendingInstall() {
        pendingInstallApk = null;
        pendingInstallVersion = null;
        pendingInstallSha = null;
        awaitingInstallPermission = false;
        prefs.edit().remove("pendingInstallName")
            .remove("pendingInstallVersion").remove("pendingInstallSha").apply();
    }
    // manual=true: always report result. Quiet launch/resume: only
    // surface the bar when a newer verified-candidate release exists.
    private void checkForUpdate(boolean manual) {
        if (updateBusy) { if (manual) showUpdateStatus("Update check already running… / আপডেট যাচাই চলছে…"); return; }
        updateBusy = true;
        lastUpdateCheckAt = System.currentTimeMillis();
        if (manual) showUpdateStatus("Checking for update… current v" + currentVersionName()
            + " / আপডেট যাচাই হচ্ছে… বর্তমান v" + currentVersionName());
        new Thread(() -> {
            boolean rateLimited = false;
            try {
                String apkName = null, apkUrl = null, shaUrl = null, avail = null;
                // v1.0.47 primary: github.com redirect, no API quota.
                try {
                    String v = latestVersionViaRedirect();
                    if (v != null) {
                        avail = v;
                        apkName = UpdateLogic.apkAssetName(v);
                        apkUrl = UpdateLogic.apkUrlForVersion(v);
                        shaUrl = UpdateLogic.shaUrlForVersion(v);
                        if (!httpHeadOk(apkUrl)) { apkName = null; apkUrl = null; }
                    }
                } catch (HttpStatusException e) {
                    if (UpdateLogic.isRateLimited(e.code)) rateLimited = true;
                } catch (Exception ignored) { /* fall through to API */ }
                // Fallback: GitHub API (asset list from the release).
                if (apkName == null && !rateLimited) {
                    try {
                        JSONObject rel = new JSONObject(httpGetText(UpdateLogic.RELEASES_API));
                        // v1.0.77 exact same-version pair only: tag
                        // version decides both asset names + URLs.
                        String tag = rel.optString("tag_name", "")
                            .replaceFirst("^v", "");
                        JSONArray assets = rel.optJSONArray("assets");
                        String foundApk = null, foundApkUrl = null;
                        String foundSha = null, foundShaUrl = null;
                        if (assets != null) for (int i = 0; i < assets.length(); i++) {
                            JSONObject a = assets.optJSONObject(i);
                            if (a == null) continue;
                            String name = a.optString("name", "");
                            String dl = a.optString("browser_download_url", "");
                            if (!UpdateLogic.isAllowedUpdateUrl(dl)) continue;
                            if (name.equals(UpdateLogic.apkAssetName(tag))) {
                                foundApk = name; foundApkUrl = dl;
                            } else if (name.equals(
                                    UpdateLogic.apkAssetName(tag) + ".sha256")) {
                                foundSha = name; foundShaUrl = dl;
                            }
                        }
                        if (UpdateLogic.isExactAssetPair(foundApk, foundSha, tag)) {
                            apkName = foundApk; apkUrl = foundApkUrl;
                            shaUrl = foundShaUrl; avail = tag;
                        }
                    } catch (HttpStatusException e) {
                        if (UpdateLogic.isRateLimited(e.code)) rateLimited = true;
                        else throw e;
                    }
                }
                if (apkName == null || apkUrl == null || apkUrl.isEmpty()) {
                    if (manual) showUpdateStatus(rateLimited
                        ? "Update check rate-limited by GitHub (shared network). "
                            + "Try again in a few minutes. Current v" + currentVersionName()
                            + " / GitHub রেট-লিমিট করেছে (শেয়ার্ড নেটওয়ার্ক)। কিছুক্ষণ পরে আবার চেষ্টা করুন। বর্তমান v"
                            + currentVersionName()
                        : "No APK in the latest GitHub release yet. Current v"
                            + currentVersionName() + " / সর্বশেষ রিলিজে এখনো APK নেই। বর্তমান v" + currentVersionName());
                    return;
                }
                int availCode = UpdateLogic.versionCodeOf(avail);
                int curCode = currentVersionCode();
                if (!UpdateLogic.isNewer(availCode, curCode)) {
                    if (manual) showUpdateStatus("Up to date: v" + currentVersionName()
                        + " (latest APK v" + avail + ") / হালনাগাদ আছে: v" + currentVersionName());
                    return;
                }
                final String fApkName = apkName, fApkUrl = apkUrl, fShaUrl = shaUrl, fAvail = avail;
                runOnUiThread(() -> new AlertDialog.Builder(this)
                    .setTitle("Update available / আপডেট আছে")
                    .setMessage("Current v" + currentVersionName() + " → available v" + fAvail
                        + "\nDownload inside the app, verify SHA-256 + signer, then install."
                        + " Pairing, drafts and data stay as they are."
                        + "\nবর্তমান v" + currentVersionName() + " → নতুন v" + fAvail
                        + "\nঅ্যাপের ভেতরেই ডাউনলোড হবে, SHA-256 ও সাইনার যাচাই করে ইনস্টল হবে।"
                        + " পেয়ারিং, ড্রাফট ও ডেটা আগের মতোই থাকবে।")
                    .setPositiveButton("Download & install / ডাউনলোড ও ইনস্টল",
                        (d, w) -> downloadAndInstall(fApkName, fApkUrl, fShaUrl, fAvail))
                    .setNegativeButton("Later / পরে", null)
                    .show());
            } catch (HttpStatusException e) {
                if (manual) showUpdateStatus(UpdateLogic.isRateLimited(e.code)
                    ? "Update check rate-limited by GitHub (shared network). "
                        + "Try again in a few minutes. Current v" + currentVersionName()
                        + " / GitHub রেট-লিমিট করেছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।"
                    : "Update check failed (HTTP " + e.code + "). Current v"
                        + currentVersionName() + " / আপডেট যাচাই ব্যর্থ (HTTP " + e.code + ")।");
            } catch (Exception e) {
                if (manual) showUpdateStatus("Update check failed (network?). Current v"
                    + currentVersionName() + " / আপডেট যাচাই ব্যর্থ (নেটওয়ার্ক?)।");
                        } finally { updateBusy = false; }
        }).start();
    }
    private void downloadAndInstall(String apkName, String apkUrl, String shaUrl, String avail) {
        if (updateBusy) return;
        updateBusy = true;
        showUpdateStatus("Downloading v" + avail + "… / ডাউনলোড হচ্ছে…");
        runOnUiThread(() -> { updateProgress.setVisibility(View.VISIBLE); updateProgress.setProgress(0); });
        new Thread(() -> {
            try {
                if (shaUrl == null || shaUrl.isEmpty()) {
                    showUpdateStatus("Refused: no published .sha256 for this APK. / বাতিল: .sha256 নেই।");
                    return;
                }
                String expectedSha = UpdateLogic.parseSha256File(httpGetText(shaUrl));
                // v1.0.76: asset name must be the exact expected basename.
                if (!UpdateLogic.isSafePendingName(apkName, avail)) {
                    showUpdateStatus("Refused: unexpected APK name. / বাতিল: APK-র নাম ঠিক নয়।");
                    return;
                }
                File dir = new File(getFilesDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                File dest = new File(dir, apkName);
                // Keep the previous APK file for rollback.
                File[] old = dir.listFiles((d, n) -> n.endsWith("-qa.apk") && !n.equals(apkName));
                // (old files stay in updates/ untouched = rollback copy)
                if (!UpdateLogic.isAllowedUpdateUrl(apkUrl)
                        || !UpdateLogic.isAllowedUpdateUrl(shaUrl)) {
                    showUpdateStatus("Refused: update URL is not HTTPS/GitHub. / বাতিল: আপডেট URL ঠিক নয়।");
                    return;
                }
                HttpURLConnection c = openAllowed(apkUrl, "GET");
                long total = c.getContentLengthLong();
                if (total > UpdateLogic.MAX_APK_BYTES) {
                    c.disconnect();
                    showUpdateStatus("Refused: APK over size cap. / বাতিল: APK অনেক বড়।");
                    return;
                }
                long done = 0;
                try (InputStream in = c.getInputStream();
                     OutputStream out = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16384]; int n;
                    while ((n = in.read(buf)) > 0) {
                        done += n;
                        if (!UpdateLogic.withinCap(done, UpdateLogic.MAX_APK_BYTES)) {
                            throw new Exception("APK over size cap");
                        }
                        out.write(buf, 0, n);
                        if (total > 0) {
                            final int pct = (int) (done * 100 / total);
                            runOnUiThread(() -> {
                                updateProgress.setProgress(pct);
                                updateStatus.setText("Downloading v" + avail + "… " + pct + "%");
                            });
                        }
                    }
                } finally { c.disconnect(); }
                String refuse = verifyApkFile(dest, expectedSha);
                if (refuse != null) {
                    dest.delete(); // never leave a refused APK installable
                    showUpdateStatus("Update refused (" + refuse + ") — not installed. Current v"
                        + currentVersionName() + " / আপডেট বাতিল (" + refuse + ") — ইনস্টল হয়নি।");
                    return;
                }
                showUpdateStatus("Verified v" + avail + " (SHA-256 + signer OK). Installing…"
                    + " / যাচাই ঠিক আছে। ইনস্টল হচ্ছে…");
                runOnUiThread(() -> installApk(dest, avail, expectedSha));
            } catch (Exception e) {
                showUpdateStatus("Update download failed. Current v" + currentVersionName()
                    + " / ডাউনলোড ব্যর্থ।");
            } finally {
                updateBusy = false;
                runOnUiThread(() -> updateProgress.setVisibility(View.GONE));
            }
        }).start();
    }
    private void installApk(File apk, String version, String expectedSha) {
        // First-run unknown-apps guidance (plain EN/বাংলা).
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            // v1.0.47: remember the verified APK; onResume auto-continues
            // once permission is granted (no retap needed).
            pendingInstallApk = apk;
            pendingInstallVersion = version;
            pendingInstallSha = expectedSha;
            awaitingInstallPermission = true;
            // v1.0.76: persist the expected SHA with the pending APK so
            // the resume path can re-verify before installing.
            prefs.edit().putString("pendingInstallName", apk.getName())
                .putString("pendingInstallVersion", version == null ? "" : version)
                .putString("pendingInstallSha", expectedSha == null ? "" : expectedSha).apply();
            new AlertDialog.Builder(this)
                .setTitle("Allow install / ইনস্টলের অনুমতি")
                .setMessage("Android needs one permission first: allow Muse Multi Mirror to install apps."
                    + "\nSettings → Apps → Muse Multi Mirror → Install unknown apps → Allow."
                    + " Then return here — installing continues automatically. This is asked once."
                    + "\nপ্রথমে একবার অনুমতি লাগবে: Muse Multi Mirror-কে অ্যাপ ইনস্টলের অনুমতি দিন।"
                    + "\nSettings → Apps → Muse Multi Mirror → Install unknown apps → Allow."
                    + " তারপর এখানে ফিরে আসুন — ইনস্টল নিজে থেকেই চলবে। একবারই লাগবে।")
                .setPositiveButton("Open settings / সেটিংস খুলুন", (d, w) -> {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName())));
                    } catch (Exception ignored) {}
                })
                .setNegativeButton("Later / পরে", (d, w) -> {
                    clearPendingInstall();
                    showUpdateStatus("Verified update ready — tap Update app to install."
                        + " / যাচাই করা আপডেট তৈরি — ইনস্টলের জন্য Update app চাপুন।");
                })
                .show();
            return;
        }
        clearPendingInstall();
        try {
            PackageInstaller installer = getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(getPackageName());
            int sessionId = installer.createSession(params);
            PackageInstaller.Session session = installer.openSession(sessionId);
            try (OutputStream out = session.openWrite("apk", 0, apk.length());
                 InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[16384]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                session.fsync(out);
            }
            Intent statusIntent = new Intent("com.exandata.musemulti.INSTALL_STATUS");
            statusIntent.setPackage(getPackageName());
            PendingIntent pi = PendingIntent.getBroadcast(this, sessionId, statusIntent,
                PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
            if (installReceiver == null) {
                installReceiver = new BroadcastReceiver() {
                    @Override public void onReceive(Context ctx, Intent intent) {
                        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
                        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                            if (confirm != null) startActivity(confirm);
                        } else if (status == PackageInstaller.STATUS_SUCCESS) {
                            showUpdateStatus("Updated. Data preserved. / আপডেট হয়েছে। ডেটা আগের মতোই আছে।");
                            Toast.makeText(MainActivity.this, "Muse Multi Mirror updated",
                                Toast.LENGTH_LONG).show();
                        } else {
                            showUpdateStatus("Install not completed (status " + status
                                + "). Previous APK kept in app storage for rollback."
                                + " / ইনস্টল সম্পন্ন হয়নি। আগের APK রাখা আছে।");
                        }
                    }
                };
                IntentFilter filter = new IntentFilter("com.exandata.musemulti.INSTALL_STATUS");
                if (Build.VERSION.SDK_INT >= 33) {
                    registerReceiver(installReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
                } else registerReceiver(installReceiver, filter);
            }
            session.commit(pi.getIntentSender());
            session.close();
        } catch (Exception e) {
            showUpdateStatus("Install failed to start. Previous APK kept for rollback."
                + " / ইনস্টল শুরু করা যায়নি। আগের APK রাখা আছে।");
        }
    }

    @Override protected void onDestroy() {
        cancelTimeout();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack();
        else if (web.getVisibility() == View.VISIBLE) {
            // Back to server-URL setup (change laptop / re-pair).
            cancelTimeout();
            web.setVisibility(View.GONE);
            setup.setVisibility(View.VISIBLE);
        } else super.onBackPressed();
    }
}
