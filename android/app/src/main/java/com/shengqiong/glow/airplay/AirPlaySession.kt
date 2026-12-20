package com.shengqiong.glow.airplay

import com.shengqiong.glow.StartGate
import java.io.ByteArrayOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.Socket
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import kotlin.math.abs
import kotlin.random.Random

class AirPlaySession(
    private val host: String,
    private val localIp: String,
    private val channel: RtspChannel,

    private val k64: ByteArray,

    private val pcm: PcmSource,

    private val sampleRate: Int = 44100,

    private val onStreaming: () -> Unit = {},

    private val epochNtpOverride: Long = 0L,

    private val startGate: StartGate? = null,

    private val debugName: String = "",

    private val groupUuidOverride: String = "",

    private val peerAddresses: List<String> = emptyList(),

    private val ssrcOverride: Long = -1L,

    private val remoteCommandSink: RemoteCommandSink? = null,

    private val onLinkRtt: ((Long) -> Unit)? = null,

    private val systemVolumeTarget: Boolean = false,
) {

    fun interface RemoteCommandSink {
        fun onRemoteCommand(command: Int, valueMs: Long)
    }

    companion object {
        @JvmStatic
        @Volatile
        var redundantPacketsEnabled: Boolean = false

        const val REMOTE_CMD_PLAY = 0
        const val REMOTE_CMD_PAUSE = 1
        const val REMOTE_CMD_TOGGLE_PLAY_PAUSE = 2
        const val REMOTE_CMD_STOP = 3
        const val REMOTE_CMD_NEXT = 4
        const val REMOTE_CMD_PREVIOUS = 5
        const val REMOTE_CMD_SEEK = 6
        const val REMOTE_CMD_SKIP = 7
    }

    interface PcmSource {

        fun nextInterleaved(): ShortArray?

        val finished: Boolean

        fun discardBuffered()
    }

    @Volatile
    private var stopRequested = false

    @Volatile
    private var pauseRequested = false

    @Volatile
    private var paused = false

    @Volatile
    private var targetSyncOffsetMs: Long = 0L

    @Volatile
    private var appliedSyncOffsetMs: Long = 0L

    @Volatile
    private var multiSelectAirPlay: Boolean = true

    @Volatile
    private var groupContainsGroupLeader: Boolean = false

    @Volatile
    private var dmapMetadataEnabled: Boolean = true

    @Volatile
    private var dmapArtworkEnabled: Boolean = false

    @Volatile
    private var senderSupportsRelay: Boolean = false

    @Volatile
    private var alacCompressionEnabled: Boolean = true

    @Volatile
    private var nativeMode: Boolean = true

    @Volatile
    private var weakNetworkMode: Boolean = false

    @Volatile
    private var performanceMode: Boolean = false

    @Volatile
    private var ultraMode: Boolean = false

    @Volatile
    private var ultraMultiDevice: Boolean = false

    @Volatile
    private var password: String = ""

    fun setPassword(value: String?) {
        password = value.orEmpty()
    }

    private val protocolLatencyFrames: Int
        get() = when {
            ultraMode -> AudioRtp.ultraLatencyFor(sampleRate, ultraMultiDevice)
            performanceMode -> AudioRtp.performanceLatencyFor(sampleRate)
            weakNetworkMode -> AudioRtp.weakNetworkLatencyFor(sampleRate)
            nativeMode -> AudioRtp.nativeLatencyFor(sampleRate)
            else -> AudioRtp.latencyFor(sampleRate)
        }

    fun setNativeModeEnabled(enabled: Boolean) {
        nativeMode = enabled
        if (enabled) {
            weakNetworkMode = false
            performanceMode = false
            ultraMode = false
        }
        ProtocolLog.log("[$TAG] native mode ${if (enabled) "on" else "off"}")
    }

    fun setWeakNetworkEnabled(enabled: Boolean) {
        weakNetworkMode = enabled
        if (enabled) {
            nativeMode = false
            performanceMode = false
            ultraMode = false
        }
        ProtocolLog.log("[$TAG] weak network mode ${if (enabled) "on" else "off"}")
    }

    fun setPerformanceModeEnabled(enabled: Boolean) {
        performanceMode = enabled
        if (enabled) {
            nativeMode = false
            weakNetworkMode = false
            ultraMode = false
            targetSyncOffsetMs = targetSyncOffsetMs.coerceIn(-20L, 20L)
        }
        ProtocolLog.log("[$TAG] performance mode ${if (enabled) "on" else "off"}")
    }

    fun setUltraModeEnabled(enabled: Boolean, multiDevice: Boolean = false) {
        ultraMode = enabled
        ultraMultiDevice = multiDevice
        if (enabled) {
            nativeMode = false
            weakNetworkMode = false
            performanceMode = false
            targetSyncOffsetMs = targetSyncOffsetMs.coerceIn(-10L, 10L)
        }
        ProtocolLog.log(
            "[$TAG] ultra mode ${if (enabled) "on" else "off"} " +
                "multi=$multiDevice target=${AudioRtp.ultraLatencyFor(sampleRate, multiDevice) * 1000L / sampleRate}ms")
    }

    fun setSenderSupportsRelay(enabled: Boolean) {
        senderSupportsRelay = enabled
    }

    fun setAlacCompressionEnabled(enabled: Boolean) {
        if (alacCompressionEnabled != enabled) {
            alacCompressionEnabled = enabled
            ProtocolLog.log("[$TAG] ALAC compression ${if (enabled) "on" else "off"}")
        }
    }

    fun setMultiSelectAirPlay(enabled: Boolean) {
        multiSelectAirPlay = enabled
    }

    fun setGroupContainsGroupLeader(enabled: Boolean) {
        groupContainsGroupLeader = enabled
    }

    fun setDmapMetadataEnabled(enabled: Boolean) {
        dmapMetadataEnabled = enabled
    }

    fun setDmapArtworkEnabled(enabled: Boolean) {
        dmapArtworkEnabled = enabled
    }

    fun requestStop() {
        stopRequested = true
        pauseRequested = false
    }

    fun requestPause() {
        pauseRequested = true
    }

    fun requestResume() {
        pauseRequested = false
    }

    private fun sendPauseTeardown(): Boolean {
        return try {
            val body = BplistWriter.write(mapOf(
                "streams" to listOf(mapOf(
                    "streamID" to 0,
                    "type" to 0x60,
                )),
            ))
            val resp = rtsp(
                "TEARDOWN", rtspUri, body,
                "application/x-apple-binary-plist",
            )
            ProtocolLog.log("[$TAG] pause TEARDOWN -> ${resp.status}")
            resp.status / 100 == 2
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] pause TEARDOWN failed: ${e.message}")
            false
        }
    }

    fun setSyncOffsetMs(offsetMs: Long) {
        val limit = when {
            ultraMode -> 10L
            performanceMode -> 20L
            else -> 150L
        }
        targetSyncOffsetMs = offsetMs.coerceIn(-limit, limit)
    }

    private val rtspLock = Any()

    @Volatile
    private var volumeDb: Float = -9.0f

    private val volumeDirty = AtomicBoolean(false)

    private var volumeListener: ((Float) -> Unit)? = null

    @Volatile
    private var volumeExplicit = false

    @Volatile
    private var infoVolumeDb: Float? = null

    @Volatile
    private var lastSyncedVolumeDb: Float = Float.NaN

    @Volatile
    private var volumeSettlingUntilMs = 0L

    @Volatile
    private var receiverVolumeControlType = -1

    @Volatile
    private var mrpDeviceUid = ""

    @Volatile
    private var mrpVolumeAvailable = true

    @Volatile
    private var mrpVolumeCapability = 0

    @Volatile
    private var lastMrpVolumeProbeMs = 0L

    private val metadataDirty = AtomicBoolean(false)

    private val progressDirty = AtomicBoolean(false)

    @Volatile
    private var streamReady = false

    fun setVolumeDb(db: Float) {
        volumeDb = db
        volumeExplicit = true
        volumeDirty.set(true)
    }

    fun setVolumeListener(listener: ((Float) -> Unit)?) {
        volumeListener = listener
    }

    private fun probeVolumeDb(log: Boolean = true): Float? {
        return try {
            val resp = rtsp(
                "GET_PARAMETER", rtspUri,
                "volume\r\n".toByteArray(Charsets.US_ASCII),
                "text/parameters",
            )
            val raw = resp.body
            if (raw.size >= 8 && raw.copyOfRange(0, 8).toString(Charsets.US_ASCII) == "bplist00") {
                val dict = BplistReader.read(raw) as? BplistReader.Val.Dict
                val db = dict?.let { bplistVolumeDb(it) }
                if (log) ProtocolLog.log("[$TAG] GET_PARAMETER volume (bplist) -> ${resp.status} ${db}dB")
                return if (resp.status / 100 == 2) db else null
            }
            val body = raw.toString(Charsets.ISO_8859_1).trim()
            if (log) ProtocolLog.log("[$TAG] GET_PARAMETER volume -> ${resp.status} body=$body")
            if (resp.status / 100 == 2) {
                val value = Regex(
                    "(?i)(?:volume|initialVolume|currentVolume|mrVolume)\\s*:\\s*(-?[0-9.]+)")
                    .find(body)?.groupValues?.get(1)?.toFloatOrNull()
                if (value != null && value > 0f && value <= 1f) -30f + value * 30f else value
            } else {
                null
            }
        } catch (e: Exception) {
            if (log) ProtocolLog.log("[$TAG] GET_PARAMETER volume failed: ${e.message}")
            null
        }
    }

    private fun applyReceiverVolume(db: Float, source: String) {
        if (!db.isFinite() || stopRequested || volumeDirty.get()) return
        volumeDb = db
        if (lastSyncedVolumeDb.isNaN() || abs(db - lastSyncedVolumeDb) >= 0.05f) {
            lastSyncedVolumeDb = db
            ProtocolLog.log(
                "[$TAG] receiver volume ($source) -> " +
                    "${"%.3f".format(java.util.Locale.US, db)}dB")
            volumeListener?.invoke(db)
        }
    }

    private fun applyReceiverVolumePercent(percent: Float, source: String) {
        if (!percent.isFinite()) return
        val clamped = percent.coerceIn(0f, 1f)
        applyReceiverVolume(-30f + clamped * 30f, source)
    }

    private fun applyReceiverVolumeAuto(value: Float, source: String) {
        if (value >= 0f && value <= 1f) {
            applyReceiverVolumePercent(value, source)
        } else {
            applyReceiverVolume(value, source)
        }
    }

    private fun syncVolumeFromReceiver(log: Boolean = false) {
        if (volumeDirty.get() || stopRequested) return
        if (System.currentTimeMillis() < volumeSettlingUntilMs) return
        val db = probeVolumeDb(log)
        if (db != null) {
            if (volumeDirty.get() || stopRequested) return
            applyReceiverVolume(db, "poll")
            return
        }
        if (!systemVolumeTarget) return
        val now = System.currentTimeMillis()
        if (now - lastMrpVolumeProbeMs < 1000L) return
        lastMrpVolumeProbeMs = now
        try {
            val resp = postMrp(MediaRemote.getVolume(mrpDeviceUid))
            val update = MrpVolume.parseBody(resp.body)
            if (update?.deviceUid?.isNotBlank() == true) {
                mrpDeviceUid = update.deviceUid
            }
            val volume01 = update?.volume01
            ProtocolLog.log(
                "[$TAG] MRP get-volume -> ${resp.status} " +
                    "value=${volume01 ?: "none"} uid=${mrpDeviceUid.ifBlank { "-" }}")
            if (volume01 != null && volume01.isFinite()) {
                if (volume01 >= 0f && volume01 <= 1f) {
                    applyReceiverVolume(-30f + volume01 * 30f, "mrp-poll")
                }
            }
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] MRP get-volume failed: ${e.message}")
        }
    }

    private fun flushVolumeNow(): Boolean {
        val db = volumeDb
        var applied = false
        try {
            val resp = rtsp(
                "SET_PARAMETER", rtspUri,
                "volume: ${"%.6f".format(java.util.Locale.US, db)}"
                    .toByteArray(Charsets.US_ASCII),
                "text/parameters",
            )
            ProtocolLog.log("[$TAG] SET_PARAMETER volume $db -> ${resp.status}")
            applied = resp.status / 100 == 2
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] SET_PARAMETER volume failed: ${e.message}")
        }
        if (systemVolumeTarget) {
            if (sendMrpVolumeSet(db)) applied = true
        }
        if (applied) {
            volumeDirty.set(false)
            volumeSettlingUntilMs = System.currentTimeMillis() + 1500L
        }
        return applied
    }

    private fun sendMrpVolumeSet(db: Float): Boolean {
        val volume01 = ((db + 30f) / 30f).coerceIn(0f, 1f)
        return try {
            val resp = postMrp(MediaRemote.setVolume(volume01, mrpDeviceUid))
            ProtocolLog.log(
                "[$TAG] MRP set-volume ${"%.3f".format(java.util.Locale.US, volume01)} " +
                    "-> ${resp.status} uid=${mrpDeviceUid.ifBlank { "-" }}")
            resp.status / 100 == 2
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] MRP set-volume failed: ${e.message}")
            false
        }
    }

    private data class TrackMeta(
        val title: String,
        val artist: String,
        val album: String,
        val durationMs: Long,
        val positionMs: Long,
    )

    @Volatile
    private var pendingMetadata: TrackMeta? = null

    @Volatile
    private var pendingProgressPositionMs: Long = 0L

    @Volatile
    private var pendingProgressDurationMs: Long = 0L

    @Volatile
    private var pendingProgressPlaying = true

    @Volatile
    private var pendingArtwork: ByteArray? = null

    @Volatile
    private var pendingArtworkType: String = "image/jpeg"

    private val artworkResendDueMs = java.util.concurrent.atomic.AtomicLong(0L)

    fun setMetadata(title: String, artist: String, album: String, artworkJpeg: ByteArray?) {
        setMetadata(title, artist, album, artworkJpeg, 0L, 0L)
    }

    private fun artworkMime(data: ByteArray?): String {
        if (data != null && data.size >= 4
            && data[0] == 0x89.toByte() && data[1] == 0x50.toByte()
            && data[2] == 0x4E.toByte() && data[3] == 0x47.toByte()) {
            return "image/png"
        }
        return "image/jpeg"
    }

    fun setMetadata(title: String, artist: String, album: String, artworkJpeg: ByteArray?,
                    durationMs: Long, positionMs: Long) {
        pendingMetadata = TrackMeta(
            title, artist, album,
            Math.max(0L, durationMs), Math.max(0L, positionMs),
        )
        pendingProgressDurationMs = Math.max(0L, durationMs)
        pendingProgressPositionMs = Math.max(0L, positionMs)
        pendingArtwork = artworkJpeg
        pendingArtworkType = artworkMime(artworkJpeg)
        artworkResendDueMs.set(
            if (artworkJpeg != null && artworkJpeg.isNotEmpty())
                System.currentTimeMillis() + 1200L else 0L)
        metadataDirty.set(true)
    }

    fun setProgress(positionMs: Long, durationMs: Long, playing: Boolean = true) {
        pendingProgressPositionMs = Math.max(0L, positionMs)
        pendingProgressDurationMs = Math.max(0L, durationMs)
        pendingProgressPlaying = playing
        progressDirty.set(true)
    }

    private fun sendSetPeers() {
        val peers = peerAddresses.distinct()
        if (peers.size < 2) {
            return
        }
        try {
            val body = BplistWriter.write(peers)
            val resp = rtsp(
                "SETPEERS", rtspUri, body, "/peer-list-changed",
            )
            ProtocolLog.log(
                "[$TAG] SETPEERS peers=${peers.size} -> ${resp.status}")
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] SETPEERS failed: ${e.message}")
        }
    }

    private fun sendDmap(body: ByteArray, contentType: String): RtspResp {
        val headers = linkedMapOf(
            "Session" to (rtspSession ?: sessionId.toString()),
            "RTP-Info" to "seq=$currentRtpSeq;rtptime=$currentRtpTime",
        )
        var resp = rtsp(
            "SET_PARAMETER", rtspUri, body, contentType, headers,
        )
        if (resp.status == 400) {

            val receiverUri = "rtsp://$host/$sessionId"
            val retry = rtsp(
                "SET_PARAMETER", receiverUri, body, contentType, headers,
            )
            ProtocolLog.log(
                "[$TAG] DMAP retry receiver URI ($contentType) -> ${retry.status}")
            resp = retry
        }
        return resp
    }

    private fun flushMetadataNow(): Boolean {
        val meta = pendingMetadata ?: return true
        val art = pendingArtwork
        val artType = pendingArtworkType
        metadataDirty.set(false)
        return try {
            if (!dmapMetadataEnabled) {
                if (dmapArtworkEnabled && art != null && art.isNotEmpty()) {
                    val resp = sendDmap(art, artType)
                    ProtocolLog.log(
                        "[$TAG] SET_PARAMETER artwork-only (${art.size}B) -> ${resp.status}")
                } else {
                    ProtocolLog.log(
                        "[$TAG] DMAP metadata skipped on HomeKit member (keep glow)")
                }
            } else {
                val body = DmapTag.metadataBody(
                    meta.title, meta.artist, meta.album,
                    meta.durationMs, meta.positionMs)
                if (body.isNotEmpty()) {
                    val resp = sendDmap(body, "application/x-dmap-tagged")
                    ProtocolLog.log(
                        "[$TAG] SET_PARAMETER metadata '${meta.title}' -> ${resp.status}")
                }
                if (art != null && art.isNotEmpty()) {
                    val resp = sendDmap(art, artType)
                    ProtocolLog.log("[$TAG] SET_PARAMETER artwork (${art.size}B) -> ${resp.status}")
                }
            }
            progressDirty.set(false)
            publishMediaRemoteState(
                meta.title, meta.artist, meta.album, art, artType,
                meta.durationMs, meta.positionMs,
            )
            true
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] SET_PARAMETER metadata failed: ${e.message}")
            false
        }
    }

    private fun flushProgressNow(): Boolean {
        val elapsed = pendingProgressPositionMs
        val duration = pendingProgressDurationMs
        val playing = pendingProgressPlaying
        progressDirty.set(false)
        return try {
            val body = MediaRemote.nowPlayingProgress(elapsed, duration, playing)
            val resp = rtsp(
                "POST", "/command", body,
                "application/x-apple-binary-plist",
            )
            if (resp.status / 100 != 2) {
                ProtocolLog.log("[$TAG] MRP progress -> ${resp.status}")
            }
            true
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] MRP progress failed: ${e.message}")
            false
        }
    }

    private fun publishMediaRemoteState(
        title: String,
        artist: String,
        album: String,
        art: ByteArray?,
        artType: String,
        durationMs: Long,
        positionMs: Long,
    ) {
        try {
            val nowMs = System.currentTimeMillis()
            sendMrpDeviceInfo(nowMs)
            if (title != mrpLastTitle) {
                mrpLastTitle = title
                mrpItemId++
            }
            val artId = ((art?.contentHashCode()?.toLong() ?: mrpItemId)
                xor (sessionId.toLong() shl 1)) and Long.MAX_VALUE
            val info = MediaRemote.nowPlayingInfo(
                title, artist, album, art, artType, mrpItemId, artId,
                durationMs, positionMs)
            val r = postMrp(info)
            ProtocolLog.log("[$TAG] MRP now-playing '$title' (${art?.size ?: 0}B art) -> ${r.status}")
            sendMrpSupported(nowMs)
            val p = postMrp(MediaRemote.playbackState())
            ProtocolLog.log("[$TAG] MRP playback-state -> ${p.status}")
            sendMrpClient(nowMs)
            sendMrpVolume(nowMs)
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] MRP now-playing failed: ${e.message}")
        }
    }

    private fun sendMrpDeviceInfo(nowMs: Long) {
        if (mrpDeviceInfoSent || nowMs < mrpDeviceInfoRetryAt) return
        val r = postMrp(MediaRemote.deviceInfo(sessionUuid, groupUuid, dacpId))
        if (r.status / 100 == 2) mrpDeviceInfoSent = true
        else mrpDeviceInfoRetryAt = nowMs + 10_000
        ProtocolLog.log("[$TAG] MRP device-info -> ${r.status}")
    }

    private fun sendMrpClient(nowMs: Long) {
        if (mrpClientSent || nowMs < mrpClientRetryAt) return
        val r = postMrp(MediaRemote.nowPlayingClient(sessionId.toLong()))
        if (r.status / 100 == 2) mrpClientSent = true
        else mrpClientRetryAt = nowMs + 10_000
        ProtocolLog.log("[$TAG] MRP now-playing-client -> ${r.status}")
    }

    private fun sendMrpSupported(nowMs: Long) {
        if (mrpSupportedSent || nowMs < mrpSupportedRetryAt) return
        val r = postMrp(MediaRemote.supportedCommands())
        if (r.status / 100 == 2) mrpSupportedSent = true
        else mrpSupportedRetryAt = nowMs + 10_000
        ProtocolLog.log("[$TAG] MRP supported-commands -> ${r.status}")
    }

    private fun sendMrpVolume(nowMs: Long) {
        if (!mrpVolumeSent && nowMs >= mrpVolumeRetryAt) {
            val r = postMrp(MediaRemote.volumeControlAvailability())
            ProtocolLog.log("[$TAG] MRP volume-availability -> ${r.status}")
            if (r.status / 100 == 2) {
                mrpVolumeSent = true
            } else {
                mrpVolumeRetryAt = nowMs + 10_000L
            }
        }
        if (!mrpVolumeSubscribed) {
            val c = postMrp(MediaRemote.clientUpdatesConfig())
            ProtocolLog.log("[$TAG] MRP volume-subscribe -> ${c.status}")
            if (c.status / 100 == 2) mrpVolumeSubscribed = true
        }
    }

    private fun postMrp(payload: ByteArray): RtspResp = rtsp(
        "POST", "/command", payload, "application/x-apple-binary-plist",
    )

    data class RtspResp(val status: Int, val headers: Map<String, String>, val body: ByteArray)

    private class AudioProbeFailed(step: String, reason: String) : Exception("$step: $reason")

    private val TAG = if (debugName.isBlank()) "airplay" else "airplay/$debugName"
    private val sessionId = Random.nextInt(1, Int.MAX_VALUE)

    private var rtspSession: String? = null

    private var currentRtpSeq = 1
    private var currentRtpTime = 0L
    private val sessionUuid = UUID.randomUUID().toString().uppercase()
    private val rtspUri = "rtsp://$localIp/$sessionId"
    private val audioKey = k64.copyOf(32)
    private val eventInKey = Hkdf.derive(
        k64, "Events-Salt".toByteArray(), "Events-Write-Encryption-Key".toByteArray(), 32)
    private val eventOutKey = Hkdf.derive(
        k64, "Events-Salt".toByteArray(), "Events-Read-Encryption-Key".toByteArray(), 32)
    private var cseq = 1
    private val groupUuid = if (groupUuidOverride.isBlank()) {
        UUID.randomUUID().toString().uppercase()
    } else {
        groupUuidOverride
    }
    private var mrpDeviceInfoSent = false
    private var mrpClientSent = false
    private var mrpSupportedSent = false
    private var mrpVolumeSent = false
    private var mrpVolumeSubscribed = false
    private var mrpVolumeRetryAt = 0L
    private var mrpDeviceInfoRetryAt = 0L
    private var mrpClientRetryAt = 0L
    private var mrpSupportedRetryAt = 0L

    private var mrpItemId = Random.nextLong(1L, Int.MAX_VALUE.toLong())
    private var mrpLastTitle = ""

    private val timingAnswered = AtomicInteger(0)
    private val controlPacketsSeen = AtomicInteger(0)
    private val retransmitsServed = AtomicInteger(0)
    private val eventsAnswered = AtomicInteger(0)

    private val dacpId = DacpIdentity.ID
    private val activeRemote = DacpIdentity.ACTIVE_REMOTE

    private fun stdHeaders(): LinkedHashMap<String, String> = linkedMapOf(
        "User-Agent" to "AirPlay/550.10",
        "DACP-ID" to dacpId,
        "Active-Remote" to activeRemote,
        "Client-Instance" to dacpId,
        "X-Apple-Client-Name" to "XiangTou",
    )

    private fun rtsp(
        method: String,
        uri: String,
        body: ByteArray,
        contentType: String?,
        extra: Map<String, String> = emptyMap(),
        logRaw: Boolean = false,
    ): RtspResp = synchronized(rtspLock) {
        rtspLocked(method, uri, body, contentType, extra, logRaw)
    }

    private fun rtspLocked(
        method: String,
        uri: String,
        body: ByteArray,
        contentType: String?,
        extra: Map<String, String> = emptyMap(),
        logRaw: Boolean = false,
    ): RtspResp {
        var resp = sendRtsp(method, uri, body, contentType, extra, logRaw)
        if (resp.status == 401 && password.isNotEmpty()) {
            val challenge = resp.headers["www-authenticate"]
            val auth = challenge?.let { buildAuthorization(method, uri, it, password) }
            if (auth != null) {
                ProtocolLog.log("[$TAG] $method $uri -> 401, retry with digest auth")
                val retry = LinkedHashMap(extra)
                retry["Authorization"] = auth
                resp = sendRtsp(method, uri, body, contentType, retry, logRaw)
                ProtocolLog.log("[$TAG] $method $uri auth retry -> ${resp.status}")
            }
        }
        if (resp.status == 401) {
            throw java.io.IOException(
                if (password.isEmpty()) "AirPlay 需要密码（401）"
                else "AirPlay 密码错误（401）")
        }
        return resp
    }

    private fun sendRtsp(
        method: String,
        uri: String,
        body: ByteArray,
        contentType: String?,
        extra: Map<String, String>,
        logRaw: Boolean,
    ): RtspResp {
        val sb = StringBuilder()
        sb.append("$method $uri RTSP/1.0\r\n")
        sb.append("CSeq: ${cseq++}\r\n")
        for ((k, v) in stdHeaders()) sb.append("$k: $v\r\n")
        for ((k, v) in extra) sb.append("$k: $v\r\n")
        if (contentType != null) sb.append("Content-Type: $contentType\r\n")
        if (body.isNotEmpty()) sb.append("Content-Length: ${body.size}\r\n")
        sb.append("\r\n")
        val head = sb.toString().toByteArray(Charsets.US_ASCII)
        channel.sendFrame(head + body)
        val resp = readRtspResponse()
        if (logRaw || resp.size < 16) {
            val hex = resp.take(96).joinToString("") { "%02x".format(it) }
            val ascii = resp.take(96).map {
                val c = it.toInt() and 0xFF
                if (c in 32..126) c.toChar() else '.'
            }.joinToString("")
            ProtocolLog.log("[$TAG] raw reply (${resp.size}B): hex=$hex")
            ProtocolLog.log("[$TAG] raw reply ascii: $ascii")
        }
        val parsed = RtspResponseParser.parse(resp)
        if (parsed.bareBplist) {
            ProtocolLog.log("[$TAG] reply is a bare bplist (${resp.size}B, no RTSP wrapper)")
        }
        return RtspResp(parsed.status, parsed.headers, parsed.body)
    }

    private fun buildAuthorization(
        method: String,
        uri: String,
        challenge: String,
        password: String,
    ): String? = HttpAuth.build("$method $uri RTSP/1.0", challenge, password)

    private fun readRtspResponse(): ByteArray {
        return RtspFrameAssembler(
            readFrame = { channel.readFrame() },
            onSplit = { ProtocolLog.log("[$TAG] $it") },
        ).read()
    }

    fun run() {
        var audioSock: DatagramSocket? = null
        var controlSock: DatagramSocket? = null
        var timingSock: DatagramSocket? = null
        var eventSock: Socket? = null
        val eventRunning = AtomicBoolean(false)
        var eventThread: Thread? = null
        val timingRunning = AtomicBoolean(false)
        var timingThread: Thread? = null
        try {

            ProtocolLog.log("[$TAG] audio step 1: encrypted GET /info")
            val info = rtsp("GET", "/info", ByteArray(0), null)
            ProtocolLog.log("[$TAG] GET /info -> ${info.status} (body ${info.body.size}B)")
            if (info.status / 100 != 2) throw AudioProbeFailed("audio GET /info", "status ${info.status}")
            try {
                val infoVal = BplistReader.read(info.body)
                if (infoVal is BplistReader.Val.Dict) {
                    ProtocolLog.log("[$TAG] info keys: ${infoVal.map.keys.joinToString(",")}")
                    val db = bplistVolumeDb(infoVal)
                    val controlType = (infoVal.map["volumeControlType"]
                        as? BplistReader.Val.IntV)?.v?.toInt()
                    if (controlType != null) {
                        receiverVolumeControlType = controlType
                    }
                    ProtocolLog.log(
                        "[$TAG] receiver info volume=${db ?: "unknown"}dB " +
                            "controlType=${controlType ?: "unknown"} " +
                            "model=${infoVal.str("model") ?: ""}")
                    if (db != null) {
                        infoVolumeDb = db
                    }
                }
            } catch (e: Exception) {
                ProtocolLog.log("[$TAG] /info parse failed: ${e.message}")
            }

            audioSock = DatagramSocket()
            controlSock = DatagramSocket()
            timingSock = DatagramSocket()
            if (ultraMode) {

                runCatching { audioSock.sendBufferSize = 32 * 1024 }
                runCatching { controlSock.receiveBufferSize = 32 * 1024 }
                runCatching { audioSock.trafficClass = 0x10 }
                runCatching { controlSock.trafficClass = 0x10 }
                ProtocolLog.log(
                    "[$TAG] ultra: 32KB queues, dscp=0x10, direct-through")
            } else if (performanceMode) {

                runCatching { audioSock.sendBufferSize = 64 * 1024 }
                runCatching { controlSock.receiveBufferSize = 64 * 1024 }
                runCatching { audioSock.trafficClass = 0x10 }
                runCatching { controlSock.trafficClass = 0x10 }
                ProtocolLog.log(
                    "[$TAG] performance: 64KB queues, dscp=0x10")
            } else if (weakNetworkMode) {

                runCatching { audioSock.sendBufferSize = 256 * 1024 }
                runCatching { controlSock.receiveBufferSize = 256 * 1024 }
                runCatching { audioSock.trafficClass = 0x10 }
                runCatching { controlSock.trafficClass = 0x10 }
                ProtocolLog.log(
                    "[$TAG] weak network: low-delay sockets, 256KB queues, dscp=0x10")
            }
            val audioPort = audioSock.localPort
            val controlPort = controlSock.localPort
            val timingPort = timingSock.localPort
            ProtocolLog.log("[$TAG] UDP bound: audio=$audioPort control=$controlPort timing=$timingPort")

            timingRunning.set(true)
            timingThread = thread(name = "ap2-timing", isDaemon = true) {
                val tSock = timingSock
                val buf = ByteArray(32)
                tSock.soTimeout = 500
                while (timingRunning.get()) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        tSock.receive(pkt)
                        if (pkt.length < 32) continue
                        val req = pkt.data.copyOfRange(0, 32)
                        val resp = AudioRtp.timingResponse(req, AudioRtp.ntpNow())
                        tSock.send(DatagramPacket(resp, resp.size, pkt.socketAddress))
                        if (timingAnswered.incrementAndGet() == 1) {
                            ProtocolLog.log("[$TAG] timing: first request from ${pkt.address}:${pkt.port} answered")
                        }
                    } catch (_: java.net.SocketTimeoutException) {  }
                    catch (_: Exception) { break }
                }
            }
            ProtocolLog.log("[$TAG] timing responder live on port $timingPort")

            ProtocolLog.log("[$TAG] audio step 2: session SETUP (bplist, uuid=$sessionUuid)")
            ProtocolLog.log("[$TAG] SETUP flags: isMultiSelectAirPlay=$multiSelectAirPlay " +
                "groupContainsGroupLeader=$groupContainsGroupLeader groupUuid=$groupUuid")
            val deviceId = "5C:96:9D:88:11:22"
            val setupFields = linkedMapOf<String, Any?>(
                "deviceID" to deviceId,
                "sessionUUID" to sessionUuid,
                "timingPort" to timingPort,
                "timingProtocol" to "NTP",
                "isMultiSelectAirPlay" to multiSelectAirPlay,
                "groupContainsGroupLeader" to groupContainsGroupLeader,
                "macAddress" to deviceId,
                "model" to "iPhone16,2",
                "name" to "响投",
                "osBuildVersion" to "20F66",
                "osName" to "iPhone OS",
                "osVersion" to "16.5",
                "senderSupportsRelay" to senderSupportsRelay,
                "sourceVersion" to "690.7.1",
                "statsCollectionEnabled" to false,
            )
            if (groupUuidOverride.isNotBlank()) {
                setupFields["groupUUID"] = groupUuid
            }
            val setupPlist = BplistWriter.write(setupFields)
            val setupResp = rtsp(
                "SETUP", rtspUri, setupPlist,
                "application/x-apple-binary-plist",
                emptyMap(),
                logRaw = true,
            )
            ProtocolLog.log(
                "[$TAG] session SETUP -> ${setupResp.status} (body ${setupResp.body.size}B)")
            setupResp.headers["session"]?.takeIf { it.isNotBlank() }?.let {
                rtspSession = it
                ProtocolLog.log("[$TAG] RTSP Session header: $it")
            }
            if (setupResp.status / 100 != 2) {
                throw AudioProbeFailed(
                    "audio session SETUP",
                    "status ${setupResp.status} body=${setupResp.body.size}B")
            }
            val setupRoot = BplistReader.read(setupResp.body) as? BplistReader.Val.Dict
                ?: throw AudioProbeFailed("audio session SETUP", "response not a bplist dict")
            val eventPort = ((setupRoot.int("eventPort")?.toInt() ?: 0) and 0xFFFF)
            ProtocolLog.log("[$TAG] session SETUP ok, eventPort=$eventPort")
            if (eventPort == 0) throw AudioProbeFailed("audio session SETUP", "no eventPort")

            ProtocolLog.log("[$TAG] audio step 3: event channel -> $host:$eventPort")
            eventSock = Socket()
            eventSock.tcpNoDelay = true
            eventSock.connect(InetSocketAddress(host, eventPort), 8000)
            eventSock.soTimeout = 500
            ProtocolLog.log("[$TAG] event channel open")
            eventRunning.set(true)

            val es = eventSock!!
            eventThread = Thread(
                { eventResponder(es, eventRunning) },
                "ap2-event-$debugName",
            ).also {
                it.isDaemon = true
                it.start()
            }

            ProtocolLog.log("[$TAG] audio step 4: RECORD")
            val recordResp = rtsp("RECORD", rtspUri, ByteArray(0), null)
            ProtocolLog.log("[$TAG] RECORD -> ${recordResp.status}")
            if (recordResp.status / 100 != 2) {
                throw AudioProbeFailed("audio RECORD", "status ${recordResp.status}")
            }

            if (systemVolumeTarget) {
                val nowMs = System.currentTimeMillis()
                sendMrpDeviceInfo(nowMs)
                sendMrpVolume(nowMs)
            }

            val probedDb = probeVolumeDb() ?: infoVolumeDb
            if (probedDb != null) {
                if (!volumeExplicit) {
                    volumeDb = probedDb
                } else {
                    ProtocolLog.log("[$TAG] receiver volume ${probedDb}dB ignored (app set ${volumeDb}dB)")
                }
            }
            if (probedDb != null && !volumeExplicit) {
                volumeDirty.set(false)
                volumeListener?.invoke(probedDb)
            }

            val firstSetup = setupAudioStream(controlPort)
            var setup = firstSetup
            var resumed = false
            while (!stopRequested) {
                currentRtpTime = setup.startTs.toLong()
                ProtocolLog.log(
                    "[$TAG] audio stream start: ssrc=${setup.ssrc} ts0=${setup.startTs} " +
                        "resume=$resumed")
                streamAudio(
                    audioSock, controlSock, timingSock,
                    setup.dataPort, setup.controlPort, setup.ssrc,
                    setup.startTs, setup.latency, resumed,
                )
                if (stopRequested || !paused) break
                while (pauseRequested && !stopRequested) {
                    try {
                        Thread.sleep(25L)
                    } catch (e: InterruptedException) {
                        Thread.currentThread().interrupt()
                        break
                    }
                }
                if (stopRequested) break
                paused = false
                pcm.discardBuffered()
                ProtocolLog.log("[$TAG] resume: stream SETUP again")
                setup = setupAudioStream(controlPort)
                resumed = true
            }
            ProtocolLog.log("[$TAG] audio step 7: TEARDOWN")
            try {
                val td = rtsp("TEARDOWN", rtspUri, ByteArray(0), null)
                ProtocolLog.log("[$TAG] TEARDOWN -> ${td.status}")
            } catch (e: Exception) {
                ProtocolLog.log("[$TAG] TEARDOWN failed (session already gone?): ${e.message}")
            }
            ProtocolLog.log("[$TAG] AP2 session ended — audio streamed to HomePod")
        } finally {
            eventRunning.set(false)
            timingRunning.set(false)
            AlacCodec.releaseCurrentThreadEncoder()
            try { eventThread?.join(1000) } catch (_: Exception) {}
            try { timingThread?.join(1000) } catch (_: Exception) {}
            try { eventSock?.close() } catch (_: Exception) {}
            try { audioSock?.close() } catch (_: Exception) {}
            try { controlSock?.close() } catch (_: Exception) {}
            try { timingSock?.close() } catch (_: Exception) {}
        }
    }

    private fun setupAudioStream(controlPort: Int): StreamSetup {
                ProtocolLog.log("[$TAG] stream SETUP (bplist)")
                val latencyMaxFrames = when {
                    ultraMode -> sampleRate * 800 / 1000
                    weakNetworkMode -> sampleRate * 3
                    else -> sampleRate * 2
                }

                val latencyMinFrames = when {

                    ultraMode -> (AudioRtp.ultraLatencyFor(sampleRate, ultraMultiDevice)
                            - sampleRate * 20 / 1000).coerceAtLeast(sampleRate / 20)
                    else -> sampleRate / 4
                }
                val streamPlist = BplistWriter.write(mapOf(
                    "streams" to listOf(mapOf(
                        "audioFormat" to 0x40000,
                        "audioMode" to "default",
                        "controlPort" to controlPort,
                        "ct" to 2,
                        "isMedia" to true,
                        "latencyMax" to latencyMaxFrames,
                        "latencyMin" to latencyMinFrames,
                        "shk" to audioKey,
                        "spf" to 352,
                        "sr" to sampleRate,
                        "type" to 0x60,
                        "supportsDynamicStreamID" to false,
                        "streamConnectionID" to sessionId.toLong(),
                    )),
                ))
                val streamResp = rtsp(
                    "SETUP", rtspUri, streamPlist,
                    "application/x-apple-binary-plist",
                    emptyMap(),
                )
                ProtocolLog.log(
                    "[$TAG] stream SETUP -> ${streamResp.status} (body ${streamResp.body.size}B)")
                if (streamResp.status / 100 != 2) {
                    throw AudioProbeFailed(
                        "audio stream SETUP",
                        "status ${streamResp.status} body=${streamResp.body.size}B")
                }
                val streamRoot = BplistReader.read(streamResp.body) as? BplistReader.Val.Dict
                    ?: throw AudioProbeFailed("audio stream SETUP", "response not a bplist dict")
                val s0 = (streamRoot.arr("streams")?.list?.firstOrNull()
                    as? BplistReader.Val.Dict)
                    ?: throw AudioProbeFailed("audio stream SETUP", "no streams array")
                ProtocolLog.log("[$TAG] SETUP stream keys=${s0.map.keys.joinToString(",")}")
                val negotiatedLatencyFrames = s0.int("latency")?.toInt()
                    ?.takeIf { it > 0 && it < sampleRate * 5 }
                    ?: protocolLatencyFrames
                ProtocolLog.log(
                    "[$TAG] SETUP latency: requested=${protocolLatencyFrames} " +
                        "negotiated=$negotiatedLatencyFrames frames " +
                        "(${negotiatedLatencyFrames * 1000L / sampleRate}ms)")
                val dataPort = ((s0.int("dataPort")?.toInt() ?: 0) and 0xFFFF)
                var serverControlPort = ((s0.int("controlPort")?.toInt() ?: 0) and 0xFFFF)
                if (dataPort == 0) throw AudioProbeFailed("audio stream SETUP", "no dataPort")
                if (serverControlPort == 0) serverControlPort = dataPort
                ProtocolLog.log(
                    "[$TAG] stream SETUP ok, dataPort=$dataPort controlPort=$serverControlPort")

                val ssrc = if (ssrcOverride >= 0L) ssrcOverride and 0xFFFFFFFFL
                else Random.nextInt().toLong() and 0xFFFFFFFFL

                val startTs = negotiatedLatencyFrames.toULong()
                currentRtpTime = startTs.toLong()
                ProtocolLog.log(
                    "[$TAG] protocol latency=${negotiatedLatencyFrames * 1000L / sampleRate}ms " +
                        "native=$nativeMode weakNetwork=$weakNetworkMode " +
                        "performance=$performanceMode ultra=$ultraMode " +
                        "multi=$ultraMultiDevice")
                return StreamSetup(dataPort, serverControlPort, ssrc, startTs, negotiatedLatencyFrames)
    }

    private fun bplistVolumeDb(root: BplistReader.Val.Dict): Float? {
        for (key in listOf("volume", "initialVolume", "currentVolume", "mrVolume")) {
            val v = when (val raw = root.map[key]) {
                is BplistReader.Val.RealV -> raw.d.toFloat()
                is BplistReader.Val.IntV -> raw.v.toFloat()
                else -> null
            } ?: continue
            if (!v.isFinite()) continue
            val db = if (v > 0f && v <= 1f) -30f + v * 30f else v
            if (db <= 0f && db >= -144f) return db
        }
        return null
    }

    private fun findBplistNumber(value: BplistReader.Val, key: String): Double? {
        when (value) {
            is BplistReader.Val.Dict -> {
                val direct = value.real(key)
                if (direct != null) return direct
                for (child in value.map.values) {
                    val found = findBplistNumber(child, key)
                    if (found != null) return found
                }
            }
            is BplistReader.Val.Arr -> {
                for (child in value.list) {
                    val found = findBplistNumber(child, key)
                    if (found != null) return found
                }
            }
            else -> Unit
        }
        return null
    }

    private fun handleRemoteControlRequest(method: String, path: String, body: ByteArray) {
        val cleanPath = path.substringBefore('?')
        val isSetParameter = method.equals("SET_PARAMETER", ignoreCase = true)
        val isBplist = body.size >= 8 &&
            body.copyOfRange(0, 8).toString(Charsets.US_ASCII) == "bplist00"
        val root = if (isBplist) {
            try {
                BplistReader.read(body) as? BplistReader.Val.Dict
            } catch (_: Exception) {
                null
            }
        } else {
            null
        }
        if (root != null) {
            val mrp = MrpVolume.parseEnvelope(root)
            if (mrp != null) {
                if (!mrp.deviceUid.isNullOrBlank()) {
                    mrpDeviceUid = mrp.deviceUid
                }
                if (mrp.available != null) {
                    mrpVolumeAvailable = mrp.available
                }
                if (mrp.capability != null) {
                    mrpVolumeCapability = mrp.capability
                }
                val volume01 = mrp.volume01
                ProtocolLog.log(
                    "[$TAG] MRP event volume=${volume01 ?: "none"} " +
                        "available=${mrp.available ?: "-"} " +
                        "capability=${mrp.capability ?: "-"} " +
                        "uid=${mrpDeviceUid.ifBlank { "-" }}")
                if (volume01 != null && volume01.isFinite()) {
                    if (volume01 >= 0f && volume01 <= 1f) {
                        applyReceiverVolume(-30f + volume01 * 30f, "mrp-event")
                    } else {
                        applyReceiverVolume(volume01, "mrp-event")
                    }
                }
            }
        }
        if (isSetParameter) {
            val textDb = if (!isBplist) {
                val value = Regex(
                    "(?i)(?:volume|initialVolume|currentVolume|mrVolume)\\s*:\\s*(-?[0-9.]+)")
                    .find(body.toString(Charsets.ISO_8859_1))
                    ?.groupValues?.get(1)?.toFloatOrNull()
                if (value != null && value > 0f && value <= 1f) -30f + value * 30f else value
            } else {
                null
            }
            val plistDb = root?.let { bplistVolumeDb(it) }?.toFloat()
            val db = textDb ?: plistDb
            if (db != null && db.isFinite()) {
                applyReceiverVolume(db, "event")
                return
            }
        }
        val sink = remoteCommandSink ?: return
        if (!method.equals("POST", ignoreCase = true)) return
        if (cleanPath != "/command") return
        if (root == null) return
        val rootType = root.str("type") ?: ""
        val value = root.str("value") ?: ""
        ProtocolLog.log("[$TAG] event command body ${body.size}B type=$rootType value=$value")
        if (rootType != "sendMediaRemoteCommand") {
            if (rootType.contains("volume", ignoreCase = true) ||
                cleanPath.contains("volume", ignoreCase = true)) {
                val db = findBplistNumber(root, "volume")
                    ?: findBplistNumber(root, "mrVolume")
                    ?: findBplistNumber(root, "kMRMediaRemoteOptionVolume")
                if (db != null && db.isFinite()) {
                    applyReceiverVolumeAuto(db.toFloat(), "event")
                }
            }
            return
        }
        if (value.isEmpty()) return
        var command = -1
        var valueMs = -1L
        when (value) {
            "play" -> command = REMOTE_CMD_PLAY
            "paus" -> command = REMOTE_CMD_PAUSE
            "plps" -> command = REMOTE_CMD_TOGGLE_PLAY_PAUSE
            "stop" -> command = REMOTE_CMD_STOP
            "nitm" -> command = REMOTE_CMD_NEXT
            "pitm" -> command = REMOTE_CMD_PREVIOUS
            "spos" -> {
                val seconds = findBplistNumber(root, "kMRMediaRemoteOptionPlaybackPosition")
                if (seconds != null && seconds.isFinite() && seconds >= 0.0 &&
                    seconds <= 10_000_000.0) {
                    command = REMOTE_CMD_SEEK
                    valueMs = Math.round(seconds * 1000.0)
                }
            }
            "skpf", "skpb" -> {
                val seconds = findBplistNumber(root, "kMRMediaRemoteOptionSkipInterval")
                if (seconds != null && seconds.isFinite() && seconds > 0.0 &&
                    seconds <= 10_000_000.0) {
                    command = REMOTE_CMD_SKIP
                    valueMs = Math.round(seconds * 1000.0)
                    if (value == "skpb") valueMs = -valueMs
                }
            }
        }
        if (command < 0) {
            ProtocolLog.log("[$TAG] remote command ignored: type=$value")
            return
        }
        ProtocolLog.log("[$TAG] remote command: type=$value command=$command valueMs=$valueMs")
        try {
            sink.onRemoteCommand(command, valueMs)
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] remote command dispatch failed: ${e.message}")
        }
    }

    private fun eventResponder(sock: Socket, running: AtomicBoolean) {
        var recvCtr = 0L
        var sendCtr = 0L
        val encBuf = ByteArrayOutputStream()
        val plainBuf = ByteArrayOutputStream()
        val tmp = ByteArray(4096)
        try {
            val inp = sock.getInputStream()
            val out = sock.getOutputStream()
            while (running.get()) {

                val n = try { inp.read(tmp) } catch (_: java.net.SocketTimeoutException) { 0 }
                    catch (_: Exception) { -1 }
                if (n < 0) break
                if (n == 0) continue
                encBuf.write(tmp, 0, n)

                while (encBuf.size() >= 2) {
                    val eb = encBuf.toByteArray()
                    val len = (eb[0].toInt() and 0xFF) or ((eb[1].toInt() and 0xFF) shl 8)
                    if (eb.size < 2 + len + 16) break
                    val aad = eb.copyOfRange(0, 2)
                    val ctTag = eb.copyOfRange(2, 2 + len + 16)

                    val nonce12 = ByteArray(12)
                    for (i in 0 until 8) nonce12[4 + i] = ((recvCtr ushr (8 * i)) and 0xFF).toByte()
                    recvCtr++
                    val dec = ChaCha20Poly1305.open(eventInKey, nonce12, ctTag, aad)
                    if (dec == null) {
                        ProtocolLog.log("[$TAG] event channel: decrypt failed, dropping")
                        encBuf.reset()
                        break
                    }
                    plainBuf.write(dec)
                    val rest = eb.copyOfRange(2 + len + 16, eb.size)
                    encBuf.reset()
                    encBuf.write(rest)
                }

                while (true) {
                    val pb = plainBuf.toByteArray().toString(Charsets.ISO_8859_1)
                    val headEnd = pb.indexOf("\r\n\r\n")
                    if (headEnd < 0) break
                    var contentLen = 0
                    var cseqEv = ""
                    for (line in pb.substring(0, headEnd).split("\r\n").drop(1)) {
                        val i = line.indexOf(':')
                        if (i <= 0) continue
                        val k = line.substring(0, i).trim().lowercase()
                        val v = line.substring(i + 1).trim()
                        if (k == "content-length") contentLen = v.toIntOrNull() ?: 0
                        else if (k == "cseq") cseqEv = v
                    }
                    val total = headEnd + 4 + contentLen
                    val raw = plainBuf.toByteArray()
                    if (raw.size < total) break
                    val firstLine = pb.substring(0, headEnd).lineSequence().firstOrNull() ?: ""
                    val firstParts = firstLine.split(' ')
                    val method = firstParts.getOrNull(0) ?: ""
                    val path = firstParts.getOrNull(1) ?: ""
                    val body = raw.copyOfRange(headEnd + 4, total)
                    ProtocolLog.log("[$TAG] event channel: decrypted request: $firstLine")
                    try {
                        handleRemoteControlRequest(method, path, body)
                    } catch (e: Exception) {
                        ProtocolLog.log("[$TAG] event channel: command parse failed: ${e.message}")
                    }
                    plainBuf.reset()
                    plainBuf.write(raw, total, raw.size - total)
                    val resp = buildString {
                        append("RTSP/1.0 200 OK\r\n")
                        append("Content-Length: 0\r\n")
                        append("Audio-Latency: 0\r\n")
                        append("Server: AirTunes/550.10\r\n")
                        if (cseqEv.isNotEmpty()) append("CSeq: $cseqEv\r\n")
                        append("\r\n")
                    }.toByteArray(Charsets.US_ASCII)
                    val lp = byteArrayOf(
                        (resp.size and 0xFF).toByte(), ((resp.size shr 8) and 0xFF).toByte())
                    val wnonce = ByteArray(12)
                    for (i in 0 until 8) wnonce[4 + i] = ((sendCtr ushr (8 * i)) and 0xFF).toByte()
                    sendCtr++
                    val sealed = ChaCha20Poly1305.seal(eventOutKey, wnonce, resp, lp)
                    out.write(lp + sealed)
                    out.flush()
                    ProtocolLog.log(
                        "[$TAG] event channel: answered pushed request (200 OK) " +
                            "#${eventsAnswered.incrementAndGet()}")
                }
            }
        } catch (_: Exception) {  }
    }

    private fun ntpToEpochMs(ntp: ULong): Long {
        val sec = (ntp shr 32).toLong() - 0x83AA7E80L
        val frac = (ntp and 0xFFFFFFFFUL).toDouble() / 4294967296.0
        return sec * 1000L + (frac * 1000.0).toLong()
    }

    private fun streamAudio(
        audioSock: DatagramSocket,
        controlSock: DatagramSocket,
        timingSock: DatagramSocket,
        dataPort: Int,
        serverControlPort: Int,
        ssrc: Long,
        startTs: ULong,
        latencyFrames: Int,
        resumed: Boolean = false,
    ) {
        val serverAddr = InetSocketAddress(host, dataPort)
        val serverControlAddr = InetSocketAddress(host, serverControlPort)

        run {
            ProtocolLog.log("[$TAG] streaming live PCM from pipeline")

            controlSock.soTimeout = if (performanceMode || weakNetworkMode) 1 else 5

            val backlog = LinkedHashMap<Int, ByteArray>()
            fun drainRetransmits() {
                val buf = ByteArray(512)
                while (true) {
                    try {
                        val p = DatagramPacket(buf, buf.size)
                        controlSock.receive(p)
                        val seen = controlPacketsSeen.incrementAndGet()
                        val type = if (p.length >= 2) buf[1].toInt() and 0xFF else -1
                        if (p.length >= 8 && buf[0] == 0x80.toByte() && type == 0xD5) {
                            val first = ((buf[4].toInt() and 0xFF) shl 8) or (buf[5].toInt() and 0xFF)
                            val count = ((buf[6].toInt() and 0xFF) shl 8) or (buf[7].toInt() and 0xFF)
                            ProtocolLog.log(
                                "[$TAG] control: retransmit request first=$first count=$count from port ${p.port}")
                            for (i in 0 until count) {
                                val s2 = (first + i) and 0xFFFF
                                backlog[s2]?.let { pkt ->
                                    val resp = byteArrayOf(
                                        0x80.toByte(), 0xD6.toByte(),
                                        (s2 ushr 8).toByte(), s2.toByte()) + pkt
                                    controlSock.send(DatagramPacket(resp, resp.size, p.socketAddress))
                                    retransmitsServed.incrementAndGet()
                                }
                            }
                        } else {
                            ProtocolLog.log(
                                "[$TAG] control: packet type=0x${"%02x".format(type)} " +
                                    "len=${p.length} from port ${p.port} (#$seen)")
                        }
                    } catch (_: java.net.SocketTimeoutException) { break }
                    catch (_: Exception) { break }
                }
            }

            if (!resumed) {
                startGate?.arrive()
                if (peerAddresses.size >= 2) {
                    startGate?.awaitAllReady(8000L)
                    sendSetPeers()
                }
            }
            val epochNtp = when {
                !resumed && startGate != null -> startGate.awaitStart().let {
                    if (it != 0L) it.toULong() else AudioRtp.ntpNow()
                }
                !resumed && epochNtpOverride != 0L -> epochNtpOverride.toULong()
                !resumed && ultraMode -> {

                    AudioRtp.addMillis(AudioRtp.ntpNow(), 320L)
                }
                !resumed && performanceMode -> {

                    AudioRtp.addMillis(AudioRtp.ntpNow(), 2200L)
                }
                else -> AudioRtp.ntpNow()
            }
            fun syncNtpFor(rtpTs: ULong): ULong =
                AudioRtp.syncNtp(
                    AudioRtp.addMillis(epochNtp, appliedSyncOffsetMs),
                    startTs,
                    rtpTs,
                    sampleRate,
                )

            val hasSharedEpoch = !resumed && (startGate != null || epochNtpOverride != 0L ||
                performanceMode || ultraMode)
            fun makeSync0(): ByteArray =
                AudioRtp.syncPacket(
                    true, startTs.toLong(), latencyFrames.toLong(), syncNtpFor(startTs))
            fun logSync0(packet: ByteArray) {
                val hex = packet.joinToString("") { "%02x".format(it) }
                ProtocolLog.log("[$TAG] DIAG sync0 hex20=$hex")
            }
            val sync0Repeats = when {
                ultraMode -> 3
                weakNetworkMode -> 3
                performanceMode -> 2
                else -> 1
            }
            val sync0GapMs = if (performanceMode || ultraMode) 5L else 15L
            fun sendSync(packet: ByteArray, repeats: Int) {
                repeat(repeats) { index ->
                    controlSock.send(DatagramPacket(packet, packet.size, serverControlAddr))
                    if (index + 1 < repeats) {
                        Thread.sleep(sync0GapMs)
                    }
                }
            }

            if (hasSharedEpoch) {
                val targetMs = ntpToEpochMs(epochNtp)
                val waitMs = targetMs - System.currentTimeMillis()
                ProtocolLog.log("[$TAG] 共同起播 epoch=$epochNtp，等待=${waitMs}ms")
                if (waitMs > 0) {
                    Thread.sleep(waitMs)
                }
            }

            if (performanceMode || ultraMode) {

                pcm.discardBuffered()
                ProtocolLog.log(
                    "[$TAG] ${if (ultraMode) "ultra" else "performance"}: buffered PCM discarded")
            }
            val sync0 = makeSync0()
            logSync0(sync0)
            sendSync(sync0, sync0Repeats)
            ProtocolLog.log("[$TAG] initial sync sent (marker x$sync0Repeats)")

            streamReady = true
            val initialDb = volumeDb
            val shouldSetInitialVolume = volumeDirty.get()
            if (shouldSetInitialVolume) {
                val vol = rtsp("SET_PARAMETER", rtspUri,
                    "volume: ${"%.6f".format(java.util.Locale.US, initialDb)}"
                        .toByteArray(Charsets.US_ASCII), "text/parameters")
                ProtocolLog.log("[$TAG] SET_PARAMETER volume $initialDb -> ${vol.status}")
                var applied = vol.status / 100 == 2
                if (systemVolumeTarget && sendMrpVolumeSet(initialDb)) applied = true
                if (applied) {
                    volumeDirty.set(false)
                    volumeSettlingUntilMs = System.currentTimeMillis() + 1500L
                }
            } else {
                ProtocolLog.log("[$TAG] volume: no explicit level, keep receiver current volume")
            }
            if (pendingMetadata != null) flushMetadataNow()

            var lastSyncMs = System.currentTimeMillis()
            val syncIntervalMs = if (performanceMode || ultraMode) 500L else 1000L
            var lastSyncAdjustMs = System.currentTimeMillis()
            var lastSyncAdjustLogMs = 0L
            var lastFeedbackMs = 0L
            var lastOptionsMs = 0L
            var lastControlFlushMs = 0L
            var lastUltraRadarMs = System.currentTimeMillis()
            var lastUltraRetransmits = retransmitsServed.get()
            var ultraRttMs = 0L
            var lastVolumeSyncMs = System.currentTimeMillis()
            var lastVolumeProbeLogMs = 0L
            var controlFailures = 0
            var seq = 1

            var framesSent = 0L
            var silenceSent = 0L
            var lastSentPacket: ByteArray? = null

            var redundancyActive = false
            var redundancyUntilMs = 0L
            var lastRedundancyCheckMs = System.currentTimeMillis()
            var lastRetransmitCount = retransmitsServed.get()
            var redundantPacketsSent = 0L
            val t0 = System.nanoTime()
            var pending: ShortArray? = null
            val silenceChunk = ShortArray(352 * 2)
            var maxBurstPerTick = when {
                ultraMode -> 8
                performanceMode -> 8
                weakNetworkMode -> 4
                else -> 16
            }
            LatencyStats.reset()
            onStreaming()
            val pendingArt = pendingArtwork
            artworkResendDueMs.set(
                if (pendingArt != null && pendingArt.isNotEmpty())
                    System.currentTimeMillis() + 1200L else 0L)
            while (!stopRequested) {
                if (pauseRequested) {
                    paused = true
                    pcm.discardBuffered()
                    sendPauseTeardown()
                    ProtocolLog.log("[$TAG] paused audio stream")
                    return
                }
                if (pending == null) {
                    if (pcm.finished) break
                    pending = pcm.nextInterleaved()
                    if (pending == null && pcm.finished) break
                }

                val due = AudioRtp.framesDue(System.nanoTime() - t0, sampleRate)
                var sentThisTick = 0
                while (framesSent + 352 <= due && sentThisTick < maxBurstPerTick && !stopRequested) {
                    val chunk: ShortArray
                    if (pending != null) {
                        chunk = pending!!
                        pending = null
                    } else if (pcm.finished) {
                        break
                    } else {
                        chunk = silenceChunk
                        silenceSent++
                    }
                    val ts = startTs + framesSent.toULong()
                    currentRtpSeq = seq
                    currentRtpTime = ts.toLong()
                    val hdr = AudioRtp.rtpHeader(seq, ts.toLong(), ssrc, framesSent == 0L)
                    val payload = if (alacCompressionEnabled) {
                        AlacCodec.buildPacket(chunk)
                    } else {
                        AlacCodec.buildUncompressed(chunk)
                    }
                    val wire = AudioRtp.encryptAudioPayload(audioKey, seq.toLong(), hdr, payload)
                    val pkt = hdr + wire

                    if (framesSent == 0L || framesSent == 352L) {
                        val hex = pkt.take(48).joinToString("") { "%02x".format(it) }
                        ProtocolLog.log("[$TAG] DIAG rtp#${framesSent / 352} seq=$seq ts=$ts ssrc=$ssrc len=${pkt.size} hex48=$hex")
                        val payHex = payload.take(16).joinToString("") { "%02x".format(it) }
                        ProtocolLog.log("[$TAG] DIAG alac payload16=$payHex")
                    }
                    backlog[seq] = pkt
                    val backlogLimit = when {
                        performanceMode || ultraMode -> 1024
                        weakNetworkMode -> 2048
                        else -> 1024
                    }
                    if (backlog.size > backlogLimit) backlog.remove(backlog.keys.first())
                    if (redundancyActive) {

                        val prev = lastSentPacket
                        if (prev != null) {
                            audioSock.send(DatagramPacket(prev, prev.size, serverAddr))
                            redundantPacketsSent++
                        }
                    }
                    audioSock.send(DatagramPacket(pkt, pkt.size, serverAddr))
                    lastSentPacket = pkt
                    framesSent += 352
                    seq = (seq + 1) and 0xFFFF
                    sentThisTick++
                    if (pending == null && !pcm.finished) {
                        pending = pcm.nextInterleaved()
                    }
                }
                val nowMs = System.currentTimeMillis()

                val resendDue = artworkResendDueMs.get()
                if (resendDue != 0L && nowMs >= resendDue
                    && artworkResendDueMs.compareAndSet(resendDue, 0L)) {
                    val art = pendingArtwork
                    if (art != null && art.isNotEmpty()) {
                        try {
                            val resp = sendDmap(art, pendingArtworkType)
                            ProtocolLog.log(
                                "[$TAG] artwork resend (${art.size}B) -> ${resp.status}")
                        } catch (e: Exception) {
                            ProtocolLog.log("[$TAG] artwork resend failed: ${e.message}")
                        }
                    }
                }

                if (redundantPacketsEnabled) {
                    if (nowMs - lastRedundancyCheckMs >= 500L) {
                        lastRedundancyCheckMs = nowMs
                        val total = retransmitsServed.get()
                        val delta = total - lastRetransmitCount
                        lastRetransmitCount = total
                        if (delta >= 2) {
                            redundancyUntilMs = nowMs + 10_000L
                            if (!redundancyActive) {
                                ProtocolLog.log(
                                    "[$TAG] adaptive redundancy ON: retransmits+$delta/500ms")
                            }
                            redundancyActive = true
                        } else if (redundancyActive && nowMs >= redundancyUntilMs) {
                            redundancyActive = false
                            ProtocolLog.log(
                                "[$TAG] adaptive redundancy OFF: retransmits+$delta/500ms")
                        }
                    }
                } else if (redundancyActive) {
                    redundancyActive = false
                    lastRetransmitCount = retransmitsServed.get()
                    lastRedundancyCheckMs = nowMs
                }

                if (ultraMode && nowMs - lastUltraRadarMs >= 2000L) {
                    lastUltraRadarMs = nowMs
                    val retransTotal = retransmitsServed.get()
                    val retransDelta = retransTotal - lastUltraRetransmits
                    lastUltraRetransmits = retransTotal
                    val congested = ultraRttMs >= 40L || retransDelta >= 4
                    maxBurstPerTick = if (congested) 6 else 8
                    ProtocolLog.log(
                        "[$TAG] ultra radar: rtt=${ultraRttMs}ms " +
                            "retrans=+$retransDelta burst=$maxBurstPerTick " +
                            "latency=${latencyFrames * 1000L / sampleRate}ms")
                }
                if (nowMs - lastSyncAdjustMs >= 200L) {
                    lastSyncAdjustMs = nowMs
                    val target = targetSyncOffsetMs
                    val delta = (target - appliedSyncOffsetMs).coerceIn(-4L, 4L)
                    if (delta != 0L) {
                        appliedSyncOffsetMs += delta
                        if (nowMs - lastSyncAdjustLogMs >= 1000L
                            || appliedSyncOffsetMs == target
                        ) {
                            lastSyncAdjustLogMs = nowMs
                            ProtocolLog.log(
                                "[$TAG] sync offset -> ${appliedSyncOffsetMs}ms " +
                                    "(target=${target}ms)")
                        }
                    }
                }
                if (nowMs - lastVolumeSyncMs >= 500L) {
                    lastVolumeSyncMs = nowMs
                    val log = nowMs - lastVolumeProbeLogMs >= 10_000L
                    if (log) lastVolumeProbeLogMs = nowMs
                    syncVolumeFromReceiver(log)
                }
                if (nowMs - lastSyncMs >= syncIntervalMs) {
                    lastSyncMs = nowMs
                    val rtpTs = startTs + framesSent.toULong()
                    val sp = AudioRtp.syncPacket(
                        false, rtpTs.toLong(), latencyFrames.toLong(), syncNtpFor(rtpTs))
                    controlSock.send(DatagramPacket(sp, sp.size, serverControlAddr))
                    if (weakNetworkMode) {
                        controlSock.send(DatagramPacket(sp, sp.size, serverControlAddr))
                    }
                }
                if (nowMs - lastFeedbackMs >= 2000) {
                    lastFeedbackMs = nowMs
                    try {
                        val fb = rtsp("POST", "/feedback", ByteArray(0), null)
                        ProtocolLog.log("[$TAG] POST /feedback -> ${fb.status}")
                        controlFailures = 0
                    } catch (e: Exception) {
                        ProtocolLog.log("[$TAG] POST /feedback failed: ${e.message}")
                        controlFailures++
                    }
                }

                if (nowMs - lastOptionsMs >= 2000) {
                    lastOptionsMs = nowMs
                    try {
                        val rttStart = System.nanoTime()
                        val opt = rtsp("OPTIONS", "*", ByteArray(0), null)
                        val rttMs = (System.nanoTime() - rttStart) / 1_000_000L
                        ultraRttMs = rttMs
                        LatencyStats.record(rttMs)
                        runCatching { onLinkRtt?.invoke(rttMs) }
                        ProtocolLog.log(
                            "[$TAG] keep-alive OPTIONS -> ${opt.status} rtt=${rttMs}ms")
                    } catch (e: Exception) {
                        ProtocolLog.log("[$TAG] keep-alive OPTIONS failed: ${e.message}")
                        controlFailures++
                    }
                }

                if (nowMs - lastControlFlushMs >= 200) {
                    lastControlFlushMs = nowMs
                    var exchanged = false
                    var ok = true
                    if (volumeDirty.get()) {
                        exchanged = true
                        if (!flushVolumeNow()) ok = false
                    }
                    if (metadataDirty.get()) {
                        exchanged = true
                        if (!flushMetadataNow()) ok = false
                    } else if (progressDirty.get()) {
                        exchanged = true
                        if (!flushProgressNow()) ok = false
                    }
                    if (exchanged) {
                        if (ok) controlFailures = 0 else controlFailures++
                    }
                }
                if (controlFailures >= 3 && controlFailures < 30
                    && controlFailures % 3 == 0) {
                    ProtocolLog.log(
                        "[$TAG] control channel failed $controlFailures times — " +
                            "keeping audio alive")
                }
                if (controlFailures >= 30) {
                    ProtocolLog.log(
                        "[$TAG] control channel failed $controlFailures times " +
                            "in a row — ending session")
                    break
                }
                drainRetransmits()
                Thread.sleep(if (performanceMode || ultraMode) 1L else 2L)
            }

            Thread.sleep(1500)
            ProtocolLog.log("[$TAG] streamed $framesSent frames (${framesSent / 352} packets, $silenceSent silence)")
            ProtocolLog.log(
                "[$TAG] counters: timingRequests=${timingAnswered.get()} " +
                    "controlPackets=${controlPacketsSeen.get()} " +
                    "retransmits=${retransmitsServed.get()} " +
                    "eventsAnswered=${eventsAnswered.get()} " +
                    "silencePackets=$silenceSent redundantPackets=$redundantPacketsSent")
        }
    }
    private data class StreamSetup(
        val dataPort: Int,
        val controlPort: Int,
        val ssrc: Long,
        val startTs: ULong,
        val latency: Int,
    )
}
