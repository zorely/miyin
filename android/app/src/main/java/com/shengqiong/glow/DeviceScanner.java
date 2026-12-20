package com.shengqiong.glow;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;

import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.HashSet;

public final class DeviceScanner {

    public static final class Device {
        public final String name;
        public final String host;
        public final int port;
        public final String model;
        public final String codecs;
        public final String encryption;
        public final String txtSummary;

        public final boolean groupMember;
        public final boolean requiresPassword;

        public Device(String name, String host, int port, String model,
                      String codecs, String encryption, String txtSummary) {
            this(name, host, port, model, codecs, encryption, txtSummary, false, false);
        }

        public Device(String name, String host, int port, String model,
                      String codecs, String encryption, String txtSummary,
                      boolean groupMember, boolean requiresPassword) {
            this.name = name;
            this.host = host;
            this.port = port;
            this.model = model;
            this.codecs = codecs;
            this.encryption = encryption;
            this.txtSummary = txtSummary;
            this.groupMember = groupMember;
            this.requiresPassword = requiresPassword;
        }

        public String passwordIdentity() {
            return (name == null ? "" : name.trim())
                    + "|" + (model == null ? "" : model.trim());
        }

        private String identityText() {
            return ((model == null ? "" : model) + " "
                    + (name == null ? "" : name)).toLowerCase(Locale.ROOT);
        }

        private String modelText() {
            return model == null ? "" : model.trim().toLowerCase(Locale.ROOT);
        }

        public boolean isHomePodMini() {
            String m = modelText();
            return identityText().contains("mini")
                    || m.startsWith("audioaccessory5")
                    || m.startsWith("audioaccessory11")
                    || m.contains("mini（第 2 代）")
                    || m.contains("mini (第 2 代)");
        }

        public boolean isHomePodMiniSecondGeneration() {
            if (!isHomePodMini()) {
                return false;
            }
            String m = modelText();
            return m.startsWith("audioaccessory11")
                    || m.contains("mini（第 2 代）")
                    || m.contains("mini (第 2 代)");
        }

        public boolean isHomePodSecondGeneration() {
            String m = modelText();
            return !isHomePodMini()
                    && (m.startsWith("audioaccessory6")
                    || m.contains("第 2 代")
                    || m.contains("2nd generation"));
        }

        public boolean isHomePodFirstGeneration() {
            String m = modelText();
            return !isHomePodMini() && !isHomePodSecondGeneration()
                    && (m.startsWith("audioaccessory1") || m.contains("第 1 代"));
        }

        public int ledCount() {
            if (isHomePodMini()) {
                return 19;
            }
            if (isHomePodSecondGeneration()) {
                return 37;
            }
            return 19;
        }

        public boolean isAppleTVReceiver() {
            String m = modelText();
            return m.startsWith("appletv") || identityText().contains("apple tv");
        }

        public boolean isMacReceiver() {
            String m = modelText();
            return m.startsWith("mac") || m.startsWith("imac")
                    || m.contains("macbook") || m.contains("mac mini")
                    || m.contains("mac studio") || m.contains("mac pro");
        }

        public boolean isHomePod() {
            if (isHomePodMini() || isHomePodFirstGeneration() || isHomePodSecondGeneration()) {
                return true;
            }
            return identityText().contains("homepod");
        }

        public String displayModel() {
            String m = modelText();
            if (isHomePodMini()) {
                return isHomePodMiniSecondGeneration()
                        ? "HomePod mini（第 2 代）" : "HomePod mini";
            }
            if (isHomePodSecondGeneration()) {
                return "HomePod（第 2 代）";
            }
            if (isHomePodFirstGeneration()) {
                return "HomePod（第 1 代）";
            }
            if (isHomePod()) {
                return "HomePod";
            }
            if (isAppleTVReceiver()) {
                return "Apple TV";
            }
            if (isMacReceiver()) {
                if (m.contains("macbookpro")) {
                    return "MacBook Pro";
                }
                if (m.contains("macbookair")) {
                    return "MacBook Air";
                }
                if (m.contains("imac")) {
                    return "iMac";
                }
                if (m.contains("mac mini") || m.contains("macmini")) {
                    return "Mac mini";
                }
                if (m.contains("mac studio") || m.contains("macstudio")) {
                    return "Mac Studio";
                }
                if (m.contains("mac pro") || m.contains("macpro")) {
                    return "Mac Pro";
                }
                return "Mac";
            }
            return model == null || model.trim().isEmpty() ? "AirPlay 接收器" : model;
        }

    }

    public interface Callback {
        void onDevice(Device device);

        void onScanning(boolean scanning);

        void onError(String message);
    }

    private final NsdManager nsd;
    private final Callback callback;
    private final String serviceType;
    private final ArrayDeque<NsdServiceInfo> resolveQueue = new ArrayDeque<>();
    private final Map<String, Integer> resolveAttempts = new HashMap<>();
    private final Set<String> delivered = new HashSet<>();
    private boolean resolving;
    private boolean scanning;

    private final NsdManager.DiscoveryListener discoveryListener = new NsdManager.DiscoveryListener() {
        @Override
        public void onStartDiscoveryFailed(String serviceType, int errorCode) {
            scanning = false;
            callback.onScanning(false);
            callback.onError("启动 mDNS 扫描失败，错误码 " + errorCode);
        }

        @Override
        public void onStopDiscoveryFailed(String serviceType, int errorCode) {
            scanning = false;
            callback.onScanning(false);
        }

        @Override
        public void onDiscoveryStarted(String serviceType) {
            scanning = true;
            callback.onScanning(true);
            Diag.log("mdns", "开始搜索 " + serviceType);
        }

        @Override
        public void onDiscoveryStopped(String serviceType) {
            scanning = false;
            callback.onScanning(false);
        }

        @Override
        public void onServiceFound(NsdServiceInfo serviceInfo) {
            Diag.log("mdns", "发现设备 " + serviceInfo.getServiceName());
            enqueue(serviceInfo);
        }

        @Override
        public void onServiceLost(NsdServiceInfo serviceInfo) {
            Diag.log("mdns", "设备消失 " + serviceInfo.getServiceName());
        }
    };

    private final NsdManager.ResolveListener resolveListener = new NsdManager.ResolveListener() {
        @Override
        public void onResolveFailed(NsdServiceInfo serviceInfo, int errorCode) {
            String key = serviceInfo.getServiceName();
            int attempts = resolveAttempts.containsKey(key) ? resolveAttempts.get(key) : 0;
            resolveAttempts.put(key, attempts + 1);
            Diag.log("mdns", "解析失败 " + key + " code=" + errorCode + " 第 " + (attempts + 1) + " 次");
            resolving = false;
            if (attempts < 1) {
                resolveQueue.addLast(serviceInfo);
            }
            pump();
        }

        @Override
        public void onServiceResolved(NsdServiceInfo info) {
            resolving = false;
            handleResolved(info);
            pump();
        }
    };

    public DeviceScanner(Context context, Callback callback) {
        this(context, callback, "_raop._tcp");
    }

    public DeviceScanner(Context context, Callback callback, String serviceType) {
        this.nsd = (NsdManager) context.getApplicationContext()
                .getSystemService(Context.NSD_SERVICE);
        this.callback = callback;
        this.serviceType = serviceType;
    }

    public void start() {
        if (nsd == null || scanning) {
            return;
        }
        try {
            nsd.discoverServices(serviceType, NsdManager.PROTOCOL_DNS_SD, discoveryListener);
        } catch (Exception e) {
            callback.onError("无法启动 mDNS：" + e.getMessage());
        }
    }

    public void resetDelivered() {
        delivered.clear();
    }

    public void stop() {
        if (nsd == null) {
            return;
        }
        try {
            nsd.stopServiceDiscovery(discoveryListener);
        } catch (Exception ignored) {
        }
        scanning = false;
    }

    private void enqueue(NsdServiceInfo info) {
        resolveQueue.addLast(info);
        pump();
    }

    private void pump() {
        if (resolving || resolveQueue.isEmpty()) {
            return;
        }
        resolving = true;
        NsdServiceInfo info = resolveQueue.pollFirst();
        try {
            nsd.resolveService(info, resolveListener);
        } catch (Exception e) {
            resolving = false;
            Diag.log("mdns", "resolve 抛异常: " + e.getMessage());
        }
    }

    private void handleResolved(NsdServiceInfo info) {
        if (info.getHost() == null) {
            return;
        }
        String host = info.getHost().getHostAddress();
        int port = info.getPort() > 0 ? info.getPort() : 5000;
        String key = host + ":" + port + ":" + info.getServiceType();
        if (delivered.contains(key)) {
            return;
        }
        delivered.add(key);

        Map<String, byte[]> attrs = info.getAttributes();
        String cn = attr(attrs, "cn", "0,1,2,3");
        String et = attr(attrs, "et", "0");
        String am = attr(attrs, "am", "");
        String vs = attr(attrs, "vs", "");
        String gcgl = attr(attrs, "gcgl", "");
        byte[] pwRaw = attrs == null ? null : attrs.get("pw");
        boolean hasPwKey = pwRaw != null;
        String pw = hasPwKey
                ? (pwRaw.length == 0 ? "1" : new String(pwRaw))
                : "false";
        boolean requiresPassword = hasPwKey
                && !"0".equals(pw.trim())
                && !"false".equalsIgnoreCase(pw.trim());
        String pk = attrs != null && attrs.containsKey("pk")
                ? String.valueOf(attrs.get("pk").length) : "0";

        String rawName = info.getServiceName() == null ? "" : info.getServiceName();
        String name = rawName;
        int at = rawName.indexOf('@');
        if (at >= 0 && at + 1 < rawName.length()) {
            name = rawName.substring(at + 1);
        }
        if (name.trim().isEmpty()) {
            name = "AirPlay 设备";
        }

        String modelRaw = am == null || am.trim().isEmpty() ? attr(attrs, "md", "") : am.trim();
        String model = mapModel(modelRaw);
        boolean groupMember = "0".equals(gcgl);
        String summary = "cn=" + cn + " · et=" + et + " · vs=" + vs
                + " · am=" + (modelRaw.isEmpty() ? "-" : modelRaw)
                + " · gcgl=" + (gcgl.isEmpty() ? "-" : gcgl) + " · pw=" + pw
                + " · pk=" + pk + "B";
        Diag.log("mdns", "解析完成 " + name + " " + host + ":" + port + " " + summary);
        callback.onDevice(new Device(name, host, port, model, cn, et, summary,
                groupMember, requiresPassword));
    }

    private static String mapModel(String am) {
        if (am == null || am.trim().isEmpty()) {
            return "AirPlay 接收器";
        }
        switch (am.trim()) {

            case "AudioAccessory1,1":
            case "AudioAccessory1,2":
            case "AudioAccessory5,1":
            case "AudioAccessory5,2":
            case "AudioAccessory6,1":
            case "AudioAccessory6,2":
            case "AudioAccessory11,1":
            case "AudioAccessory11,2":
                return am.trim();
            case "AirPort4,107":
            case "AirPort10,115":
                return "AirPort Express";
            case "AppleTV3,1":
            case "AppleTV3,2":
                return "Apple TV";
            case "AppleTV5,3":
                return "Apple TV HD";
            case "AppleTV6,2":
            case "AppleTV11,1":
            case "AppleTV14,1":
                return "Apple TV 4K";
            default:
                if (am.isEmpty()) {
                    return "AirPlay 接收器";
                }
                return am;
        }
    }

    private static String attr(Map<String, byte[]> attrs, String key, String def) {
        if (attrs == null) {
            return def;
        }
        byte[] v = attrs.get(key);
        if (v == null || v.length == 0) {
            return def;
        }
        return new String(v);
    }
}
