package fr.tetoutou.parapente;

import android.app.Activity;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.Comparator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Affiche le jeu dans une WebView. Les pages sont servies depuis l'application
 * et les tuiles de carte sont téléchargées puis gardées sur le téléphone.
 */
public class MainActivity extends Activity {
    private static final String HOST = "parapente.invalid";
    private static final long CACHE_LIMIT = 600L * 1024 * 1024;
    private static final Pattern TILE = Pattern.compile("^/(dem|img)/(\\d+)/(\\d+)/(\\d+)$");

    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        new Thread(this::trimCache).start();

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!HOST.equals(request.getUrl().getHost())) {
                    return null;
                }
                return serve(request.getUrl().getPath());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !HOST.equals(request.getUrl().getHost());
            }
        });
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private WebResourceResponse serve(String path) {
        try {
            Matcher tile = TILE.matcher(path);
            if (tile.matches()) {
                return tile(tile.group(1), tile.group(2), tile.group(3), tile.group(4));
            }
            String type = path.endsWith(".js") ? "text/javascript"
                    : path.endsWith(".css") ? "text/css" : "text/html";
            return new WebResourceResponse(type, "utf-8", getAssets().open("www" + path));
        } catch (IOException e) {
            return notFound();
        }
    }

    private WebResourceResponse tile(String kind, String z, String x, String y) throws IOException {
        boolean dem = kind.equals("dem");
        String type = dem ? "image/png" : "image/jpeg";
        File file = new File(getCacheDir(), "tiles/" + kind + "_" + z + "_" + x + "_" + y);
        if (!file.exists()) {
            String url = dem
                    ? "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/" + z + "/" + x + "/" + y + ".png"
                    : "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0"
                            + "&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg"
                            + "&TILEMATRIX=" + z + "&TILEROW=" + y + "&TILECOL=" + x;
            download(url, file);
        }
        file.setLastModified(System.currentTimeMillis());
        InputStream in = new FileInputStream(file);
        return new WebResourceResponse(type, null, in);
    }

    private void download(String url, File file) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("User-Agent", "parapente-game/0.1");
        File folder = file.getParentFile();
        folder.mkdirs();
        File partial = File.createTempFile("part", null, folder);
        try {
            if (connection.getResponseCode() != 200) {
                throw new IOException("HTTP " + connection.getResponseCode());
            }
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                byte[] buffer = new byte[16384];
                for (int n; (n = in.read(buffer)) > 0; ) {
                    out.write(buffer, 0, n);
                }
            }
            if (!partial.renameTo(file)) {
                throw new IOException("cache");
            }
        } finally {
            partial.delete();
            connection.disconnect();
        }
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse response = new WebResourceResponse("text/plain", "utf-8",
                new ByteArrayInputStream(new byte[0]));
        response.setStatusCodeAndReasonPhrase(404, "Not Found");
        return response;
    }

    /** Supprime les tuiles les moins récemment utilisées au-delà de la limite. */
    private void trimCache() {
        File[] files = new File(getCacheDir(), "tiles").listFiles();
        if (files == null) {
            return;
        }
        long total = 0;
        for (File file : files) {
            total += file.length();
        }
        Arrays.sort(files, Comparator.comparingLong(File::lastModified));
        for (int i = 0; i < files.length && total > CACHE_LIMIT; i++) {
            total -= files[i].length();
            files[i].delete();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.onBack ? window.onBack() : false", handled -> {
            if (!"true".equals(handled)) {
                finish();
            }
        });
    }
}
