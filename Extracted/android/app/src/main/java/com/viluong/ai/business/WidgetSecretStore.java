package com.viluong.ai.business;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** App-private AES/GCM storage for the widget's weather API key. */
final class WidgetSecretStore {
    private static final String ALIAS="vl_widget_weather_key_v1";
    private static final String PREF="vl_weather_calendar_widget";
    private static final String FIELD="weather_api_key_enc";
    private WidgetSecretStore() {}
    private static SecretKey key() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
        if(ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry)ks.getEntry(ALIAS,null)).getSecretKey();
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setRandomizedEncryptionRequired(true).build());
        return gen.generateKey();
    }
    static void save(Context c,String value) {
        try {
            if(value==null||value.trim().isEmpty()){c.getSharedPreferences(PREF,0).edit().remove(FIELD).apply();return;}
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE,key());
            byte[] encrypted=cipher.doFinal(value.trim().getBytes(StandardCharsets.UTF_8));
            byte[] iv=cipher.getIV(); byte[] all=new byte[iv.length+encrypted.length]; System.arraycopy(iv,0,all,0,iv.length); System.arraycopy(encrypted,0,all,iv.length,encrypted.length);
            c.getSharedPreferences(PREF,0).edit().putString(FIELD,Base64.encodeToString(all,Base64.NO_WRAP)).apply();
        } catch(Exception ignored) {}
    }
    static String read(Context c) {
        try {
            String raw=c.getSharedPreferences(PREF,0).getString(FIELD,""); if(raw.isEmpty()) return "";
            byte[] all=Base64.decode(raw,Base64.NO_WRAP); byte[] iv=new byte[12]; byte[] data=new byte[all.length-12];
            System.arraycopy(all,0,iv,0,12); System.arraycopy(all,12,data,0,data.length);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,iv));
            return new String(cipher.doFinal(data),StandardCharsets.UTF_8);
        } catch(Exception ignored){return "";}
    }
}
