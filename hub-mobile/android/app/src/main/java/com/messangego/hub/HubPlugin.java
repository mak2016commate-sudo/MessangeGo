package com.messangego.hub;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Hub для Android: узнаёт версию установленного MessangeGo, скачивает APK с прогрессом,
 * открывает системное окно установки и запускает приложение.
 */
@CapacitorPlugin(name = "Hub")
public class HubPlugin extends Plugin {
    private static final String APP_ID = "com.messangego.app";
    private volatile boolean cancelled = false;

    private PackageManager pm() { return getContext().getPackageManager(); }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pm().canRequestPackageInstalls();
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        try {
            PackageInfo pi = pm().getPackageInfo(APP_ID, 0);
            r.put("installed", true);
            r.put("version", pi.versionName);
        } catch (PackageManager.NameNotFoundException e) {
            r.put("installed", false);
        }
        try {
            r.put("hubVersion", pm().getPackageInfo(getContext().getPackageName(), 0).versionName);
        } catch (PackageManager.NameNotFoundException e) {
            r.put("hubVersion", "0");
        }
        r.put("canInstall", canInstall());
        call.resolve(r);
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final String name = call.getString("name", "update.apk").replaceAll("[^A-Za-z0-9._-]", "_");
        if (url == null || !url.startsWith("https://")) { call.reject("Неверная ссылка"); return; }
        cancelled = false;
        new Thread(() -> {
            HttpURLConnection con = null;
            try {
                File dir = new File(getContext().getCacheDir(), "apk");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Нет места для загрузки");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) if (!f.getName().equals(name)) f.delete();
                File out = new File(dir, name);
                File part = new File(dir, name + ".part");
                // GitHub отдаёт файл через несколько переадресаций — идём по ним сами
                String next = url;
                for (int hop = 0; hop < 6; hop++) {
                    con = (HttpURLConnection) new URL(next).openConnection();
                    con.setInstanceFollowRedirects(false);
                    con.setConnectTimeout(20000);
                    con.setReadTimeout(30000);
                    con.setRequestProperty("User-Agent", "MessangeGo-Hub-Android");
                    int code = con.getResponseCode();
                    if (code >= 300 && code < 400) { next = new URL(new URL(next), con.getHeaderField("Location")).toString(); con.disconnect(); continue; }
                    if (code != 200) throw new Exception("Сервер ответил " + code);
                    break;
                }
                long total = con.getContentLengthLong();
                long received = 0, last = 0;
                try (InputStream in = con.getInputStream(); OutputStream os = new FileOutputStream(part)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelled) throw new Exception("Загрузка отменена");
                        os.write(buf, 0, n);
                        received += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 120) {
                            last = now;
                            JSObject p = new JSObject();
                            p.put("received", received);
                            p.put("total", total);
                            notifyListeners("progress", p);
                        }
                    }
                }
                if (out.exists()) out.delete();
                if (!part.renameTo(out)) throw new Exception("Не удалось сохранить файл");
                JSObject r = new JSObject();
                r.put("path", out.getAbsolutePath());
                r.put("size", out.length());
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Ошибка загрузки");
            } finally {
                if (con != null) con.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void cancel(PluginCall call) { cancelled = true; call.resolve(); }

    @PluginMethod
    public void install(PluginCall call) {
        Context ctx = getContext();
        String path = call.getString("path");
        if (path == null) { call.reject("Нет файла"); return; }
        if (!canInstall()) {
            // Android просит один раз разрешить установку приложений из Hub
            Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(s);
            call.reject("PERMISSION");
            return;
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", new File(path));
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void launch(PluginCall call) {
        Intent i = pm().getLaunchIntentForPackage(APP_ID);
        if (i == null) { call.reject("MessangeGo не установлен"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Неверная ссылка"); return; }
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
