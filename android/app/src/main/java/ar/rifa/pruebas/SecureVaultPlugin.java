package ar.rifa.pruebas;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** AES-GCM values; the non-exportable encryption key lives in Android Keystore. */
@CapacitorPlugin(name = "SecureVault")
public class SecureVaultPlugin extends Plugin {
    private static final String ALIAS = "rifa.session.v1";
    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("rifa.vault", Context.MODE_PRIVATE);
    }
    private synchronized SecretKey encryptionKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return generator.generateKey();
    }
    private String requireKey(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.length() > 300) throw new IllegalArgumentException();
        return key;
    }
    @PluginMethod public void get(PluginCall call) {
        try {
            String key = requireKey(call);
            String stored = prefs().getString(key, null);
            JSObject result = new JSObject();
            if (stored == null) result.put("value", JSObject.NULL);
            else {
                String[] parts = stored.split(":", 2);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, encryptionKey(),
                    new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
                cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
                result.put("value", new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            }
            call.resolve(result);
        } catch (Exception error) { call.reject("No se pudo leer el almacenamiento seguro."); }
    }
    @PluginMethod public void set(PluginCall call) {
        try {
            String key = requireKey(call), value = call.getString("value");
            if (value == null || value.length() > 100000) throw new IllegalArgumentException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, encryptionKey());
            cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
            String sealed = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" +
                Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            if (!prefs().edit().putString(key, sealed).commit()) throw new IllegalStateException();
            call.resolve();
        } catch (Exception error) { call.reject("No se pudo guardar la sesión de forma segura."); }
    }
    @PluginMethod public void remove(PluginCall call) {
        try {
            if (!prefs().edit().remove(requireKey(call)).commit()) throw new IllegalStateException();
            call.resolve();
        } catch (Exception error) { call.reject("No se pudo actualizar el almacenamiento seguro."); }
    }
}
