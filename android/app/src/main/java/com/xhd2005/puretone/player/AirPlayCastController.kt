package com.xhd2005.puretone.player

import android.content.Context
import com.shengqiong.glow.AudioBuffer
import com.shengqiong.glow.DeviceScanner
import com.shengqiong.glow.ReceiverSession
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean

/**
 * AirPlay 2 音訊投送（迷音 Mein 1.0.10）。
 *
 * 協定實作來自響投 XiangTou（Apache-2.0，見 docs/airplay-xiangtou/NOTICE，
 * 本專案基於響投源代碼，非響投官方版本）。本檔案為迷音自己的接線：
 * 播放鏈 DSP 後 PCM 經 tap 轉 44.1 kHz / 16-bit / 立體聲餵入 ring，
 * ReceiverSession 負責 HAP 配對、加密 RTSP 與 RAOP ALAC 串流。
 * 僅使用者主動點選裝置時啟動；停止即關閉，本地播放不開啟網路。
 */
class AirPlayCastController(private val appContext: Context) {

    private val ring = AudioBuffer(44100 * 2 * 4)
    @Volatile private var session: ReceiverSession? = null
    private val casting = AtomicBoolean(false)
    @Volatile var deviceName: String = ""
        private set

    fun isCasting(): Boolean = casting.get()

    /**
     * 開始投送。prepare（配對）為阻塞呼叫，須在背景執行緒；
     * onStreaming / onError 由會話執行緒回呼。
     */
    fun start(
        name: String,
        host: String,
        port: Int,
        model: String,
        title: String,
        artist: String,
        album: String,
        durationMs: Long,
        onStreaming: () -> Unit,
        onError: (String) -> Unit,
    ) {
        stop()
        deviceName = name
        val device = DeviceScanner.Device(name, host, port, model, "", "", "")
        val created = ReceiverSession(
            device,
            ring,
            object : ReceiverSession.Listener {
                override fun onStreaming(s: ReceiverSession) {
                    casting.set(true)
                    onStreaming()
                }

                override fun onError(s: ReceiverSession, message: String) {
                    casting.set(false)
                    onError(message.ifBlank { "AirPlay 投送失敗" })
                }

                override fun onEnded(s: ReceiverSession) {
                    casting.set(false)
                }

                override fun onPasswordRequired(
                    s: ReceiverSession,
                    wrongPassword: Boolean,
                    pairingRejected: Boolean,
                ) {
                    onError("此 AirPlay 裝置需要密碼，請先在裝置設定關閉密碼或改用其他裝置")
                }

                override fun onPinCodeRequired(
                    s: ReceiverSession,
                    deviceName: String,
                    host: String,
                ) {
                    onError("此裝置需要在螢幕上輸入配對碼，目前版本尚不支援，請先在 Apple 裝置完成配對後重試")
                    s.stop()
                }
            },
            appContext,
        )
        session = created
        ring.clear()
        created.setMetadata(title, artist, album, null, durationMs, 0L)
        try {
            created.prepare()
        } catch (e: Exception) {
            casting.set(false)
            session = null
            onError(e.message?.takeIf { it.isNotBlank() } ?: "AirPlay 配對失敗，請確認同一 Wi-Fi 後重試")
            return
        }
        created.startStreaming(0L)
    }

    fun setMetadata(title: String, artist: String, album: String, durationMs: Long, positionMs: Long) {
        session?.setMetadata(title, artist, album, null, durationMs, positionMs)
    }

    fun stop() {
        casting.set(false)
        runCatching { session?.stop() }
        session = null
        ring.clear()
    }

    /** DSP tap 入口（播放執行緒）：轉 PCM16 立體聲並重取樣至 44100 後入 ring。 */
    fun onProcessedPcm(buffer: ByteBuffer, sampleRate: Int, channels: Int, encoding: Int) {
        if (session == null || channels <= 0 || sampleRate <= 0) return
        val stereo = toStereoPcm16(buffer, channels, encoding) ?: return
        val out = if (sampleRate == 44100) stereo else resample(stereo, sampleRate, 44100)
        if (out.isNotEmpty()) ring.write(out, out.size)
    }

    private fun toStereoPcm16(buffer: ByteBuffer, channels: Int, encoding: Int): ShortArray? {
        val dup = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val frames = when (encoding) {
            androidx.media3.common.C.ENCODING_PCM_16BIT -> dup.remaining() / (2 * channels)
            androidx.media3.common.C.ENCODING_PCM_FLOAT -> dup.remaining() / (4 * channels)
            androidx.media3.common.C.ENCODING_PCM_24BIT -> dup.remaining() / (3 * channels)
            androidx.media3.common.C.ENCODING_PCM_32BIT -> dup.remaining() / (4 * channels)
            else -> return null
        }
        if (frames <= 0) return null
        val out = ShortArray(frames * 2)
        for (f in 0 until frames) {
            var left = 0
            var right = 0
            for (ch in 0 until channels) {
                val v = when (encoding) {
                    androidx.media3.common.C.ENCODING_PCM_16BIT -> dup.short.toInt()
                    androidx.media3.common.C.ENCODING_PCM_FLOAT ->
                        (dup.float.coerceIn(-1f, 1f) * 32767f).toInt()
                    androidx.media3.common.C.ENCODING_PCM_24BIT -> {
                        dup.get(); ((dup.get().toInt() and 0xFF) or (dup.get().toInt() shl 8))
                    }
                    else -> dup.int shr 16
                }
                if (ch == 0) left = v
                if (ch == 1) right = v
            }
            if (channels == 1) right = left
            out[f * 2] = left.coerceIn(-32768, 32767).toShort()
            out[f * 2 + 1] = right.coerceIn(-32768, 32767).toShort()
        }
        return out
    }

    private fun resample(pcm: ShortArray, fromRate: Int, toRate: Int): ShortArray {
        val inFrames = pcm.size / 2
        if (inFrames <= 0) return pcm
        val outFrames = maxOf(1, (inFrames.toLong() * toRate / fromRate).toInt())
        val out = ShortArray(outFrames * 2)
        for (f in 0 until outFrames) {
            val srcPos = f.toDouble() * fromRate / toRate
            val idx = srcPos.toInt().coerceIn(0, inFrames - 1)
            val frac = (srcPos - idx).coerceIn(0.0, 1.0)
            val next = minOf(idx + 1, inFrames - 1)
            for (ch in 0..1) {
                val a = pcm[idx * 2 + ch].toDouble()
                val b = pcm[next * 2 + ch].toDouble()
                out[f * 2 + ch] = (a + (b - a) * frac).toInt()
                    .coerceIn(-32768, 32767).toShort()
            }
        }
        return out
    }
}
