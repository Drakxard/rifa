package ar.rifa.pruebas;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Downloads only official releases and verifies package, version and signer. */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String ORIGIN = "https://rifa-celulares-theta.vercel.app";
    private static final long MAX_SIZE = 100_000_000L;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean working = new AtomicBoolean(false);
    private final Object lock = new Object();
    private String status = "idle", error = "";
    private long downloaded = 0, total = 0;
    private Release release;
    private volatile boolean installAfterPermission = false, installerOpen = false;

    private static class Release {
        final String version, url, sha256;
        final long code, size;
        Release(JSONObject json) throws Exception {
            version = json.getString("version");
            code = json.getLong("versionCode");
            size = json.getLong("size");
            url = json.getString("url");
            sha256 = json.getString("sha256");
            if (!version.matches("[0-9]+\\.[0-9]+\\.[0-9]+") || code < 1 || code > Integer.MAX_VALUE
                || size < 1 || size > MAX_SIZE || !sha256.matches("[a-f0-9]{64}")
                || !"ar.rifa.pruebas".equals(json.getString("applicationId"))
                || !(ORIGIN + "/descargas/rifa-" + version + ".apk").equals(url)) {
                throw new IllegalArgumentException("Invalid release");
            }
        }
        JSONObject json() throws Exception {
            return new JSONObject().put("version",version).put("versionCode",code).put("size",size)
                .put("url",url).put("sha256",sha256).put("applicationId","ar.rifa.pruebas");
        }
    }

    private File directory() {
        File dir = new File(getContext().getFilesDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Storage unavailable");
        return dir;
    }
    private File apk() { return new File(directory(), "update.apk"); }
    private File partial() { return new File(directory(), "update.part"); }
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }
    private long installedCode() throws Exception {
        return versionCode(getContext().getPackageManager().getPackageInfo(getContext().getPackageName(),0));
    }
    private JSObject snapshot() {
        synchronized (lock) {
            JSObject result = new JSObject();
            result.put("status",status); result.put("downloadedBytes",downloaded); result.put("totalBytes",total);
            result.put("version",release == null ? "" : release.version);
            result.put("versionCode",release == null ? 0 : release.code); result.put("error",error);
            return result;
        }
    }
    private void setStatus(String value, String message) {
        synchronized (lock) {status=value;error=message;}
    }
    private HttpURLConnection connect(String address) throws Exception {
        HttpURLConnection connection=(HttpURLConnection)new URL(address).openConnection();
        connection.setInstanceFollowRedirects(false); connection.setConnectTimeout(15000); connection.setReadTimeout(20000);
        connection.setUseCaches(false); connection.setRequestProperty("Cache-Control","no-cache");
        if (connection.getResponseCode()!=200) {connection.disconnect();throw new IllegalStateException("Download unavailable");}
        return connection;
    }
    private Release fetchRelease() throws Exception {
        HttpURLConnection connection=connect(ORIGIN+"/updates/android.json");
        try (InputStream input=connection.getInputStream(); ByteArrayOutputStream output=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[4096];int count;
            while ((count=input.read(buffer))!=-1) {
                if (output.size()+count>16384) throw new IllegalStateException("Invalid manifest");
                output.write(buffer,0,count);
            }
            return new Release(new JSONObject(output.toString(StandardCharsets.UTF_8.name())));
        } finally {connection.disconnect();}
    }
    private static String digest(File file) throws Exception {
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        try (InputStream input=new FileInputStream(file)) {
            byte[] buffer=new byte[65536];int count;
            while ((count=input.read(buffer))!=-1) hash.update(buffer,0,count);
        }
        StringBuilder result=new StringBuilder();for (byte value:hash.digest())result.append(String.format("%02x",value&255));
        return result.toString();
    }
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT>=28) return info.signingInfo==null ? new Signature[0] : info.signingInfo.getApkContentsSigners();
        return info.signatures==null ? new Signature[0] : info.signatures;
    }
    private void verify(File file, Release candidate) throws Exception {
        if (file.length()!=candidate.size || !candidate.sha256.equals(digest(file))) throw new IllegalStateException("Invalid download");
        PackageManager manager=getContext().getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo archive=manager.getPackageArchiveInfo(file.getAbsolutePath(),flags);
        PackageInfo current=manager.getPackageInfo(getContext().getPackageName(),flags);
        if (archive==null || !getContext().getPackageName().equals(archive.packageName)
            || versionCode(archive)!=candidate.code || candidate.code<=versionCode(current)
            || !candidate.version.equals(archive.versionName) || signers(archive).length==0
            || !new HashSet<>(Arrays.asList(signers(archive))).equals(new HashSet<>(Arrays.asList(signers(current))))) {
            throw new IllegalStateException("Invalid package");
        }
    }
    @Override public void load() {
        worker.execute(()->{
            try {
                partial().delete();
                String saved=getContext().getSharedPreferences("rifa.updates",Context.MODE_PRIVATE).getString("release",null);
                if (saved==null) return;
                Release candidate=new Release(new JSONObject(saved));
                if (candidate.code<=installedCode()) {apk().delete();clearSaved();return;}
                synchronized (lock) {release=candidate;total=candidate.size;}
                try {
                    verify(apk(),candidate);
                    synchronized (lock) {downloaded=candidate.size;status="ready";}
                } catch (Exception ignored) {
                    apk().delete();setStatus("error","No se pudo completar la descarga. Reintentá.");
                }
            } catch (Exception ignored) {clearSaved();}
        });
    }
    private void clearSaved() {
        getContext().getSharedPreferences("rifa.updates",Context.MODE_PRIVATE).edit().remove("release").apply();
    }
    @PluginMethod public void getStatus(PluginCall call) {call.resolve(snapshot());}
    @PluginMethod public void check(PluginCall call) {
        if (installAfterPermission || installerOpen) {call.resolve(snapshot());return;}
        if (working.compareAndSet(false,true)) {
            worker.execute(()->{
                try {
                    if (installAfterPermission || installerOpen) return;
                    Release candidate=fetchRelease();
                    if (candidate.code<=installedCode()) {
                        synchronized (lock) {release=null;downloaded=0;total=0;status="idle";error="";}
                        apk().delete();clearSaved();return;
                    }
                    synchronized (lock) {
                        if (status.equals("ready") && release!=null && release.code==candidate.code
                            && release.sha256.equals(candidate.sha256) && apk().length()==candidate.size) return;
                        release=candidate;total=candidate.size;downloaded=0;status="checking";error="";
                    }
                    if (!getContext().getSharedPreferences("rifa.updates",Context.MODE_PRIVATE).edit().putString("release",candidate.json().toString()).commit()) {
                        throw new IllegalStateException("Storage unavailable");
                    }
                    if (apk().isFile()) {
                        try {verify(apk(),candidate);synchronized(lock){downloaded=candidate.size;status="ready";}return;}
                        catch (Exception ignored) {apk().delete();}
                    }
                    synchronized (lock) {downloaded=0;status="downloading";}
                    download(candidate);
                    setStatus("ready","");
                } catch (Exception ignored) {
                    partial().delete();
                    synchronized (lock) {
                        if (release!=null && !status.equals("ready")) {status="error";error="No se pudo descargar la actualización. Reintentá.";}
                    }
                } finally {working.set(false);}
            });
        }
        call.resolve(snapshot());
    }
    private void download(Release candidate) throws Exception {
        HttpURLConnection connection=connect(candidate.url);
        try {
            long length=connection.getContentLengthLong();
            if (length>0 && length!=candidate.size) throw new IllegalStateException("Invalid length");
            try (InputStream input=connection.getInputStream(); FileOutputStream output=new FileOutputStream(partial())) {
                byte[] buffer=new byte[65536];int count;long received=0;
                while ((count=input.read(buffer))!=-1) {
                    received+=count;if(received>candidate.size)throw new IllegalStateException("Invalid length");
                    output.write(buffer,0,count);synchronized(lock){downloaded=received;}
                }
                output.getFD().sync();
            }
            verify(partial(),candidate);
            if (!partial().renameTo(apk())) throw new IllegalStateException("Storage unavailable");
            getContext().getSharedPreferences("rifa.updates",Context.MODE_PRIVATE).edit().putString("release",candidate.json().toString()).apply();
        } finally {connection.disconnect();}
    }
    @PluginMethod public void install(PluginCall call) {
        installerOpen=true;
        worker.execute(()->{
            final Release candidate;
            synchronized(lock){candidate=release;if(!status.equals("ready") || candidate==null){installerOpen=false;call.reject("La descarga todavía no terminó.");return;}}
            try {
                verify(apk(),candidate);
                getActivity().runOnUiThread(()->{
                    try {
                        if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                            installAfterPermission=true;
                            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getContext().getPackageName())));
                        } else openInstaller();
                        call.resolve();
                    } catch (Exception ignored) {installerOpen=false;call.reject("No se pudo abrir el instalador de Android.");}
                });
            } catch (Exception ignored) {installerOpen=false;setStatus("error","No se pudo verificar la actualización. Reintentá.");apk().delete();call.reject("No se pudo verificar la actualización.");}
        });
    }
    private void openInstaller() {
        Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",apk());
        Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getActivity().startActivity(intent);
        installerOpen=true;
    }
    @Override protected void handleOnResume() {
        super.handleOnResume();
        if (installAfterPermission) {
            installAfterPermission=false;
            installerOpen=false;
            if (getContext().getPackageManager().canRequestPackageInstalls()) {
                try {openInstaller();} catch (Exception ignored) {setStatus("error","No se pudo abrir el instalador. Reintentá.");}
            }
        } else installerOpen=false;
    }
    @Override protected void handleOnDestroy() {worker.shutdownNow();super.handleOnDestroy();}
}
