package com.exandata.musemulti;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.content.Context;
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
    private WebView web;
    private LinearLayout setup;
    private EditText urlInput;
    private TextView status;
    private Button retry;
    private String currentUrl = "";
    private SharedPreferences prefs;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("mirror", MODE_PRIVATE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        setup = new LinearLayout(this);
        setup.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        setup.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Muse Multi Mirror\nLaptop server URL (same Wi-Fi / Tailscale):");
        title.setTextSize(16);
        setup.addView(title);

        urlInput = new EditText(this);
        urlInput.setHint("http://10.0.2.2:4780/mirror");
        urlInput.setSingleLine(true);
        urlInput.setText(prefs.getString("url", "http://10.0.2.2:4780/mirror"));
        setup.addView(urlInput);

        Button connect = new Button(this);
        connect.setText("Connect / সংযোগ করুন");
        connect.setOnClickListener(v -> {
            hideKeyboard();
            String url = urlInput.getText().toString().trim();
            if (url.isEmpty()) return;
            if (!url.startsWith("http://") && !url.startsWith("https://")) url = "http://" + url;
            if (!url.contains("/mirror")) url = url.replaceAll("/+$", "") + "/mirror";
            prefs.edit().putString("url", url).apply();
            openMirror(url);
        });
        setup.addView(connect);

        TextView hint = new TextView(this);
        hint.setText("Emulator: http://10.0.2.2:4780/mirror (laptop Settings: LAN on, or adb reverse). "
                + "Real phone: laptop Wi-Fi URL from Settings, same Wi-Fi. "
                + "Then pair with your Muse Multi ID + the code shown on the laptop. "
                + "Work runs on the laptop — no Muse login is copied to this phone.");
        setup.addView(hint);

        status = new TextView(this);
        status.setText("");
        setup.addView(status);

        retry = new Button(this);
        retry.setText("Retry / আবার চেষ্টা করুন");
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(v -> { if (!currentUrl.isEmpty()) openMirror(currentUrl); });
        setup.addView(retry);
        root.addView(setup);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // pairing session + pending command survive restart
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && !request.isForMainFrame()) return;
                // Clear offline state: back to setup with Retry, URL kept.
                web.setVisibility(View.GONE);
                setup.setVisibility(View.VISIBLE);
                retry.setVisibility(View.VISIBLE);
                status.setText("Server unreachable — check Muse Multi is open and logged in on the laptop, "
                        + "mirror Listening in Settings, and the URL/port above. Then Retry.");
            }
            @Override public void onPageFinished(WebView view, String url) {
                status.setText("");
                retry.setVisibility(View.GONE);
            }
        });
        web.setVisibility(View.GONE);
        root.addView(web, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);

        String saved = prefs.getString("url", "");
        if (!saved.isEmpty()) openMirror(saved);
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
        setup.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        web.loadUrl(url);
    }

    @Override public void onBackPressed() {
        if (web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack();
        else if (web.getVisibility() == View.VISIBLE) {
            // Back to server-URL setup (change laptop / re-pair).
            web.setVisibility(View.GONE);
            setup.setVisibility(View.VISIBLE);
        } else super.onBackPressed();
    }
}
