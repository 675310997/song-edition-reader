package app.luminafolio.reader;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int barColor = Color.parseColor("#F3EEE3");
    private boolean lightBars = true;

    @Override
    protected void load() {
        // Capacitor 在 super.load() 中开始加载首页，先注册才能让首屏脚本使用接口。
        WebView initial = findViewById(com.getcapacitor.android.R.id.webview);
        if (initial != null) initial.addJavascriptInterface(new SystemBar(), "FolioSystemBar");
        super.load();
        WebView webView = getBridge() == null ? null : getBridge().getWebView();
        if (webView != null && webView != initial) {
            webView.addJavascriptInterface(new SystemBar(), "FolioSystemBar");
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams layoutParams = getWindow().getAttributes();
            layoutParams.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(layoutParams);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
        }

        final View rootView = findViewById(android.R.id.content);
        applyBarStyle();
        // 替换 Capacitor 9 外层的边距处理，避免键盘和系统栏被扣除两次。
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (v, insets) -> insets);
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(rootView);
        rootView.post(this::applyBarStyle);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // 系统旋转或切换夜间模式时，等插件更新完毕再恢复阅读主题。
        getWindow().getDecorView().post(this::applyBarStyle);
    }

    @SuppressWarnings("deprecation")
    private void applyBarStyle() {
        final View rootView = findViewById(android.R.id.content);
        rootView.setBackgroundColor(barColor);
        getWindow().getDecorView().setBackgroundColor(barColor);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            getWindow().setStatusBarColor(barColor);
            getWindow().setNavigationBarColor(barColor);
        }
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setAppearanceLightStatusBars(lightBars);
        controller.setAppearanceLightNavigationBars(lightBars);
    }

    public final class SystemBar {
        @JavascriptInterface
        public void setBarStyle(final String bgHex, final boolean isLight) {
            if (bgHex == null || !bgHex.matches("^#[0-9a-fA-F]{6}$")) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                barColor = Color.parseColor(bgHex);
                lightBars = isLight;
                applyBarStyle();
            });
        }
    }
}
