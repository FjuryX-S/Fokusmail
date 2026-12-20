package de.fokusmail.mail;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int LIGHT_BAR_COLOR = Color.parseColor("#FFFFFF");
    private static final int DARK_BAR_COLOR = Color.parseColor("#0F141B");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FokusMailNativePlugin.class);
        super.onCreate(savedInstanceState);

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
}
