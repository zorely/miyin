package com.xhd2005.puretone.player;

import android.content.Context;

import com.shengqiong.glow.AudioBuffer;
import com.shengqiong.glow.DeviceScanner;
import com.shengqiong.glow.ReceiverSession;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * AirPlay 2 音訊投送（迷音 Mein 1.0.10）。
 *
 * 協定實作來自響投 XiangTou（Apache-2.0，見 docs/airplay-xiangtou/NOTICE，
 * 本專案基於響投源代碼，非響投官方版本）。本檔案為迷音自己的接線：
 * 播放鏈 DSP 後 PCM 經 tap 轉 44.1 kHz / 16-bit / 立體聲餵入 ring，
 * ReceiverSession 負責 HAP 配對、加密 RTSP 與 RAOP ALAC 串流。
 * 僅使用者主動點擊裝置時啟動；停止即關閉，本地播放不開啟網路。
 */
public final class AirPlayCastController {

    public interface Callback {
        void onStreaming();

        void onError(String message);
    }

    private final Context appContext;
    private final AudioBuffer ring = new AudioBuffer(44100 * 2 * 4);
    private final AtomicBoolean casting = new AtomicBoolean(false);
    private volatile ReceiverSession session;
    private volatile String deviceName = "";

    public AirPlayCastController(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public boolean isCasting() {
        return casting.get();
    }

    public String deviceName() {
        return deviceName;
    }

    /** 開始投送。prepare（配對）為阻塞呼叫，須在背景執行緒。 */
    public void start(String name, String host, int port, String model,
                      String title, String artist, String album, long durationMs,
                      Callback callback) {
        stop();
        deviceName = name;
        DeviceScanner.Device device =
                new DeviceScanner.Device(name, host, port, model, "", "", "");
        ReceiverSession created = new ReceiverSession(device, ring,
                new ReceiverSession.Listener() {
                    @Override
                    public void onStreaming(ReceiverSession s) {
                        casting.set(true);
                        callback.onStreaming();
                    }

                    @Override
                    public void onError(ReceiverSession s, String message) {
                        casting.set(false);
                        callback.onError(message == null || message.isEmpty()
                                ? "AirPlay 投送失敗" : message);
                    }

                    @Override
                    public void onEnded(ReceiverSession s) {
                        casting.set(false);
                    }

                    @Override
                    public void onPasswordRequired(ReceiverSession s,
                                                   boolean wrongPassword,
                                                   boolean pairingRejected) {
                        callback.onError("此 AirPlay 裝置需要密碼，請先在裝置設定關閉密碼或改用其他裝置");
                    }

                    @Override
                    public void onPinCodeRequired(ReceiverSession s,
                                                  String deviceName, String host) {
                        callback.onError("此裝置需要在螢幕上輸入配對碼，目前版本尚不支援，請先在 Apple 裝置完成配對後重試");
                        s.stop();
                    }
                }, appContext);
        session = created;
        ring.clear();
        created.setMetadata(title, artist, album, null, durationMs, 0L);
        try {
            created.prepare();
        } catch (Exception e) {
            casting.set(false);
            session = null;
            String msg = e.getMessage();
            callback.onError(msg == null || msg.isEmpty()
                    ? "AirPlay 配對失敗，請確認同一 Wi-Fi 後重試" : msg);
            return;
        }
        created.startStreaming(0L);
    }

    public void stop() {
        casting.set(false);
        ReceiverSession s = session;
        session = null;
        if (s != null) {
            try {
                s.stop();
            } catch (Exception ignored) {
            }
        }
        ring.clear();
    }

    /** DSP tap 入口（播放執行緒）：轉 PCM16 立體聲並重取樣至 44100 後入 ring。 */
    public void onProcessedPcm(ByteBuffer buffer, int sampleRate, int channels, int encoding) {
        if (session == null || channels <= 0 || sampleRate <= 0) return;
        short[] stereo = toStereoPcm16(buffer, channels, encoding);
        if (stereo == null) return;
        short[] out = sampleRate == 44100 ? stereo : resample(stereo, sampleRate, 44100);
        if (out.length > 0) ring.write(out, out.length);
    }

    private short[] toStereoPcm16(ByteBuffer buffer, int channels, int encoding) {
        ByteBuffer dup = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN);
        int bytesPerSample;
        switch (encoding) {
            case androidx.media3.common.C.ENCODING_PCM_16BIT:
                bytesPerSample = 2;
                break;
            case androidx.media3.common.C.ENCODING_PCM_FLOAT:
            case androidx.media3.common.C.ENCODING_PCM_32BIT:
                bytesPerSample = 4;
                break;
            case androidx.media3.common.C.ENCODING_PCM_24BIT:
                bytesPerSample = 3;
                break;
            default:
                return null;
        }
        int frames = dup.remaining() / (bytesPerSample * channels);
        if (frames <= 0) return null;
        short[] out = new short[frames * 2];
        for (int f = 0; f < frames; f++) {
            int left = 0;
            int right = 0;
            for (int ch = 0; ch < channels; ch++) {
                int v;
                switch (encoding) {
                    case androidx.media3.common.C.ENCODING_PCM_16BIT:
                        v = dup.getShort();
                        break;
                    case androidx.media3.common.C.ENCODING_PCM_FLOAT:
                        v = (int) (Math.max(-1f, Math.min(1f, dup.getFloat())) * 32767f);
                        break;
                    case androidx.media3.common.C.ENCODING_PCM_24BIT:
                        dup.get();
                        v = (dup.get() & 0xFF) | (dup.get() << 8);
                        break;
                    default:
                        v = dup.getInt() >> 16;
                        break;
                }
                if (ch == 0) left = v;
                if (ch == 1) right = v;
            }
            if (channels == 1) right = left;
            out[f * 2] = (short) Math.max(-32768, Math.min(32767, left));
            out[f * 2 + 1] = (short) Math.max(-32768, Math.min(32767, right));
        }
        return out;
    }

    private short[] resample(short[] pcm, int fromRate, int toRate) {
        int inFrames = pcm.length / 2;
        if (inFrames <= 0) return pcm;
        int outFrames = Math.max(1, (int) ((long) inFrames * toRate / fromRate));
        short[] out = new short[outFrames * 2];
        for (int f = 0; f < outFrames; f++) {
            double srcPos = (double) f * fromRate / toRate;
            int idx = Math.min(inFrames - 1, (int) srcPos);
            double frac = Math.max(0.0, Math.min(1.0, srcPos - idx));
            int next = Math.min(idx + 1, inFrames - 1);
            for (int ch = 0; ch < 2; ch++) {
                double a = pcm[idx * 2 + ch];
                double b = pcm[next * 2 + ch];
                out[f * 2 + ch] = (short) Math.max(-32768,
                        Math.min(32767, (int) (a + (b - a) * frac)));
            }
        }
        return out;
    }
}
