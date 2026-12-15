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
import android.widget.Button;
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

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // pairing session + pending command survive restart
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
