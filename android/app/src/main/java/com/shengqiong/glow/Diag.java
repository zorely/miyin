package com.shengqiong.glow;

import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.Date;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CopyOnWriteArrayList;

public final class Diag {

    public interface Listener {
        void onLine(String line);
    }

    private static final int MAX_LINES = 600;
    private static final Deque<String> LINES = new ArrayDeque<>();

    private static volatile boolean enabled = false;
    private static final List<Listener> LISTENERS = new CopyOnWriteArrayList<>();
    private static final SimpleDateFormat TIME =
            new SimpleDateFormat("HH:mm:ss.SSS", Locale.US);

    private Diag() {
    }

    public static void setEnabled(boolean value) {
        enabled = value;
        if (!value) {
            clear();
        }
    }

    public static boolean isEnabled() {
        return enabled;
    }

    public static void log(String tag, String msg) {
        if (!enabled) {
            return;
        }
        String line = TIME.format(new Date()) + " [" + tag + "] " + msg;
        synchronized (LINES) {
            LINES.addLast(line);
            while (LINES.size() > MAX_LINES) {
                LINES.removeFirst();
            }
        }
        android.util.Log.d("XiangTou", line);
        for (Listener l : LISTENERS) {
            l.onLine(line);
        }
    }

    public static void addListener(Listener l) {
        if (!LISTENERS.contains(l)) {
            LISTENERS.add(l);
        }
    }

    public static void removeListener(Listener l) {
        LISTENERS.remove(l);
    }

    public static String dump() {
        StringBuilder sb = new StringBuilder();
        synchronized (LINES) {
            for (String s : LINES) {
                sb.append(s).append('\n');
            }
        }
        return sb.toString();
    }

    public static void clear() {
        synchronized (LINES) {
            LINES.clear();
        }
    }
}
