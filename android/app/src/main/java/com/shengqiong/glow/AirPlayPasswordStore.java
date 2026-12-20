package com.shengqiong.glow;

import android.content.Context;
import android.content.SharedPreferences;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;

public final class AirPlayPasswordStore {

    private static final String PREFS = "shengqiong";
    private static final String PREFIX = "airplay_password_";
    private static final String ID_PREFIX = "airplay_password_id_";
    private static final String REQUIRED_PREFIX = "airplay_password_required_";

    private AirPlayPasswordStore() {
    }

    public static String get(Context context, String host) {
        if (context == null || host == null || host.isEmpty()) {
            return "";
        }
        return prefs(context).getString(key(host), "");
    }

    public static String get(Context context, String host, String identity) {
        String byHost = get(context, host);
        if (!byHost.isEmpty() || context == null || identity == null
                || identity.trim().isEmpty()) {
            return byHost;
        }
        return prefs(context).getString(identityKey(identity), "");
    }

    public static void save(Context context, String host, String password) {
        save(context, host, null, password);
    }

    public static void save(Context context, String host, String identity, String password) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .putString(key(host), password == null ? "" : password);
        if (identity != null && !identity.trim().isEmpty()) {
            editor.putString(identityKey(identity), password == null ? "" : password);
        }
        editor.apply();
    }

    public static boolean wasPasswordRequired(Context context, String host, String identity) {
        if (context == null || host == null || host.isEmpty()) {
            return false;
        }
        SharedPreferences p = prefs(context);
        if (p.contains(requiredKey(host))) {
            return p.getBoolean(requiredKey(host), false);
        }
        return identity != null && !identity.trim().isEmpty()
                && p.getBoolean(requiredIdentityKey(identity), false);
    }

    public static void setPasswordRequired(Context context, String host, String identity,
                                           boolean required) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit()
                .putBoolean(requiredKey(host), required);
        if (identity != null && !identity.trim().isEmpty()) {
            editor.putBoolean(requiredIdentityKey(identity), required);
        }
        editor.apply();
    }

    public static void clear(Context context, String host) {
        clear(context, host, null);
    }

    public static void clear(Context context, String host, String identity) {
        if (context == null || host == null || host.isEmpty()) {
            return;
        }
        SharedPreferences.Editor editor = prefs(context).edit().remove(key(host));
        if (identity != null && !identity.trim().isEmpty()) {
            editor.remove(identityKey(identity));
        }
        editor.apply();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String key(String host) {
        return PREFIX + host.trim().toLowerCase(Locale.ROOT);
    }

    private static String requiredKey(String host) {
        return REQUIRED_PREFIX + host.trim().toLowerCase(Locale.ROOT);
    }

    private static String requiredIdentityKey(String identity) {
        String normalized = identity.trim().toLowerCase(Locale.ROOT);
        String uuid = UUID.nameUUIDFromBytes(
                normalized.getBytes(StandardCharsets.UTF_8)).toString();
        return REQUIRED_PREFIX + "id_" + uuid;
    }

    private static String identityKey(String identity) {
        String normalized = identity.trim().toLowerCase(Locale.ROOT);
        String uuid = UUID.nameUUIDFromBytes(
                normalized.getBytes(StandardCharsets.UTF_8)).toString();
        return ID_PREFIX + uuid;
    }
}
