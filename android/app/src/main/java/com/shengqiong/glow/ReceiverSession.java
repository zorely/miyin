// Based on XiangTou (Apache-2.0), modified for Mein single-device AirPlay cast. See docs/airplay-xiangtou/NOTICE.
package com.shengqiong.glow;

import android.content.Context;

import com.shengqiong.glow.airplay.AirPlaySession;
import com.shengqiong.glow.airplay.AirPlayPairing;

import kotlin.Unit;
import kotlin.jvm.functions.Function0;

import java.util.Collections;
import java.util.List;

public final class ReceiverSession {

    public interface Listener {
        void onStreaming(ReceiverSession session);

        void onError(ReceiverSession session, String message);

        void onEnded(ReceiverSession session);

        default void onVolume(ReceiverSession session, int percent) {
        }

        default void onRemoteCommand(ReceiverSession session, int command, long valueMs) {
        }

        default void onLinkRtt(ReceiverSession session, long rttMs) {
        }

        default void onPasswordRequired(ReceiverSession session, boolean wrongPassword,
                                        boolean pairingRejected) {
        }

        default void onPairingBackoff(ReceiverSession session, int retryAfterSeconds) {
        }

        default void onPinCodeRequired(ReceiverSession session, String deviceName, String host) {
        }
    }

    private static final int SAMPLE_RATE = 44100;

    final DeviceScanner.Device device;
    private final AudioBuffer ring;
    private final Listener listener;
    private final Context appContext;

    private volatile AirPlaySession audio;
    private volatile AirPlayPairing.Established established;
    private volatile boolean stopped;
    private volatile boolean prepared;
    private volatile boolean ended;
    private volatile long epochNtp;
    private volatile StartGate startGate;
    private volatile int initialVolumePercent = -1;
    private volatile int desiredVolumePercent = 100;
    private volatile long lastLocalVolumeAt;
    private volatile boolean muted;
    private volatile String metaTitle;
    private volatile String metaArtist;
    private volatile String metaAlbum;
    private volatile byte[] metaArtwork;
    private volatile long metaDurationMs;
    private volatile long metaPositionMs;
    private volatile boolean metaSet;
    private volatile boolean multiSelectAirPlay = true;
    private volatile boolean groupContainsGroupLeader = false;
    private volatile boolean dmapMetadataEnabled = true;
    private volatile boolean dmapArtworkEnabled = false;
    private volatile String groupUuid = "";
    private volatile List<String> peerAddresses = Collections.emptyList();
    private volatile long ssrc = -1L;
    private volatile boolean alacCompressionEnabled = true;
    private volatile boolean nativeMode = true;
    private volatile boolean weakNetworkMode;
    private volatile boolean performanceMode;
    private volatile boolean ultraMode;
    private volatile boolean ultraMultiDevice;
    private volatile String password = "";
    private final Object pinLock = new Object();
    private String pendingPin;
    private volatile boolean effectiveRequiresPassword;
    private volatile long syncOffsetMs;
    private Thread thread;

    public ReceiverSession(DeviceScanner.Device device, AudioBuffer ring, Listener listener,
                    Context appContext) {
        this.device = device;
        this.ring = ring;
        this.listener = listener;
        this.appContext = appContext;
        this.effectiveRequiresPassword = device.requiresPassword;
    }

    boolean isPrepared() {
        return prepared && !stopped && !ended;
    }

    boolean hasEnded() {
        return ended;
    }

    private AirPlayPairing.Established connectEstablished() throws Exception {
        String identity = device.passwordIdentity();
        String stored = AirPlayPairingStore.getCredentials(
                appContext, device.host, identity);

        if (!stored.isEmpty()) {
            try {
                Diag.log("ap2", device.name + " 复用已保存的 HAP 配对凭据");
                AirPlayPairing.Established verified =
                        AirPlayPairing.INSTANCE.connectWithStoredCredentials(
                                device.host, device.port, 12000, stored);
                AirPlayPairingStore.clearBlocked(appContext, device.host, identity);
                return verified;
            } catch (Throwable e) {
                Diag.log("ap2", device.name + " 配对凭据失效，清除后重新配对: "
                        + e.getMessage());
                AirPlayPairingStore.clearCredentials(appContext, device.host, identity);
            }
        }

        if (device.isAppleTVReceiver()) {
            Diag.log("ap2", device.name + " 使用 Apple TV 屏幕验证码配对链路");
            AirPlayPairing.Established est = AirPlayPairing.INSTANCE.connectWithPin(
                    device.host, device.port, 12000, this::awaitPinCode);
            String creds = AirPlayPairing.INSTANCE.credentialsFor(device.host);
            if (creds != null && !creds.isEmpty()) {
                AirPlayPairingStore.saveCredentials(
                        appContext, device.host, identity, creds);
                AirPlayPairingStore.clearBlocked(appContext, device.host, identity);
                Diag.log("ap2", device.name + " PIN 配对凭据已保存，下次连接直接 pair-verify");
            }
            return est;
        }

        if (effectiveRequiresPassword && password.isEmpty()) {
            throw new AirPlayPairing.PasswordRequired("connect",
                    "receiver requires a password but none is saved");
        }

        if (effectiveRequiresPassword) {

            Diag.log("ap2", device.name
                    + " 正常配对，AirPlay 密码作为 HAP PIN");
            AirPlayPairing.Established est = AirPlayPairing.INSTANCE.connectWithPassword(
                    device.host, device.port, 12000, password, true);
            String creds = AirPlayPairing.INSTANCE.credentialsFor(device.host);
            if (creds != null && !creds.isEmpty()) {
                AirPlayPairingStore.saveCredentials(
                        appContext, device.host, identity, creds);
                AirPlayPairingStore.clearBlocked(appContext, device.host, identity);
                Diag.log("ap2", device.name
                        + " HAP 配对凭据已保存，下次连接直接 pair-verify");
            }
            return est;
        }

        if (device.isMacReceiver()) {
            try {
                Diag.log("ap2", device.name + " 先尝试无需验证码的临时配对");
                return AirPlayPairing.INSTANCE.connect(
                        device.host, device.port, 12000, "");
            } catch (Exception first) {
                if (first instanceof AirPlayPairing.PasswordRequired) {
                    throw first;
                }
                if (!(first instanceof AirPlayPairing.PairingFailed)) {
                    throw first;
                }
                Diag.log("ap2", device.name + " 临时配对未通过，切换 Mac 屏幕验证码链路: "
                        + first.getMessage());
            }
            AirPlayPairing.Established est = AirPlayPairing.INSTANCE.connectWithPin(
                    device.host, device.port, 12000, this::awaitPinCode);
            String creds = AirPlayPairing.INSTANCE.credentialsFor(device.host);
            if (creds != null && !creds.isEmpty()) {
                AirPlayPairingStore.saveCredentials(
                        appContext, device.host, identity, creds);
                AirPlayPairingStore.clearBlocked(appContext, device.host, identity);
                Diag.log("ap2", device.name + " Mac PIN 配对凭据已保存");
            }
            return est;
        }

        Diag.log("ap2", device.name + " 使用临时配对 3939");
        return AirPlayPairing.INSTANCE.connect(device.host, device.port, 12000, "");
    }

    public void supplyPin(String pin) {
        synchronized (pinLock) {
            pendingPin = pin == null ? "" : pin;
            pinLock.notifyAll();
        }
    }

    private String awaitPinCode() {
        if (stopped) {
            return null;
        }
        listener.onPinCodeRequired(this, device.name, device.host);
        long deadline = System.currentTimeMillis() + 90000L;
        synchronized (pinLock) {
            while (pendingPin == null && !stopped
                    && System.currentTimeMillis() < deadline) {
                try {
                    pinLock.wait(500L);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            String pin = pendingPin;
            pendingPin = null;
            return pin;
        }
    }

    public void prepare() {
        try {
            String identity = device.passwordIdentity();
            long blockedUntil = AirPlayPairingStore.blockedUntil(
                    appContext, device.host, identity);
            long now = System.currentTimeMillis();
            if (blockedUntil > now) {
                long remain = Math.max(1L, (blockedUntil - now + 999L) / 1000L);
                throw new AirPlayPairing.PairingBackoff(
                        "cooldown",
                        "HomePod is still in pairing backoff",
                        (int) Math.min(Integer.MAX_VALUE, remain));
            }

            Boolean probed = AirPlayPairing.INSTANCE.probePasswordRequired(
                    device.host, device.port, 2500);
            effectiveRequiresPassword = probed != null ? probed : device.requiresPassword;
            boolean justEnabled = false;
            if (probed != null) {
                boolean wasRequired = AirPlayPasswordStore.wasPasswordRequired(
                        appContext, device.host, device.passwordIdentity());
                justEnabled = probed && !wasRequired;
                AirPlayPasswordStore.setPasswordRequired(appContext, device.host,
                        device.passwordIdentity(), probed);
                if (justEnabled) {

                    AirPlayPasswordStore.clear(appContext, device.host,
                            device.passwordIdentity());
                    AirPlayPairingStore.clearCredentials(appContext, device.host,
                            device.passwordIdentity());
                    AirPlayPairingStore.clearBlocked(appContext, device.host,
                            device.passwordIdentity());
                    password = "";
                }
            }
            Diag.log("ap2", device.name + " 密码探测: "
                    + (probed == null ? "失败，沿用 mDNS pw=" + device.requiresPassword
                    : probed ? "需要密码" : "不需要密码")
                    + (justEnabled ? "，从无密码变为有密码，要求重新输入" : ""));
            Diag.log("ap2", "开始 HAP 配对 " + device.name
                    + " (" + device.host + ":" + device.port + ")"
                    + (effectiveRequiresPassword && !password.isEmpty()
                    ? "（使用已保存密码）" : ""));
            AirPlayPairing.Established est = connectEstablished();
            established = est;
            if (stopped) {
                closeQuietly();
                return;
            }
            prepared = true;
            Diag.log("ap2", "配对成功 " + device.name + "，等待统一开流时钟");
        } catch (Throwable e) {
            ended = true;
            if (e instanceof AirPlayPairing.PairingBackoff) {
                int retry = Math.max(1,
                        ((AirPlayPairing.PairingBackoff) e).getRetryAfterSeconds());
                long until = System.currentTimeMillis() + retry * 1000L;
                AirPlayPairingStore.setBlockedUntil(appContext, device.host,
                        device.passwordIdentity(), until);
                Diag.log("ap2", device.name + " 配对被限流: " + e.getMessage()
                        + "，冷却 " + retry + " 秒");
                listener.onPairingBackoff(this, retry);
                listener.onError(this, "HomePod 正在限制配对，密码还没被检查；请重启 HomePod 后再试");
                closeQuietly();
                return;
            }
            if (e instanceof AirPlayPairing.WrongPin) {
                AirPlayPairingStore.clearCredentials(appContext, device.host,
                        device.passwordIdentity());
                Diag.log("ap2", device.name + " 配对 PIN/密码被拒绝: " + e.getMessage());
                if (device.isAppleTVReceiver() || device.isMacReceiver()) {
                    listener.onError(this, "验证码不正确，请重新点开始投送后再试");
                    return;
                }
                listener.onPasswordRequired(this, true, true);
                listener.onError(this, "配对失败，请重新输入密码");
                return;
            }
            if (e instanceof AirPlayPairing.PasswordRequired) {
                AirPlayPairingStore.clearCredentials(appContext, device.host,
                        device.passwordIdentity());
                boolean wrongPassword = !password.isEmpty();
                Diag.log("ap2", device.name
                        + (wrongPassword ? " AirPlay 密码错误" : " 需要 AirPlay 密码")
                        + ": " + e.getMessage());
                listener.onPasswordRequired(this, wrongPassword, true);
                listener.onError(this, wrongPassword
                        ? "AirPlay 密码错误，请重新输入"
                        : "需要 AirPlay 密码，请输入密码后重试");
                return;
            }
            if (e instanceof AirPlayPairing.PinRequired) {
                AirPlayPairingStore.clearCredentials(appContext, device.host,
                        device.passwordIdentity());
                Diag.log("ap2", device.name + " 要求 PIN 配对: " + e.getMessage());
                listener.onError(this, (device.isAppleTVReceiver() || device.isMacReceiver())
                        ? "设备要求屏幕验证码，请确认已在弹窗中输入后重试"
                        : "HomePod 要求 PIN 配对：请先在 iPhone「家庭」App 里"
                        + "把「扬声器访问」设为「同一网络」或「所有人」，再重试");
                return;
            }
            String msg = e.getMessage();
            if (msg == null || msg.isEmpty()) {
                msg = e.getClass().getSimpleName();
            }
            Diag.log("ap2", device.name + " 配对失败: " + msg);
            if (e instanceof AirPlayPairing.PairingFailed
                    && !device.isAppleTVReceiver() && !device.isMacReceiver()
                    && (msg.contains("authentication")
                    || msg.contains("rejected")
                    || msg.contains("HTTP 401")
                    || msg.contains("PIN")
                    || msg.contains("password"))) {
                listener.onPasswordRequired(this, true, true);
                listener.onError(this, "配对失败，请重新输入密码");
                return;
            }
            listener.onError(this, msg);
            closeQuietly();
        }
    }

    void setInitialVolumePercent(int percent) {
        initialVolumePercent = percent;
        desiredVolumePercent = Math.max(0, Math.min(100, percent));
    }

    boolean isMuted() {
        return muted;
    }

    void setMuted(boolean value) {
        muted = value;
        applyVolume(value ? 0 : desiredVolumePercent);
    }

    void setStartGate(StartGate gate) {
        startGate = gate;
    }

    void setSyncOffsetMs(long offsetMs) {
        syncOffsetMs = offsetMs;
        AirPlaySession s = audio;
        if (s != null) {
            s.setSyncOffsetMs(offsetMs);
        }
    }

    void setMultiSelectAirPlay(boolean enabled) {
        multiSelectAirPlay = enabled;
    }

    void setGroupContainsGroupLeader(boolean enabled) {
        groupContainsGroupLeader = enabled;
    }

    void setDmapMetadataEnabled(boolean enabled) {
        dmapMetadataEnabled = enabled;
    }

    void setDmapArtworkEnabled(boolean enabled) {
        dmapArtworkEnabled = enabled;
    }

    void setGroupUuid(String uuid) {
        groupUuid = uuid == null ? "" : uuid;
    }

    void setPeerAddresses(List<String> addresses) {
        peerAddresses = addresses == null
                ? Collections.emptyList() : Collections.unmodifiableList(addresses);
    }

    void setSsrc(long value) {
        ssrc = value;
    }

    void setAlacCompressionEnabled(boolean enabled) {
        alacCompressionEnabled = enabled;
        AirPlaySession s = audio;
        if (s != null) {
            s.setAlacCompressionEnabled(enabled);
        }
    }

    void setNativeModeEnabled(boolean enabled) {
        nativeMode = enabled;
        AirPlaySession s = audio;
        if (s != null) {
            s.setNativeModeEnabled(enabled);
        }
    }

    void setWeakNetworkEnabled(boolean enabled) {
        weakNetworkMode = enabled;
        AirPlaySession s = audio;
        if (s != null) {
            s.setWeakNetworkEnabled(enabled);
        }
    }

    void setPerformanceModeEnabled(boolean enabled) {
        performanceMode = enabled;
        AirPlaySession s = audio;
        if (s != null) {
            s.setPerformanceModeEnabled(enabled);
        }
    }

    void setUltraModeEnabled(boolean enabled, boolean multiDevice) {
        ultraMode = enabled;
        ultraMultiDevice = multiDevice;
        AirPlaySession s = audio;
        if (s != null) {
            s.setUltraModeEnabled(enabled, multiDevice);
        }
    }

    public void setPassword(String value) {
        password = value == null ? "" : value;
    }

    String localIp() {
        AirPlayPairing.Established est = established;
        return est == null ? null : est.getLocalIp();
    }

    public void setMetadata(String title, String artist, String album, byte[] artworkJpeg) {
        setMetadata(title, artist, album, artworkJpeg, 0L, 0L);
    }

    public void setMetadata(String title, String artist, String album, byte[] artworkJpeg,
                     long durationMs, long positionMs) {
        metaTitle = title;
        metaArtist = artist;
        metaAlbum = album;
        metaArtwork = artworkJpeg;
        metaDurationMs = Math.max(0L, durationMs);
        metaPositionMs = Math.max(0L, positionMs);
        metaSet = true;
        AirPlaySession s = audio;
        if (s != null) {
            s.setMetadata(title, artist, album, artworkJpeg, metaDurationMs, metaPositionMs);
        }
    }

    public void setProgress(long positionMs, long durationMs, boolean playing) {
        metaDurationMs = Math.max(0L, durationMs);
        metaPositionMs = Math.max(0L, positionMs);
        AirPlaySession s = audio;
        if (s != null) {
            s.setProgress(metaPositionMs, metaDurationMs, playing);
        }
    }

    public void startStreaming(long epochNtp) {
        if (!isPrepared()) {
            return;
        }
        this.epochNtp = epochNtp;
        thread = new Thread(this::stream, "ap2-" + device.name);
        thread.start();
    }

    private void stream() {
        try {
            // Mein 1.0.10: single-device cast, group sync removed.
            }
            Function0<Unit> onStreaming = () -> {

                Diag.log("ap2", "已经开始向 " + device.name + " 发送音频");
                listener.onStreaming(this);
                return Unit.INSTANCE;
            };
            AirPlaySession s = new AirPlaySession(
                    device.host,
                    established.getLocalIp(),
                    established.getChannel(),
                    established.getK64(),
                    new RingSource(ring, ultraMode),
                    SAMPLE_RATE,
                    onStreaming,
                    epochNtp,
                    startGate,
                    device.name,
                    groupUuid,
                    peerAddresses,
                    ssrc,
                    (command, valueMs) -> {
                        listener.onRemoteCommand(ReceiverSession.this, command, valueMs);
                    },
                    rttMs -> {
                        listener.onLinkRtt(ReceiverSession.this, rttMs);
                        return Unit.INSTANCE;
                    },
                    device.isAppleTVReceiver() || device.isMacReceiver());
            s.setAlacCompressionEnabled(alacCompressionEnabled);
            s.setPassword(password);
            s.setNativeModeEnabled(nativeMode);
            s.setWeakNetworkEnabled(weakNetworkMode);
            s.setPerformanceModeEnabled(performanceMode);
            s.setUltraModeEnabled(ultraMode, ultraMultiDevice);
            s.setMultiSelectAirPlay(multiSelectAirPlay);
            s.setGroupContainsGroupLeader(groupContainsGroupLeader);
            s.setDmapMetadataEnabled(dmapMetadataEnabled);
            s.setDmapArtworkEnabled(dmapArtworkEnabled);
            s.setSenderSupportsRelay(device.isHomePod());
            audio = s;
            s.setSyncOffsetMs(syncOffsetMs);
            s.setVolumeListener(db -> {
                int pct = Math.max(0, Math.min(100, Math.round((db + 30f) / 0.3f)));
                if (System.currentTimeMillis() - lastLocalVolumeAt < 1500L
                        && Math.abs(pct - desiredVolumePercent) > 2) {
                    Diag.log("ap2", device.name + " 忽略音量回显 " + pct + "%");
                    return kotlin.Unit.INSTANCE;
                }
                desiredVolumePercent = pct;
                if (!muted) {
                    listener.onVolume(this, pct);
                }
                return kotlin.Unit.INSTANCE;
            });
            if (metaSet) {
                s.setMetadata(metaTitle, metaArtist, metaAlbum, metaArtwork,
                        metaDurationMs, metaPositionMs);
            }
            int startVolume = muted ? 0 : initialVolumePercent;
            if (startVolume >= 0) {

                s.setVolumeDb(percentToDb(startVolume));
            }
            s.run();
            Diag.log("ap2", device.name + " 会话结束");
        } catch (Throwable e) {
            String msg = e.getMessage();
            if (msg == null || msg.isEmpty()) {
                msg = e.getClass().getSimpleName();
            }
            Diag.log("ap2", device.name + " 音频失败: " + msg);
            if (!stopped) {
                if (msg.contains("AirPlay 需要密码") || msg.contains("AirPlay 密码错误")) {
                    listener.onPasswordRequired(this,
                            msg.contains("密码错误"), false);
                }
                listener.onError(this, msg);
            }
        } finally {
            audio = null;
            ended = true;
            closeQuietly();
            listener.onEnded(this);
        }
    }

    private static float percentToDb(int percent) {
        return percent <= 0 ? -144f : (-30f + percent * 0.3f);
    }

    int volumePercent() {
        return desiredVolumePercent;
    }

    public void setVolumePercent(int percent) {
        lastLocalVolumeAt = System.currentTimeMillis();
        desiredVolumePercent = Math.max(0, Math.min(100, percent));
        if (!muted) {
            applyVolume(desiredVolumePercent);
        }
    }

    private void applyVolume(int percent) {
        AirPlaySession s = audio;
        if (s == null) {
            return;
        }
        float db = percentToDb(percent);
        try {
            s.setVolumeDb(db);
        } catch (Exception e) {
            Diag.log("ap2", "设置音量失败: " + e.getMessage());
        }
    }

    public void pause() {
        AirPlaySession s = audio;
        if (s != null) {
            s.requestPause();
        }
    }

    public void resume() {
        AirPlaySession s = audio;
        if (s != null) {
            s.requestResume();
        }
    }

    public void stop() {
        stopped = true;
        AirPlaySession s = audio;
        if (s != null) {
            try {
                s.requestStop();
            } catch (Exception ignored) {
            }
        }
        closeQuietly();
        Thread t = thread;
        if (t != null) {
            t.interrupt();
        }
    }

    private void closeQuietly() {
        AirPlayPairing.Established est = established;
        established = null;
        if (est != null) {
            try {
                est.getSocket().close();
            } catch (Exception ignored) {
            }
        }
    }

    private static final class RingSource implements AirPlaySession.PcmSource {

        private static final int ULTRA_HIGH_WATER_FRAMES = 44100 * 400 / 1000;
        private static final int ULTRA_LOW_WATER_FRAMES = 44100 * 200 / 1000;
        private final AudioBuffer ring;
        private final boolean ultraMode;
        private long lastDropLogMs;

        RingSource(AudioBuffer ring, boolean ultraMode) {
            this.ring = ring;
            this.ultraMode = ultraMode;
        }

        @Override
        public short[] nextInterleaved() {
            if (ultraMode) {

                int queued = ring.audioFrames();
                if (queued > ULTRA_HIGH_WATER_FRAMES) {
                    int dropped = ring.dropOldestFrames(
                            queued - ULTRA_LOW_WATER_FRAMES);
                    long now = System.currentTimeMillis();
                    if (now - lastDropLogMs >= 1000L) {
                        lastDropLogMs = now;
                        Diag.log("audio", "极致水位负反馈: 队列 " + queued
                                + " 帧，丢弃 " + dropped + " 帧");
                    }
                }
            }
            if (ring.bufferedFrames() < 352) {
                return null;
            }
            short[] buf = new short[352 * 2];
            ring.read(buf, 352);
            return buf;
        }

        @Override
        public boolean getFinished() {
            return false;
        }

        @Override
        public void discardBuffered() {
            ring.clear();
        }
    }
}
