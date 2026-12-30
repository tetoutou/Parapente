package fr.tetoutou.parapente;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.Surface;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Affiche le jeu dans une WebView. Les pages sont servies depuis l'application
 * et les tuiles de carte sont téléchargées puis gardées sur le téléphone.
 */
public class MainActivity extends Activity implements SensorEventListener {
    private static final String HOST = "parapente.invalid";
    private static final long CACHE_LIMIT = 600L * 1024 * 1024;
    private static final Pattern TILE = Pattern.compile("^/(?:img/)?([a-z0-9]+)/(\\d+)/(\\d+)/(\\d+)$");
    private static final String WIND = "https://api.openwindmap.org/v1/live-with-meta/";
    private static final String METEO = "https://api.met.no/weatherapi/locationforecast/2.0/compact";
    private static final String SEARCH =
            "https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=fr&q=";

    private WebView web;
    private JSONObject sources;
    private SensorManager sensors;
    private volatile double tilt;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        new Thread(this::trimCache).start();

        sensors = getSystemService(SensorManager.class);
        try (InputStream in = getAssets().open("www/tiles.json")) {
            sources = new JSONObject(new String(readAll(in), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            throw new IllegalStateException(e);
        }

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setDomStorageEnabled(true);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!HOST.equals(request.getUrl().getHost())) {
                    return null;
                }
                return serve(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (HOST.equals(request.getUrl().getHost())) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                } catch (ActivityNotFoundException e) {
                    // Pas de navigateur : le lien ne fait rien.
                }
                return true;
            }
        });
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    /** Fonctions appelées par le jeu. */
    private class Bridge {
        /** Inclinaison du téléphone comme un volant, en radians, positive vers la droite. */
        @JavascriptInterface
        public double tilt() {
            return tilt;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onSensorChanged(SensorEvent event) {
        float x = event.values[0];
        float y = event.values[1];
        float z = event.values[2];
        // Composante de la gravité vers la droite de l'écran, selon son orientation.
        double right;
        switch (getWindowManager().getDefaultDisplay().getRotation()) {
            case Surface.ROTATION_90:
                right = -y;
                break;
            case Surface.ROTATION_180:
                right = -x;
                break;
            case Surface.ROTATION_270:
                right = y;
                break;
            default:
                right = x;
        }
        double norm = Math.sqrt(x * x + y * y + z * z);
        if (norm > 1) {
            double angle = Math.asin(Math.max(-1, Math.min(1, -right / norm)));
            tilt += (angle - tilt) * 0.25;
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }

    private WebResourceResponse serve(Uri uri) {
        String path = uri.getPath();
        try {
            if (path.equals("/search")) {
                return api(SEARCH + param(uri, "q"));
            }
            if (path.equals("/wind")) {
                return api(WIND + param(uri, "id"));
            }
            if (path.equals("/meteo")) {
                return api(METEO + "?lat=" + param(uri, "lat") + "&lon=" + param(uri, "lon")
                        + "&altitude=" + param(uri, "alt"));
            }
            Matcher tile = TILE.matcher(path);
            if (tile.matches() && sources.has(tile.group(1))) {
                return tile(tile.group(1), tile.group(2), tile.group(3), tile.group(4));
            }
            String type = path.endsWith(".js") ? "text/javascript"
                    : path.endsWith(".css") ? "text/css" : "text/html";
            return new WebResourceResponse(type, "utf-8", getAssets().open("www" + path));
        } catch (IOException e) {
            return notFound();
        }
    }

    private static String param(Uri uri, String name) {
        String value = uri.getQueryParameter(name);
        return Uri.encode(value == null ? "" : value);
    }

    private WebResourceResponse api(String url) throws IOException {
        HttpURLConnection connection = open(url);
        try (InputStream in = connection.getInputStream()) {
            return new WebResourceResponse("application/json", "utf-8", new ByteArrayInputStream(readAll(in)));
        } finally {
            connection.disconnect();
        }
    }

    /** Adresse d'une tuile. {bbox} : emprise en mètres (EPSG:3857) ; {px} : taille demandée. */
    private static String tileUrl(String template, String z, String x, String y) {
        double half = 20037508.342789244;
        int zoom = Integer.parseInt(z);
        double size = 2 * half / Math.pow(2, zoom);
        double west = Integer.parseInt(x) * size - half;
        double north = half - Integer.parseInt(y) * size;
        String bbox = String.format(Locale.ROOT, "%.3f,%.3f,%.3f,%.3f", west, north - size, west + size, north);
        return template.replace("{z}", z).replace("{x}", x).replace("{y}", y)
                .replace("{px}", zoom <= 13 ? "128" : "256").replace("{bbox}", bbox);
    }

    private WebResourceResponse tile(String source, String z, String x, String y) throws IOException {
        File file = new File(getCacheDir(), "tiles/" + source + "_" + z + "_" + x + "_" + y);
        if (!file.exists()) {
            download(tileUrl(sources.optString(source), z, x, y), file);
        }
        boolean grid = source.equals("lidar") || source.equals("rge");
        // Altitudes brutes : toute autre taille est un message d'erreur, à ne pas garder.
        if (grid && file.length() != 65536 && file.length() != 262144) {
            file.delete();
            throw new IOException("relief illisible");
        }
        file.setLastModified(System.currentTimeMillis());
        String type = grid ? "application/octet-stream" : source.equals("dem") || source.equals("plan") ? "image/png" : "image/jpeg";
        return new WebResourceResponse(type, null, new FileInputStream(file));
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        copy(in, out);
        return out.toByteArray();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[16384];
        for (int n; (n = in.read(buffer)) > 0; ) {
            out.write(buffer, 0, n);
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(20000);
        connection.setRequestProperty("User-Agent", "parapente-game/0.13");
        return connection;
    }

    private void download(String url, File file) throws IOException {
        HttpURLConnection connection = open(url);
        File folder = file.getParentFile();
        folder.mkdirs();
        File partial = File.createTempFile("part", null, folder);
        try {
            if (connection.getResponseCode() != 200) {
                throw new IOException("HTTP " + connection.getResponseCode());
            }
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                copy(in, out);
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
        sensors.unregisterListener(this);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        Sensor sensor = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
        if (sensor == null) {
            sensor = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        }
        if (sensor != null) {
            sensors.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME);
        }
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
