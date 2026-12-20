package com.shengqiong.glow;

import android.content.Context;
import android.content.SharedPreferences;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;

public final class AirPlayPairingStore {

    private static final String PREFS = "shengqiong";
    private static final String CRED_PREFIX = "airplay_hap_cred_";
    private static final String CRED_ID_PREFIX = "airplay_hap_cred_id_";
    private static final String BLOCK_PREFIX = "airplay_hap_block_";
    private static final String BLOCK_ID_PREFIX = "airplay_hap_block_id_";

    private AirPlayPairingStore() {
    }

    public static String getCredentials(Context context, String host) {
        if (context == null || host == null || host.isEmpty()) {
            return "";
        }
        return prefs(context).getString(credentialKey(host), "");
    }

    public static String getCredentials(Context context, String host, String identity) {
        String byHost = getCredentials(context, host);
        if (!byHost.isEmpty() || context == null || identity == null
                || identity.trim().isEmpty()) {
            return byHost;
        }
        return prefs(context).getString(credentialIdentityKey(identity), "");
    }

    public static void saveCredentials(Context context, String host, String identity,
                                       String credentials) {
        if (context == null || host == null || host.isEmpty()
                || credentials == null || credentials.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .putString(credentialKey(host), credentials);
        if (identity != null && !identity.trim().isEmpty()) {
            editor.putString(credentialIdentityKey(identity), credentials);
        }
        editor.apply();
    }

    public static void clearCredentials(Context context, String host, String identity) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .remove(credentialKey(host));
        if (identity != null && !identity.trim().isEmpty()) {
            editor.remove(credentialIdentityKey(identity));
        }
        editor.apply();
    }

    public static long blockedUntil(Context context, String host, String identity) {
        if (context == null || host == null || host.isEmpty()) {
            return 0L;
        }
        SharedPreferences p = prefs(context);
        if (p.contains(blockKey(host))) {
            return p.getLong(blockKey(host), 0L);
        }
        return identity != null && !identity.trim().isEmpty()
                ? p.getLong(blockIdentityKey(identity), 0L) : 0L;
    }

    public static void setBlockedUntil(Context context, String host, String identity,
                                       long epochMillis) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .putLong(blockKey(host), Math.max(0L, epochMillis));
        if (identity != null && !identity.trim().isEmpty()) {
            editor.putLong(blockIdentityKey(identity), Math.max(0L, epochMillis));
        }
        editor.apply();
    }

    public static void clearBlocked(Context context, String host, String identity) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .remove(blockKey(host));
        if (identity != null && !identity.trim().isEmpty()) {
            editor.remove(blockIdentityKey(identity));
        }
        editor.apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String credentialKey(String host) {
        return CRED_PREFIX + host.trim().toLowerCase(Locale.ROOT);
    }

    private static String blockKey(String host) {
        return BLOCK_PREFIX + host.trim().toLowerCase(Locale.ROOT);
    }

    private static String credentialIdentityKey(String identity) {
        return CRED_ID_PREFIX + identityUuid(identity);
    }

    private static String blockIdentityKey(String identity) {
        return BLOCK_ID_PREFIX + identityUuid(identity);
    }

    private static String identityUuid(String identity) {
        String normalized = identity.trim().toLowerCase(Locale.ROOT);
        return UUID.nameUUIDFromBytes(
                normalized.getBytes(StandardCharsets.UTF_8)).toString();
    }
}
