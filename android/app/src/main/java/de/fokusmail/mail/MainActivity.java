package de.fokusmail.mail;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/**
 * Haupt-Activity der FokusMail-Android-App (Capacitor 7).
 *
 * Registriert das native Plugin {@link FokusMailNativePlugin}, verwaltet den Startbildschirm
 * inkl. Timeout, passt Status- und Navigationsleiste an das App-Theme an, fängt eingehende
 * {@code mailto:}- und Teilen-Intents ab und verbindet Androids {@code OnBackPressedDispatcher}
 * mit dem Web-Zurück-Stapel (`window.__fokusMailHandleBack()`) samt Beenden-Bestätigung.
 */
public class MainActivity extends BridgeActivity {
    private static final int LIGHT_BAR_COLOR = Color.parseColor("#FFFFFF");
    private static final int DARK_BAR_COLOR = Color.parseColor("#0F141B");

    /** Longest time the system start screen waits for the web page. */
    private static final long SPLASH_TIMEOUT_MS = 3000;
    /** Time window in which a second back gesture/press at the root screen closes the app. */
    private static final long EXIT_CONFIRM_WINDOW_MS = 2500;

    private volatile boolean pageVisible = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private OnBackPressedCallback backCallback;
    private boolean hasOpenLayers = false;
    private final Runnable splashTimeoutRunnable = () -> pageVisible = true;
    private final Runnable rearmExitConfirmation = () -> {
        if (!hasOpenLayers && backCallback != null) {
            backCallback.setEnabled(true);
        }
    };

    private static String[] notificationTarget;
    private static String[] incomingIntent;

    static synchronized String[] takeNotificationTarget() {
        String[] target = notificationTarget;
        notificationTarget = null;
        return target;
    }

    static synchronized String[] takeIncomingIntent() {
        String[] data = incomingIntent;
        incomingIntent = null;
        return data;
    }

    private static synchronized void rememberNotificationTarget(Intent intent) {
        if (intent == null) return;
        String account = intent.getStringExtra(FokusMailSyncJobService.EXTRA_ACCOUNT);
        String uid = intent.getStringExtra(FokusMailSyncJobService.EXTRA_UID);
        if (account != null && uid != null) {
            notificationTarget = new String[] {account, uid};
            intent.removeExtra(FokusMailSyncJobService.EXTRA_UID);
        }
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) || Intent.ACTION_SENDTO.equals(action)) {
            if (intent.getData() != null && "mailto".equalsIgnoreCase(intent.getData().getScheme())) {
                incomingIntent = new String[] {intent.getData().toString(), "", ""};
                intent.setData(null);
            }
        } else if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (subject != null || text != null) {
                incomingIntent = new String[] {
                    "",
                    subject != null ? subject : "",
                    text != null ? text.toString() : "",
                };
                intent.removeExtra(Intent.EXTRA_TEXT);
                intent.removeExtra(Intent.EXTRA_SUBJECT);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        rememberNotificationTarget(intent);
        super.onNewIntent(intent);
        // A notification can be tapped while the Activity is already visible.
        // Keep the native target queued for cold starts; wake the running WebView for warm starts.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript(
                "window.dispatchEvent(new Event('fokusmail-notification-target'))",
                null
            );
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Keep the start image until the web page has drawn the same envelope (no blank frame in between).
        SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
        splashScreen.setKeepOnScreenCondition(() -> !pageVisible);
        mainHandler.postDelayed(splashTimeoutRunnable, SPLASH_TIMEOUT_MS);

        rememberNotificationTarget(getIntent());
        registerPlugin(FokusMailNativePlugin.class);
        super.onCreate(savedInstanceState);

        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                webView.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                    @Override
                    public void onComplete(long requestId) {
                        pageVisible = true;
                    }
                });
            }
        });

        // Standard Android back handling for both 3-button nav bar and edge-swipe gesture navigation.
        // At the root screen, the first back shows a confirmation hint and temporarily disables this
        // callback so a second back within 2.5s triggers Android's native exit / predictive-back animation.
        backCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    armSecondBackToExit(null);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ return window.__fokusMailHandleBack ? window.__fokusMailHandleBack() : false; })()",
                    value -> {
                        if ("true".equals(value)) {
                            mainHandler.removeCallbacks(rearmExitConfirmation);
                            if (backCallback != null) {
                                backCallback.setEnabled(true);
                            }
                        } else {
                            armSecondBackToExit(webView);
                        }
                    }
                );
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backCallback);

        Window window = getWindow();
        // Consistent inset handling across Android 10–16+ (including mandatory Android 15 edge-to-edge).
        WindowCompat.setDecorFitsSystemWindows(window, false);

        boolean isNight =
            (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        applySystemBarAppearance(isNight);

        // NOTE: BridgeActivity inflates Capacitor's own capacitor_bridge_layout_main (not activity_main.xml),
        // so attach the inset listener to android.R.id.content which always wraps the CoordinatorLayout + WebView.
        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            ViewCompat.setOnApplyWindowInsetsListener(contentRoot, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottomPadding = Math.max(bars.bottom, ime.bottom);
                v.setPadding(bars.left, bars.top, bars.right, bottomPadding);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentRoot);
        }
    }

    public void applySystemBarAppearance(boolean isDark) {
        int bgColor = isDark ? DARK_BAR_COLOR : LIGHT_BAR_COLOR;
        Window window = getWindow();
        View decorView = window.getDecorView();
        decorView.setBackgroundColor(bgColor);

        View contentRoot = findViewById(android.R.id.content);
        if (contentRoot != null) {
            contentRoot.setBackgroundColor(bgColor);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, decorView);
        controller.setAppearanceLightStatusBars(!isDark);
        controller.setAppearanceLightNavigationBars(!isDark);
    }

    public void setCanGoBack(boolean canGoBack) {
        hasOpenLayers = canGoBack;
        mainHandler.removeCallbacks(rearmExitConfirmation);
        if (backCallback != null) {
            backCallback.setEnabled(true);
        }
    }

    private void armSecondBackToExit(WebView webView) {
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){ if (window.__fokusMailShowExitHint) { window.__fokusMailShowExitHint(); return true; } return false; })()",
                shown -> {
                    if (!"true".equals(shown)) {
                        Toast.makeText(
                            MainActivity.this,
                            "Zum Beenden erneut zurück",
                            Toast.LENGTH_SHORT
                        ).show();
                    }
                }
            );
        } else {
            Toast.makeText(this, "Zum Beenden erneut zurück", Toast.LENGTH_SHORT).show();
        }
        mainHandler.removeCallbacks(rearmExitConfirmation);
        if (backCallback != null) {
            backCallback.setEnabled(false);
        }
        mainHandler.postDelayed(rearmExitConfirmation, EXIT_CONFIRM_WINDOW_MS);
    }

    @Override
    public void onResume() {
        super.onResume();
        mainHandler.removeCallbacks(rearmExitConfirmation);
        if (backCallback != null) {
            backCallback.setEnabled(true);
        }
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(splashTimeoutRunnable);
        mainHandler.removeCallbacks(rearmExitConfirmation);
        super.onDestroy();
    }
}
