package pl.tomasz.kajet;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Kajet Android:
 * - Probes both LAN and WireGuard addresses (defaults come from android/build.env)
 * - Falls back automatically to True Offline Mode (Service Worker + IndexedDB cache) when unreachable
 * - Never hides connection error overlay on failed main-frame loads (fixes blank black screen)
 */
public class MainActivity extends Activity {
    private static final String PREFS_NAME = "kajet_prefs";
    private static final String KEY_WG_URL = "wg_url";
    private static final String KEY_LAN_URL = "lan_url";
    private static final String KEY_HAS_SYNCED = "has_synced_once";
    private static final int FILE_CHOOSER_REQ = 1001;

    private WebView webView;
    private LinearLayout loadingOverlay;
    private LinearLayout errorOverlay;
    private TextView errorMsg;
    private ValueCallback<Uri[]> filePathCallback;
    private volatile boolean hadMainFrameError = false;
    private volatile String activeBaseUrl = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#1e1e1e"));
        w.setNavigationBarColor(Color.parseColor("#1e1e1e"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#1e1e1e"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#1e1e1e"));

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                String activeHost = Uri.parse(activeBaseUrl).getHost();
                if (host != null && host.equals(activeHost)) {
                    return false;
                }
                if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    return true;
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                loadingOverlay.setVisibility(View.GONE);
                if (!hadMainFrameError && url != null && !url.startsWith("about:")) {
                    errorOverlay.setVisibility(View.GONE);
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .edit().putBoolean(KEY_HAS_SYNCED, true).apply();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    hadMainFrameError = true;
                    loadingOverlay.setVisibility(View.GONE);
                    String desc = error != null && error.getDescription() != null
                            ? error.getDescription().toString()
                            : "brak odpowiedzi";
                    showError("Nie udało się połączyć z Kajetem (" + activeBaseUrl + ").\n"
                            + "Powód: " + desc + "\n\n"
                            + "Sprawdź:\n"
                            + "1. Czy WireGuard lub domowe Wi-Fi jest włączone.\n"
                            + "2. Czy port 3847/tcp jest otwarty w firewallu UFW na komputerze.");
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                MainActivity.this.filePathCallback = filePathCallback;
                Intent intent = fileChooserParams.createIntent();
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQ);
                } catch (Exception e) {
                    MainActivity.this.filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        loadingOverlay = buildLoadingOverlay();
        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);

        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.addView(loadingOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        setContentView(root);
        connectBestServer();
    }

    private LinearLayout buildLoadingOverlay() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#1e1e1e"));

        ProgressBar pb = new ProgressBar(this);
        box.addView(pb);

        TextView tv = new TextView(this);
        tv.setText("Łączenie z Kajetem...");
        tv.setTextColor(Color.parseColor("#c8c8d4"));
        tv.setTextSize(15);
        tv.setPadding(0, 24, 0, 0);
        box.addView(tv);
        return box;
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(64, 64, 64, 64);
        box.setBackgroundColor(Color.parseColor("#1e1e1e"));

        TextView title = new TextView(this);
        title.setText("Kajet — brak połączenia");
        title.setTextColor(Color.parseColor("#e8e8ee"));
        title.setTextSize(21);
        title.setGravity(Gravity.CENTER);
        box.addView(title);

        errorMsg = new TextView(this);
        errorMsg.setTextColor(Color.parseColor("#a5a5b5"));
        errorMsg.setTextSize(14);
        errorMsg.setPadding(0, 24, 0, 36);
        errorMsg.setGravity(Gravity.CENTER);
        box.addView(errorMsg);

        Button retryBtn = new Button(this);
        retryBtn.setText("Spróbuj ponownie");
        retryBtn.setBackgroundColor(Color.parseColor("#7f6df2"));
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setOnClickListener(v -> connectBestServer());
        box.addView(retryBtn);

        Button cfgBtn = new Button(this);
        cfgBtn.setText("Zmień adresy (WireGuard / LAN)");
        cfgBtn.setBackgroundColor(Color.parseColor("#2a2a33"));
        cfgBtn.setTextColor(Color.parseColor("#dadada"));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 20;
        cfgBtn.setLayoutParams(lp);
        cfgBtn.setOnClickListener(v -> promptServerUrls());
        box.addView(cfgBtn);

        return box;
    }

    private void connectBestServer() {
        hadMainFrameError = false;
        errorOverlay.setVisibility(View.GONE);
        loadingOverlay.setVisibility(View.VISIBLE);

        final String wgUrl = getWgUrl();
        final String lanUrl = getLanUrl();
        final boolean hasOfflineCache = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getBoolean(KEY_HAS_SYNCED, false);

        new Thread(() -> {
            String reachable = null;
            if (probe(wgUrl)) {
                reachable = wgUrl;
            } else if (probe(lanUrl)) {
                reachable = lanUrl;
            }

            final String chosen = reachable;
            runOnUiThread(() -> {
                if (chosen != null) {
                    activeBaseUrl = chosen;
                    webView.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                    webView.loadUrl(chosen);
                } else if (hasOfflineCache) {
                    // Boot straight into True Offline Mode using cached app shell + IndexedDB mirror!
                    activeBaseUrl = wgUrl;
                    webView.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
                    webView.loadUrl(wgUrl);
                } else {
                    loadingOverlay.setVisibility(View.GONE);
                    showError("Brak połączenia z serwerem Kajet.\n\n"
                            + "Sprawdzono:\n• WireGuard: " + wgUrl + "\n• LAN: " + lanUrl + "\n\n"
                            + "Jeśli to pierwsze uruchomienie, otwórz na komputerze port 3847 w UFW:\n"
                            + "sudo ufw allow in on wg0 to any port 3847 proto tcp");
                }
            });
        }).start();
    }

    private boolean probe(String baseUrl) {
        if (baseUrl == null || baseUrl.isEmpty()) return false;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(baseUrl + "/api/health").openConnection();
            conn.setConnectTimeout(1500);
            conn.setReadTimeout(1500);
            conn.setRequestMethod("GET");
            return conn.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void showError(String message) {
        errorMsg.setText(message);
        errorOverlay.setVisibility(View.VISIBLE);
    }

    private String getWgUrl() {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString(KEY_WG_URL, getString(R.string.default_wg_url)).replaceAll("/+$", "");
    }

    private String getLanUrl() {
        return getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .getString(KEY_LAN_URL, getString(R.string.default_lan_url)).replaceAll("/+$", "");
    }

    private void promptServerUrls() {
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(48, 24, 48, 8);

        TextView l1 = new TextView(this);
        l1.setText("Adres WireGuard:");
        form.addView(l1);
        EditText wgInput = new EditText(this);
        wgInput.setText(getWgUrl());
        form.addView(wgInput);

        TextView l2 = new TextView(this);
        l2.setText("Adres domowy LAN:");
        l2.setPadding(0, 16, 0, 0);
        form.addView(l2);
        EditText lanInput = new EditText(this);
        lanInput.setText(getLanUrl());
        form.addView(lanInput);

        new AlertDialog.Builder(this)
                .setTitle("Adresy serwera Kajet")
                .setView(form)
                .setPositiveButton("Zapisz i połącz", (d, w) -> {
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE).edit()
                            .putString(KEY_WG_URL, wgInput.getText().toString().trim())
                            .putString(KEY_LAN_URL, lanInput.getText().toString().trim())
                            .apply();
                    connectBestServer();
                })
                .setNegativeButton("Anuluj", null)
                .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
