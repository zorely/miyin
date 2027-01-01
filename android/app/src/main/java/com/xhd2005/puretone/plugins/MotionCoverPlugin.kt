package com.xhd2005.puretone.plugins

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import android.graphics.RectF
import android.net.Uri
import android.view.Gravity
import android.view.MotionEvent
import android.graphics.SurfaceTexture
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import kotlin.math.roundToInt

/**
 * Native motion-cover player (v2.4).
 *
 * Apple animated covers are usually HEVC, which the Android WebView
 * cannot decode, so the cover video is played by Media3 ExoPlayer
 * (hardware HEVC / H.264, FFmpeg extension renderer as fallback) into a
 * TextureView overlaid exactly on top of the WebView cover rect. The JS
 * side (MotionCover.vue) tracks the cover's getBoundingClientRect every
 * animation frame while it moves (carousel swipe, sheet drag, mode
 * transitions) and forwards rect + alpha + badge rect here; this plugin
 * only positions/clips/plays.
 *
 * Overlay trade-offs handled here:
 * - Touch: the overlay never consumes touches (onTouchEvent /
 *   onInterceptTouchEvent return false, not clickable/focusable), so
 *   cover tap / swipe gestures reach the WebView underneath.
 * - Badges: the Hi-Res badge row sits inside the cover's bottom-right
 *   corner in the WebView, underneath this overlay. JS sends its rect
 *   and the overlay clips that rounded rect out of its own drawing, so
 *   the badge shows through a notch in the video instead of being
 *   covered. The heart-burst overlay is handled JS-side by hiding this
 *   overlay for its 650ms.
 * - Static cover: the overlay stays INVISIBLE until the first frame is
 *   rendered (and again on every source change / error), so the static
 *   artwork underneath shows instead of a black box.
 * - Local only: only content://, file:// and bare absolute paths are
 *   accepted; http(s) is rejected so a motion cover can never trigger
 *   network traffic. content:// is streamed in place (MediaStore /
 *   persisted SAF grant), never copied.
 *
 * v2.5 additions:
 * - Backdrop mode (immersive fullscreen): the overlay moves BEHIND the
 *   WebView and the WebView background goes transparent, so the video
 *   shows fullscreen while meta/controls and the gradient scrim
 *   composite over it in the WebView. This replaces the v2.4 clip
 *   notch that confined video to the sharp upper region. Since v2.6.3
 *   the video aspect-fits (whole frame, never cropped) and the area
 *   around it is filled by a darkened cover-palette gradient painted
 *   as the overlay background — never blank/white space.
 * - Preload: a second paused player prepares the next track's cover;
 *   show() swaps it in when the source matches, so a track switch does
 *   not pay decoder init + first-frame latency again.
 * - release() keeps the player warm (paused, hidden) instead of
 *   destroying it; only activity destroy tears players down.
 * - First-frame latency is measured (prepare -> onRenderedFirstFrame)
 *   and reported to JS as motionCoverFirstFrame.
 */
@CapacitorPlugin(name = "MotionCover")
class MotionCoverPlugin : Plugin() {

    private companion object {
        const val PAUSE_GRACE_MS = 450L
    }

    private var player: ExoPlayer? = null
    private var overlay: MotionCoverOverlayView? = null
    // 1.0.46 方案 C：承托漸層獨立全屏層。永遠 decor 全寬全高、
    // backdrop 時顯示在影片 overlay 之下、WebView 之下；影片
    // overlay 維持封面框矩形（1.0.44 同框幾何不動）。1.0.44
    // 漸層畫在收窄容器上引入右條/橫邊；1.0.45 容器全屏＋
    // 羽化離屏層真機仍異常。分離後框外永遠有全屏漸層承托，
    // 不碰 TextureView 合成手法。
    private var backdropGradientView: View? = null
    private var textureView: TextureView? = null

    // Preload slot: next track's cover, prepared and paused (v2.5).
    private var preloadPlayer: ExoPlayer? = null
    private var preloadSrc: String = ""
    private var preloadFirstFrame: Boolean = false

    private var backdropMode: Boolean = false
    // 1.0.37 無縫展開：backdrop 切換 reparent overlay 時保留
    // SurfaceTexture（onSurfaceTextureDestroyed 回 false 不釋放），
    // 重新掛上後接回同一 surface，同一播放器不重載、不黑幀。
    private var retainedSurfaceTexture: SurfaceTexture? = null
    // Owner-handoff grace (album header / mini player -> fullscreen):
    // the outgoing owner hides or deactivates a frame before the
    // incoming owner shows; pausing instantly made the cover stutter
    // or freeze mid-transition. Playback continues briefly while the
    // overlay itself already hides, and the incoming show cancels it.
    private var pauseGraceUntilMs: Long = 0L
    private val graceHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var backdropGradientKey: String = ""
    private var savedWebViewBg: Int? = null
    private var prepareStartedAtMs: Long = 0L

    private var currentOwner: String = ""
    private var currentPriority: Int = 0
    // Surface-claim registry (v2.8.4): every visible surface's last
    // show payload, so the highest-priority claim is always elected
    // and a leaving owner is replaced immediately (mini -> immersive
    // -> mini) instead of pausing at priority 0 with nobody promoted.
    private data class ClaimPayload(
        val owner: String,
        val src: String,
        val xCss: Double,
        val yCss: Double,
        val widthCss: Double,
        val heightCss: Double,
        val cornerRadiusCss: Double,
        val alpha: Double,
        val active: Boolean,
        val dpr: Double,
        val backdrop: Boolean,
        val backdropColors: List<String>,
        val priority: Int,
        val badgeCss: DoubleArray?,
        val fadeRight: Double,
        val notchesCss: List<DoubleArray>,
        val seq: Long,
    )

    private val claims = LinkedHashMap<String, ClaimPayload>()
    private var claimSeq: Long = 0L
    private val takeoverLog = mutableListOf<String>()
    private var lastRejectedPair: String = ""
    // Load watchdog (v2.8.4): first-frame deadline with one retry.
    private var loadStartedAtMs: Long = 0L
    private var loadRetries: Int = 0
    private val watchdogHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var watchdogRunning: Boolean = false
    private var currentSrc: String = ""
    private var failedSrc: String = ""
    private var failedAtMs: Long = 0L
    // Set when the TextureView surface is destroyed / the overlay is
    // reparented; the next show() rebinds the player instead of
    // rendering into a dead surface (frozen static cover).
    private var needsSurfaceRebind: Boolean = false
    private var desiredVisible: Boolean = false
    private var desiredActive: Boolean = false
    private var lifecyclePaused: Boolean = false
    private var firstFrameRendered: Boolean = false
    private var lastError: String = ""
    private var lastErrorCode: String = ""
    private var lastRectCss: DoubleArray = doubleArrayOf(0.0, 0.0, 0.0, 0.0)

    private var containerWidthPx: Int = 0
    private var containerHeightPx: Int = 0
    // 1.0.46 方案 C：影片 overlay 維持 JS 封面框矩形（與靜幀
    // 同框、防雙層錯位）；承托漸層改獨立全屏 View，不再畫在
    // overlay 容器背景上。
    private var frameLeftPx: Int = 0
    private var frameTopPx: Int = 0
    private var frameWidthPx: Int = 0
    private var frameHeightPx: Int = 0
    private var frameScale: Double = 1.0
    // 1.0.45 凍結偵測：playWhenReady=true 但位置不動（surface
    // 死了）時舊看門狗不恢復，封面停在首幀看起來不會動。
    private var frozenLastPositionMs: Long = -1L
    private var frozenSinceMs: Long = 0L
    // Effective (rotation applied) w/h per player slot. v2.6.1: the
    // preload slot must remember its own aspect — its onVideoSizeChanged
    // fires while it is still the preload player, and after the swap no
    // new callback arrives, so the old code kept the previous track's
    // aspect (or none) and the video sat off-size instead of
    // aspect-fitting its rect.
    private var videoAspect: Float = 0f
    private var videoRotationDeg: Int = 0
    private var preloadVideoAspect: Float = 0f
    private var preloadVideoRotationDeg: Int = 0

    @PluginMethod
    fun show(call: PluginCall) {
        val data = call.data
        val owner = data.optString("owner", "")
        val src = data.optString("src", "").trim()
        val x = data.optDouble("x", 0.0)
        val y = data.optDouble("y", 0.0)
        val width = data.optDouble("width", 0.0)
        val height = data.optDouble("height", 0.0)
        val cornerRadius = data.optDouble("cornerRadius", 0.0)
        val alpha = data.optDouble("alpha", 1.0)
        val active = data.optBoolean("active", false)
        val visible = data.optBoolean("visible", true)
        val dpr = data.optDouble("dpr", 0.0)
        val badge = data.optJSONObject("badge")
        val backdrop = data.optBoolean("backdrop", false)
        val priority = data.optInt("priority", 0)
        val backdropColors = data.optJSONArray("backdropColors")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                arr.optString(i).takeIf { it.isNotEmpty() }
            }
        } ?: emptyList()
        val fadeRight = data.optDouble("fadeRight", 0.0).coerceIn(0.0, 0.9)
        val notches = data.optJSONArray("notches")?.let { arr ->
            (0 until arr.length()).mapNotNull { i ->
                arr.optJSONObject(i)?.let { o ->
                    doubleArrayOf(
                        o.optDouble("x", 0.0), o.optDouble("y", 0.0),
                        o.optDouble("width", 0.0), o.optDouble("height", 0.0),
                        o.optDouble("radius", 0.0),
                    )
                }
            }
        } ?: emptyList()
        call.resolve()
        val act = activity ?: return
        act.runOnUiThread {
            runCatching {
                registerShow(
                    owner, src, x, y, width, height, cornerRadius, alpha,
                    active, visible, dpr, backdrop, backdropColors, priority,
                    badge?.let {
                        doubleArrayOf(
                            it.optDouble("x", 0.0),
                            it.optDouble("y", 0.0),
                            it.optDouble("width", 0.0),
                            it.optDouble("height", 0.0),
                            it.optDouble("radius", 0.0),
                        )
                    },
                    fadeRight, notches,
                )
            }.onFailure { emitError(owner, src, it.message ?: "motion cover failed") }
        }
    }

    @PluginMethod
    fun hide(call: PluginCall) {
        val owner = call.data.optString("owner", "")
        call.resolve()
        activity?.runOnUiThread { removeClaim(owner, "hide") }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        val owner = call.data.optString("owner", "")
        call.resolve()
        activity?.runOnUiThread {
            // v2.5: keep the player warm for the next open (decoder init
            // is the slow part). v2.8.4: releasing one surface promotes
            // the next registered claim instead of pausing outright.
            removeClaim(owner, "release")
        }
    }

    /** Prepares [src] in the paused preload player (next-track warm-up). */
    @PluginMethod
    fun preload(call: PluginCall) {
        val src = call.data.optString("src", "").trim()
        call.resolve()
        val act = activity ?: return
        act.runOnUiThread {
            runCatching { applyPreload(act, src) }
        }
    }

    /**
     * Diagnostic snapshot for the signal-path panel (v2.6.2): which
     * motion-cover file was found, whether the native player is
     * actually playing it, and where it is being shown — so a user
     * screenshot can pinpoint where it is stuck.
     */
    @PluginMethod
    fun getState(call: PluginCall) {
        val act = activity
        if (act == null) {
            call.resolve(JSObject().put("supported", true).put("hasVideo", false))
            return
        }
        act.runOnUiThread {
            val src = currentSrc
            val uri = localUriOrNull(src)
            var fileName = ""
            var sizeBytes = -1L
            if (uri != null) {
                fileName = uri.lastPathSegment?.substringAfterLast('/') ?: ""
                sizeBytes = runCatching {
                    when (uri.scheme) {
                        "file" -> File(uri.path ?: "").length()
                        "content" -> act.contentResolver
                            .query(uri, arrayOf(android.provider.OpenableColumns.SIZE, android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                            ?.use { cursor ->
                                if (cursor.moveToFirst()) {
                                    val nameIdx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                                    if (nameIdx >= 0) cursor.getString(nameIdx)?.let { fileName = it }
                                    val sizeIdx = cursor.getColumnIndex(android.provider.OpenableColumns.SIZE)
                                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) cursor.getLong(sizeIdx) else -1L
                                } else -1L
                            } ?: -1L
                        else -> -1L
                    }
                }.getOrDefault(-1L)
            }
            val exo = player
            val videoFormat = exo?.videoFormat
            call.resolve(
                JSObject()
                    .put("supported", true)
                    .put("hasVideo", src.isNotEmpty())
                    .put("fileName", fileName)
                    .put("sizeBytes", sizeBytes)
                    .put("owner", currentOwner)
                    .put("desiredVisible", desiredVisible)
                    .put("desiredActive", desiredActive)
                    .put("overlayVisible", overlay?.visibility == View.VISIBLE)
                    .put("firstFrameRendered", firstFrameRendered)
                    .put("isPlaying", exo?.isPlaying ?: false)
                    .put("playbackState", exo?.playbackState ?: 0)
                    .put("playWhenReady", exo?.playWhenReady ?: false)
                    .put("backdrop", backdropMode)
                    // 1.0.46 方案 C 診斷：全屏漸層層是否顯示、z 序
                    .put("backdropGradientVisible", backdropGradientView?.visibility == View.VISIBLE)
                    .put("backdropGradientWidth", backdropGradientView?.width ?: 0)
                    .put("backdropGradientHeight", backdropGradientView?.height ?: 0)
                    .put("rectWidth", lastRectCss.getOrElse(2) { 0.0 })
                    .put("rectHeight", lastRectCss.getOrElse(3) { 0.0 })
                    .put("videoAspect", videoAspect.toDouble())
                    .put("videoMime", videoFormat?.sampleMimeType ?: "")
                    .put("videoCodecs", videoFormat?.codecs ?: "")
                    .put("videoWidth", videoFormat?.width ?: 0)
                    .put("videoHeight", videoFormat?.height ?: 0)
                    .put("failed", src.isNotEmpty() && src == failedSrc)
                    .put("error", lastError)
                    .put("errorCode", lastErrorCode)
                    .put("priority", currentPriority)
                    .put("srcScheme", uri?.scheme ?: "")
                    .put("rectX", lastRectCss.getOrElse(0) { 0.0 })
                    .put("rectY", lastRectCss.getOrElse(1) { 0.0 })
                    .put(
                        "videoTrackSelected",
                        exo?.currentTracks?.groups?.any { group ->
                            group.type == C.TRACK_TYPE_VIDEO && group.isSelected
                        } ?: false,
                    )
                    .put("positionMs", exo?.currentPosition?.coerceAtLeast(0L) ?: 0L)
                    .put(
                        "durationMs",
                        exo?.duration?.takeIf { it > 0L } ?: 0L,
                    )
                    .put(
                        "playbackStateName",
                        when (exo?.playbackState ?: 0) {
                            Player.STATE_IDLE -> "IDLE"
                            Player.STATE_BUFFERING -> "BUFFERING"
                            Player.STATE_READY -> "READY"
                            Player.STATE_ENDED -> "ENDED"
                            else -> "UNKNOWN"
                        },
                    )
                    .put("surfaceAvailable", textureView?.isAvailable ?: false)
                    .put(
                        "loadElapsedMs",
                        if (loadStartedAtMs > 0L && !firstFrameRendered) {
                            SystemClock.elapsedRealtime() - loadStartedAtMs
                        } else {
                            0L
                        },
                    )
                    .put("loadRetries", loadRetries)
                    .put(
                        "claims",
                        claims.values
                            .sortedByDescending { it.priority }
                            .joinToString("；") {
                                "${shortOwner(it.owner)}·${it.priority}" +
                                    if (it.active) "·播放中" else "·待命"
                            },
                    )
                    .put("takeoverLog", takeoverLog.joinToString(" / ")),
            )
        }
    }

    // -----------------------------------------------------------------
    // 抓取的動態封面快取（v2.8.1 第 19 條）
    //
    // 使用者主動按「抓動態封面」時，JS 先向第三方公開服務查到
    // Apple Music 動態封面的 HLS 清單，再把解析出的單檔 mp4
    // 網址交給這裡下載到 filesDir/animated-artwork。之後播放只
    // 讀本地檔（show() 的本地來源守衛不變），離線照樣動。
    // 寫不進專輯資料夾（SAF 授權範圍外）是預期行為，快取目錄
    // 加 JS 側 mapping 對應關係就是正式落點。
    // -----------------------------------------------------------------

    private val artworkExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()

    private fun artworkCacheDir(): File =
        File(context.filesDir, "animated-artwork").apply { mkdirs() }

    /**
     * 下載一個 mp4 到快取目錄。只接受 https 與單純的 .mp4 檔名
     * （不含路徑分隔），上限 96MB，先寫 .part 再改名，
     * 中斷不會留下半成品被當成完整封面。
     */
    @PluginMethod
    fun downloadArtwork(call: PluginCall) {
        val url = call.data.optString("url", "").trim()
        val fileName = call.data.optString("fileName", "").trim()
        if (!url.startsWith("https://", ignoreCase = true)) {
            call.reject("artwork url must be https")
            return
        }
        if (!fileName.matches(Regex("[A-Za-z0-9._-]+\\.mp4"))) {
            call.reject("invalid artwork file name")
            return
        }
        artworkExecutor.execute {
            val dir = artworkCacheDir()
            val target = File(dir, fileName)
            val part = File(dir, "$fileName.part")
            try {
                val request = okhttp3.Request.Builder()
                    .url(url)
                    .header("User-Agent", "MIYIN-Android")
                    .build()
                okhttp3.OkHttpClient().newCall(request).execute().use { res ->
                    if (!res.isSuccessful) {
                        throw IllegalStateException("HTTP ${res.code}")
                    }
                    val body = res.body ?: throw IllegalStateException("empty body")
                    val maxBytes = 96L * 1024 * 1024
                    if (body.contentLength() > maxBytes) {
                        throw IllegalStateException("artwork too large")
                    }
                    var received = 0L
                    body.byteStream().use { input ->
                        java.io.BufferedOutputStream(
                            java.io.FileOutputStream(part), 64 * 1024,
                        ).use { output ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                received += read
                                if (received > maxBytes) {
                                    throw IllegalStateException("artwork too large")
                                }
                                output.write(buf, 0, read)
                            }
                            output.flush()
                        }
                    }
                    if (received <= 0L) throw IllegalStateException("empty download")
                }
                if (target.exists()) target.delete()
                if (!part.renameTo(target)) {
                    part.copyTo(target, overwrite = true)
                    part.delete()
                }
                call.resolve(
                    JSObject()
                        .put("path", target.absolutePath)
                        .put("bytes", target.length()),
                )
            } catch (e: Exception) {
                runCatching { if (part.exists()) part.delete() }
                call.reject(e.message ?: "artwork download failed", e)
            }
        }
    }

    @PluginMethod
    fun clearArtworkCache(call: PluginCall) {
        artworkExecutor.execute {
            val dir = artworkCacheDir()
            var files = 0
            dir.listFiles()?.forEach { file ->
                if (file.isFile && file.delete()) files += 1
            }
            call.resolve(JSObject().put("cleared", true).put("files", files))
        }
    }

    @PluginMethod
    fun getArtworkCacheStats(call: PluginCall) {
        artworkExecutor.execute {
            val dir = artworkCacheDir()
            var files = 0
            var bytes = 0L
            dir.listFiles()?.forEach { file ->
                if (file.isFile && file.name.endsWith(".mp4")) {
                    files += 1
                    bytes += file.length()
                }
            }
            call.resolve(JSObject().put("files", files).put("bytes", bytes))
        }
    }

    /**
     * 快取目錄實際檔案清單（來源判定統一以磁碟為準）：
     * JS 以候選鍵算出的 aa-… 檔名比對這份清單，有對應檔就
     * 認來源，不再靠 mapping 一份紀錄定生死。
     */
    @PluginMethod
    fun listArtworkCache(call: PluginCall) {
        artworkExecutor.execute {
            val dir = artworkCacheDir()
            val arr = org.json.JSONArray()
            dir.listFiles()
                ?.filter { it.isFile && it.name.endsWith(".mp4") && it.length() > 0L }
                ?.sortedBy { it.name }
                ?.forEach { file ->
                    arr.put(
                        JSObject()
                            .put("fileName", file.name)
                            .put("path", file.absolutePath)
                            .put("bytes", file.length()),
                    )
                }
            call.resolve(JSObject().put("files", arr))
        }
    }

    override fun handleOnPause() {
        super.handleOnPause()
        lifecyclePaused = true
        applyPlaybackState()
    }

    override fun handleOnResume() {
        super.handleOnResume()
        lifecyclePaused = false
        applyPlaybackState()
    }

    override fun handleOnDestroy() {
        releaseAll()
        super.handleOnDestroy()
    }

    private fun logTakeover(entry: String) {
        takeoverLog.add(entry)
        while (takeoverLog.size > 6) takeoverLog.removeAt(0)
    }

    private fun shortOwner(owner: String): String =
        owner.removePrefix("motion-cover-").ifEmpty { "無" }

    /**
     * Registry arbitration (v2.8.4): register this surface's claim,
     * elect the highest-priority visible claim, and apply only the
     * elected payload. A lower-priority re-assert (mini behind the
     * sheet, album header, shelf preview) is recorded but never
     * steals or pauses the foreground surface; a higher-priority
     * surface appearing takes over immediately in the same call.
     */
    private fun registerShow(
        owner: String,
        src: String,
        xCss: Double,
        yCss: Double,
        widthCss: Double,
        heightCss: Double,
        cornerRadiusCss: Double,
        alpha: Double,
        active: Boolean,
        visible: Boolean,
        dpr: Double,
        backdrop: Boolean,
        backdropColors: List<String>,
        priority: Int,
        badgeCss: DoubleArray?,
        fadeRight: Double = 0.0,
        notchesCss: List<DoubleArray> = emptyList(),
    ) {
        if (owner.isEmpty()) return
        if (!visible) {
            removeClaim(owner, "hidden")
            return
        }
        val previous = claims[owner]
        // Bump the sequence only on a genuinely new claim shape, so
        // 500ms re-asserts from two same-priority surfaces cannot
        // flip-flop the election.
        val seq = if (previous == null ||
            previous.priority != priority ||
            previous.src != src ||
            previous.backdrop != backdrop
        ) {
            ++claimSeq
        } else {
            previous.seq
        }
        val claim = ClaimPayload(
            owner, src, xCss, yCss, widthCss, heightCss, cornerRadiusCss,
            alpha, active, dpr, backdrop, backdropColors, priority, badgeCss,
            fadeRight, notchesCss, seq,
        )
        claims[owner] = claim
        val elected = MotionCover.electOwner(
            claims.values.map {
                MotionCover.SurfaceClaim(it.owner, it.priority, true, it.active, it.seq)
            },
        ) ?: return
        if (elected.owner != owner) {
            val pair = "$owner<${elected.owner}"
            if (pair != lastRejectedPair) {
                lastRejectedPair = pair
                logTakeover(
                    "${shortOwner(owner)}($priority) 讓給 " +
                        "${shortOwner(elected.owner)}(${elected.priority})",
                )
            }
            return
        }
        lastRejectedPair = ""
        if (currentOwner.isNotEmpty() && currentOwner != owner) {
            logTakeover(
                "${shortOwner(currentOwner)}($currentPriority) → " +
                    "${shortOwner(owner)}($priority)",
            )
        }
        applyShowInternal(claim)
    }

    /**
     * A surface leaves (hide / release / obscured): drop its claim
     * and immediately promote the next highest-priority registered
     * surface, re-applying its stored payload so playback continues
     * on the same player/source without pausing. Only when no claim
     * remains does the overlay hide with the pause grace.
     */
    private fun removeClaim(owner: String, reason: String) {
        if (owner.isEmpty()) {
            claims.clear()
        } else {
            claims.remove(owner)
        }
        if (owner.isNotEmpty() && owner != currentOwner) return
        val next = MotionCover.electOwner(
            claims.values.map {
                MotionCover.SurfaceClaim(it.owner, it.priority, true, it.active, it.seq)
            },
        )
        val nextClaim = next?.let { claims[it.owner] }
        if (nextClaim != null) {
            logTakeover(
                "${shortOwner(owner)} 退場($reason) → " +
                    "${shortOwner(nextClaim.owner)}(${nextClaim.priority}) 接管",
            )
            applyShowInternal(nextClaim)
            return
        }
        if (currentOwner.isNotEmpty()) {
            logTakeover("${shortOwner(currentOwner)} 退場($reason)，無表面接管")
        }
        currentOwner = ""
        currentPriority = 0
        desiredVisible = false
        desiredActive = false
        beginPauseGrace()
        setBackdropMode(false)
        applyPlaybackState()
    }

    private fun applyShowInternal(claim: ClaimPayload) {
        val owner = claim.owner
        val src = claim.src
        val xCss = claim.xCss
        val yCss = claim.yCss
        val widthCss = claim.widthCss
        val heightCss = claim.heightCss
        val cornerRadiusCss = claim.cornerRadiusCss
        val alpha = claim.alpha
        val active = claim.active
        val visible = true
        val dpr = claim.dpr
        val backdrop = claim.backdrop
        val backdropColors = claim.backdropColors
        val priority = claim.priority
        val badgeCss = claim.badgeCss
        val act = activity ?: return
        val uri = localUriOrNull(src)
        if (uri == null || widthCss <= 0.0 || heightCss <= 0.0) {
            if (owner == currentOwner || currentOwner.isEmpty()) {
                desiredVisible = false
                desiredActive = false
                applyPlaybackState()
            }
            return
        }
        val wasActive = desiredVisible && desiredActive
        currentOwner = owner
        currentPriority = priority
        lastRectCss = doubleArrayOf(xCss, yCss, widthCss, heightCss)
        desiredVisible = visible
        desiredActive = active
        if (visible && active) {
            pauseGraceUntilMs = 0L
        } else if (wasActive) {
            beginPauseGrace()
        }
        setBackdropMode(backdrop)
        applyBackdropGradient(backdrop, backdropColors)

        val overlayView = ensureOverlay(act)
        val scale = if (dpr > 0.0) dpr else act.resources.displayMetrics.density.toDouble()
        // JS rects are CSS px relative to the WebView viewport; the
        // overlay lives in the decor view, so add the WebView's own
        // offset within the window (edge-to-edge: normally 0,0).
        val webViewLocation = IntArray(2)
        bridge?.webView?.getLocationInWindow(webViewLocation)
        var widthPx = (widthCss * scale).roundToInt().coerceAtLeast(1)
        var heightPx = (heightCss * scale).roundToInt().coerceAtLeast(1)
        // 1.0.37 右邊黑邊根因：JS innerWidth×dpr 可能比 decor 實際
        // 寬少幾 px（edge-to-edge / 安全區），backdrop 容器沒鋪滿
        // 右緣露出黑邊。backdrop 寬度直接用 decor 全寬鋪滿。
        // 1.0.39：高度改跟 JS 量測的沉浸封面框走（框底緣在歌名列
        // 上方），不再強制全高——全高容器讓 tall 影片下緣壓到
        // 歌名／頻譜。JS 未量到時送全屏高，行為與舊版相同。
        // 1.0.46 方案 C：overlay 容器就是封面框矩形（backdrop 與
        // 非 backdrop 同一幾何，靜幀/影片同框不回退雙層錯位）；
        // 承托漸層由獨立全屏 View 負責（applyBackdropGradient），
        // 框外永遠有主色漸層，不露深色底、不出右條/橫邊。
        frameLeftPx = webViewLocation[0] + (xCss * scale).roundToInt()
        frameTopPx = webViewLocation[1] + (yCss * scale).roundToInt()
        frameWidthPx = widthPx
        frameHeightPx = heightPx
        frameScale = scale
        val containerLeftPx = frameLeftPx
        val containerTopPx = frameTopPx
        containerWidthPx = widthPx
        containerHeightPx = heightPx
        val params = overlayView.layoutParams as? FrameLayout.LayoutParams
            ?: FrameLayout.LayoutParams(widthPx, heightPx)
        params.width = widthPx
        params.height = heightPx
        params.leftMargin = containerLeftPx
        params.topMargin = containerTopPx
        overlayView.layoutParams = params
        overlayView.alpha = alpha.toFloat().coerceIn(0f, 1f)
        overlayView.setClip(
            cornerRadiusPx = (cornerRadiusCss * scale).toFloat(),
            badgeRectPx = badgeCss?.takeIf { it[2] > 0.0 && it[3] > 0.0 }?.let {
                RectF(
                    (it[0] * scale).toFloat(),
                    (it[1] * scale).toFloat(),
                    ((it[0] + it[2]) * scale).toFloat(),
                    ((it[1] + it[3]) * scale).toFloat(),
                )
            },
            badgeRadiusPx = ((badgeCss?.getOrNull(4) ?: 0.0) * scale).toFloat(),
            fadeRightFraction = claim.fadeRight.toFloat(),
            // 1.0.46 方案 C：拿掉 1.0.45 羽化離屏層（saveLayer＋
            // DST_OUT 對 TextureView 真機合成未驗證）；框緣融合靠
            // WebView scrim 以框底為錨＋全屏漸層停點對齊。
            notchRectsPx = claim.notchesCss.filter { it[2] > 0.0 && it[3] > 0.0 }.map {
                RectF(
                    (it[0] * scale).toFloat(), (it[1] * scale).toFloat(),
                    ((it[0] + it[2]) * scale).toFloat(), ((it[1] + it[3]) * scale).toFloat(),
                ) to ((it.getOrNull(4) ?: 0.0) * scale).toFloat()
            },
        )
        applyTextureLayout()

        if (src != currentSrc) {
            // 1.0.9 單播放器：不再主／預載雙播放器互換。互換時新
            // 播放器繼承預載的 playWhenReady=false、surface 重綁與
            // 首幀旗標重置互相打架，真機卡 BUFFERING 約 20 秒逾時。
            // 現在永遠同一個 ExoPlayer 換 MediaItem，surface 不換、
            // 播放狀態不重置，靜態封面墊底等首幀。
            currentSrc = src
            frozenLastPositionMs = -1L
            frozenSinceMs = 0L
            lastError = ""
            lastErrorCode = ""
            firstFrameRendered = false
            videoAspect = 0f
            videoRotationDeg = 0
            if (src != failedSrc ||
                MotionCover.retryDue(failedAtMs, SystemClock.elapsedRealtime())
            ) {
                if (src == failedSrc) {
                    failedSrc = ""
                    failedAtMs = 0L
                }
                val exo = ensurePlayer(act)
                textureView?.let { tex -> exo.setVideoTextureView(tex) }
                prepareStartedAtMs = SystemClock.elapsedRealtime()
                loadStartedAtMs = prepareStartedAtMs
                loadRetries = 0
                exo.setMediaItem(MediaItem.fromUri(uri))
                exo.prepare()
                // 換源立即起播，不等後段 applyPlaybackState，
                // BUFFERING 期間 playWhenReady 永遠為 true。
                exo.playWhenReady = !lifecyclePaused
                scheduleLoadWatchdog()
            }
        }
        if (src == currentSrc && src == failedSrc &&
            MotionCover.retryDue(failedAtMs, SystemClock.elapsedRealtime())
        ) {
            failedSrc = ""
            failedAtMs = 0L
            lastError = ""
            lastErrorCode = ""
            firstFrameRendered = false
            val exo = ensurePlayer(act)
            prepareStartedAtMs = SystemClock.elapsedRealtime()
            loadStartedAtMs = prepareStartedAtMs
            loadRetries = 0
            exo.setMediaItem(MediaItem.fromUri(uri))
            exo.prepare()
            scheduleLoadWatchdog()
        }
        // Rebind after surface teardown / reparenting (rotation,
        // backdrop switch): rendering into the dead surface froze the
        // cover on the static artwork.
        if (needsSurfaceRebind) {
            needsSurfaceRebind = false
            textureView?.let { tex -> player?.setVideoTextureView(tex) }
        }
        // Cap track selection near the on-screen size (floored and
        // bucketed, see MotionCover.trackCapForRect): multi-rendition
        // files pick a rendition that covers the rect without
        // re-setting parameters on every rect frame.
        player?.let { exo ->
            val (capWidth, capHeight) = MotionCover.trackCapForRect(widthPx, heightPx)
            val current = exo.trackSelectionParameters
            if (current.maxVideoWidth != capWidth || current.maxVideoHeight != capHeight) {
                exo.trackSelectionParameters = current.buildUpon()
                    .setMaxVideoSize(capWidth, capHeight)
                    .build()
            }
        }
        applyPlaybackState()
        // 看門狗常駐守可見表面：首幀逾時＋暫停自動恢復。
        scheduleLoadWatchdog()
        // Same source, new owner/mode (album header -> immersive
        // backdrop, square -> tall surface): the first frame already
        // rendered, so onRenderedFirstFrame will not fire again.
        // Without re-emitting, the JS backdrop-ready gate never opens
        // and the static cover stays over the playing video.
        if (src == currentSrc && firstFrameRendered && src != failedSrc) {
            emitFirstFrame(owner, src, 0L)
        }
        // Owner 交接同來源但首幀未畫出：重綁 surface 並啟動看門狗，
        // 新表面必須真的起播，不能繼承舊表面的暫停／載入死狀態。
        if (src == currentSrc && !firstFrameRendered && src != failedSrc) {
            textureView?.let { tex -> player?.setVideoTextureView(tex) }
            if (loadStartedAtMs <= 0L) {
                loadStartedAtMs = SystemClock.elapsedRealtime()
            }
            scheduleLoadWatchdog()
            applyPlaybackState()
        }
    }

    /**
     * Backdrop mode placement (v2.5): behind the WebView content with a
     * transparent WebView background, or back on top with the original
     * background restored. Re-adding the overlay detaches the
     * TextureView surface, so the player is re-attached afterwards.
     */
    private fun setBackdropMode(enabled: Boolean) {
        val act = activity ?: return
        val decor = act.window.decorView as ViewGroup
        val overlayView = ensureOverlay(act)
        val gradientView = ensureBackdropGradientView(act)
        if (enabled == backdropMode && overlayView.parent === decor &&
            (!enabled || gradientView.parent === decor)
        ) {
            // 旋轉後 decor 尺寸變：全屏層 MATCH_PARENT 自動跟隨，
            // 只需確保 z 序仍是漸層(0) < 影片(1) < WebView。
            if (enabled) ensureBackdropZOrder(decor, gradientView, overlayView)
            return
        }
        backdropMode = enabled
        // 1.0.37：reparent 時 SurfaceTexture 被保留（見 listener），
        // 同一 surface 接回後畫面連續，首幀旗標不重置、不黑幀；
        // 只有真的沒有保留 surface 時才退回舊行為（靜幀墊底等首幀）。
        if (retainedSurfaceTexture == null && textureView?.surfaceTexture == null) {
            firstFrameRendered = false
        }
        (overlayView.parent as? ViewGroup)?.removeView(overlayView)
        if (enabled) {
            // 1.0.46 方案 C z 序：漸層全屏層 index 0、影片 overlay
            // index 1，兩者都在 WebView 之下；WebView 透明露出
            // 漸層＋影片，scrim/控制區在 WebView 內合成其上。
            if (gradientView.parent !== decor) {
                (gradientView.parent as? ViewGroup)?.removeView(gradientView)
                decor.addView(gradientView, 0, backdropGradientLayoutParams())
            }
            decor.addView(overlayView, 1, overlayView.layoutParams)
            gradientView.visibility =
                if (desiredVisible) View.VISIBLE else View.INVISIBLE
            bridge?.webView?.let { wv ->
                if (savedWebViewBg == null) {
                    savedWebViewBg =
                        (wv.background as? ColorDrawable)?.color ?: Color.TRANSPARENT
                }
                wv.setBackgroundColor(Color.TRANSPARENT)
            }
        } else {
            // 非 backdrop（方形/橫屏形式/專輯/迷你）：漸層層隱藏
            // 不殘留，overlay 回到 decor 最上層蓋 WebView 封面框。
            gradientView.visibility = View.INVISIBLE
            decor.addView(overlayView, overlayView.layoutParams)
            bridge?.webView?.let { wv ->
                savedWebViewBg?.let { wv.setBackgroundColor(it) }
            }
            savedWebViewBg = null
        }
        textureView?.let { tex -> player?.setVideoTextureView(tex) }
        needsSurfaceRebind = true
        overlayView.requestLayout()
        applyTextureLayout()
        applyPlaybackState()
    }

    private fun backdropGradientLayoutParams() = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
    )

    /**
     * 1.0.46 方案 C：承托漸層獨立全屏 View。只建立一次、永遠
     * MATCH_PARENT 貼 decor（旋轉自動跟隨新尺寸），不吃觸摸；
     * backdrop 時在影片之下顯示，非 backdrop 隱藏不殘留。
     */
    private fun ensureBackdropGradientView(act: android.app.Activity): View {
        backdropGradientView?.let { return it }
        val view = View(act).apply {
            isClickable = false
            isFocusable = false
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            visibility = View.INVISIBLE
        }
        backdropGradientView = view
        return view
    }

    /** backdrop z 序自癒：漸層在最底、影片緊貼其上、都在 WebView 下。 */
    private fun ensureBackdropZOrder(
        decor: ViewGroup,
        gradientView: View,
        overlayView: View,
    ) {
        val gradientIndex = decor.indexOfChild(gradientView)
        val overlayIndex = decor.indexOfChild(overlayView)
        if (gradientIndex == 0 && overlayIndex == 1) return
        (gradientView.parent as? ViewGroup)?.removeView(gradientView)
        (overlayView.parent as? ViewGroup)?.removeView(overlayView)
        decor.addView(gradientView, 0, backdropGradientLayoutParams())
        decor.addView(overlayView, 1, overlayView.layoutParams)
        // reparent 會重建 TextureView surface，保留 surface 接回。
        textureView?.let { tex -> player?.setVideoTextureView(tex) }
        needsSurfaceRebind = true
    }

    /**
     * Palette-gradient extension behind the aspect-fit backdrop video
     * (v2.6.3): paints the overlay background with the cover palette
     * (darkened) so the letterbox area is a colour extension of the
     * artwork, never blank/white. Non-backdrop surfaces clear the
     * background so the blurred static cover in the WebView shows
     * through around the fitted video instead.
     */
    private fun applyBackdropGradient(backdrop: Boolean, colors: List<String>) {
        val act = activity ?: return
        val gradientView = ensureBackdropGradientView(act)
        // overlay 容器永遠不畫承托（1.0.46 分離），清掉舊背景殘留。
        overlay?.background = null
        val key = if (backdrop) colors.joinToString(",") else ""
        if (key == backdropGradientKey) {
            gradientView.visibility =
                if (backdrop && desiredVisible) View.VISIBLE else View.INVISIBLE
            return
        }
        backdropGradientKey = key
        if (!backdrop) {
            gradientView.visibility = View.INVISIBLE
            gradientView.background = null
            return
        }
        // 1.0.40：呼叫端傳入融合色票，原色使用、不乘暗係數。
        // 1.0.46 停點與 WebView backgroundCss 對齊（base 0%、
        // mid 42%、deep 72% 起全深），原生全屏漸層與 WebView
        // 底色同一條曲線，框外與框下不跳色、不出色帶。
        val parsed = colors.mapNotNull { hex ->
            runCatching { Color.parseColor(hex) }.getOrNull()
        }
        val gradientColors = when {
            parsed.size >= 4 -> intArrayOf(parsed[0], parsed[1], parsed[2], parsed[3])
            parsed.size == 3 -> intArrayOf(parsed[0], parsed[1], parsed[2], parsed[2])
            parsed.size == 2 -> intArrayOf(parsed[0], parsed[0], parsed[1], parsed[1])
            parsed.size == 1 -> intArrayOf(parsed[0], parsed[0], parsed[0], parsed[0])
            else -> intArrayOf(
                Color.rgb(40, 70, 158), Color.rgb(33, 57, 135),
                Color.rgb(26, 45, 112), Color.rgb(26, 45, 112),
            )
        }
        val drawable = GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            gradientColors,
        )
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            drawable.setColors(gradientColors, floatArrayOf(0f, 0.42f, 0.72f, 1f))
        }
        gradientView.background = drawable
        gradientView.visibility =
            if (desiredVisible) View.VISIBLE else View.INVISIBLE
    }

    private fun applyPreload(act: android.app.Activity, src: String) {
        // 1.0.9 單播放器：預載第二播放器已移除（雙解碼器互換是
        // 表面接管混亂與 BUFFERING 逾時的根源）。保留 API 形狀，
        // 不建立第二個播放器、不預載；換源由單播放器直接 prepare。
        return
    }

    /**
     * Keep decoding briefly after the outgoing owner hides, so an
     * owner handoff (album header / mini player -> fullscreen, and
     * back) neither pauses nor restarts the same source. The overlay
     * still hides immediately; only the pause is deferred, and an
     * incoming active show cancels the grace.
     */
    private fun beginPauseGrace() {
        if (currentSrc.isEmpty() || currentSrc == failedSrc) return
        pauseGraceUntilMs = SystemClock.elapsedRealtime() + PAUSE_GRACE_MS
        graceHandler.postDelayed({ applyPlaybackState() }, PAUSE_GRACE_MS + 16L)
    }

    private fun applyPlaybackState() {
        val exo = player
        val playable = currentSrc.isNotEmpty() && currentSrc != failedSrc
        // v2.8.4 首幀死鎖修正：舊版 overlay 在首幀前 INVISIBLE，
        // TextureView surface 可能因此一直不就緒，解碼器等不到
        // surface 就永遠 BUFFERING、無首幀、無錯誤（真機「載入中」
        // 卡死）。TextureView 未畫幀時是透明的（isOpaque=false），
        // 直接 VISIBLE 不會遮住底下靜態封面，surface 才能建立。
        overlay?.visibility =
            if (desiredVisible && playable) View.VISIBLE else View.INVISIBLE
        // 1.0.46 方案 C：全屏漸層與 backdrop 表面同生共死，
        // 表面隱藏/切走橫屏形式時不殘留整屏主色。
        backdropGradientView?.visibility =
            if (backdropMode && desiredVisible) View.VISIBLE else View.INVISIBLE
        val inGrace = SystemClock.elapsedRealtime() < pauseGraceUntilMs
        // 首幀前強制起播：音樂暫停／owner 交接瞬間 desiredActive
        // 為 false 時，paused prepare 可能不推首幀；先播到首幀
        // 畫出再依 desiredActive 暫停，交接不黑屏也不卡載入。
        val firstFrameBoost = desiredVisible && !firstFrameRendered
        exo?.playWhenReady =
            playable && !lifecyclePaused &&
            ((desiredVisible && (desiredActive || firstFrameBoost)) || inGrace)
    }

    /**
     * Load watchdog (v2.8.4): while a visible surface waits for the
     * first frame, check the deadline once a second. Retry prepare
     * once (surface rebind included), then fail with LOAD_TIMEOUT
     * so JS falls back to the static cover and diagnostics say why,
     * instead of BUFFERING forever with no error.
     */
    private fun scheduleLoadWatchdog() {
        if (watchdogRunning) return
        watchdogRunning = true
        watchdogHandler.postDelayed(object : Runnable {
            override fun run() {
                // 暫停自動恢復：可見表面要求播放、播放器卻停在
                // BUFFERING／READY 未播（交接／surface 重建殘留），
                // 每秒重申 playWhenReady，不等 JS 下一次 show。
                val exoNow = player
                if (exoNow != null && MotionCover.shouldAutoResume(
                        desiredVisible = desiredVisible,
                        desiredActive = desiredActive,
                        firstFrameRendered = firstFrameRendered,
                        hasSource = currentSrc.isNotEmpty(),
                        failed = currentSrc == failedSrc,
                        lifecyclePaused = lifecyclePaused,
                        isPlaying = exoNow.isPlaying,
                        playWhenReady = exoNow.playWhenReady,
                    )
                ) {
                    logTakeover("播放器停住（state=${exoNow.playbackState}），自動恢復")
                    textureView?.let { tex -> exoNow.setVideoTextureView(tex) }
                    applyPlaybackState()
                }
                // 1.0.45 凍結恢復：playWhenReady=true 但位置不動
                // 超過門檻，重綁 surface 並重新 prepare 現有
                // MediaItem（不換源），封面真的動起來。
                if (exoNow != null) {
                    val nowMs = SystemClock.elapsedRealtime()
                    val positionMs = exoNow.currentPosition.coerceAtLeast(0L)
                    if (positionMs != frozenLastPositionMs) {
                        frozenLastPositionMs = positionMs
                        frozenSinceMs = nowMs
                    }
                    if (MotionCover.isPlaybackFrozen(
                            desiredVisible = desiredVisible,
                            desiredActive = desiredActive,
                            firstFrameRendered = firstFrameRendered,
                            hasSource = currentSrc.isNotEmpty(),
                            failed = currentSrc == failedSrc,
                            lifecyclePaused = lifecyclePaused,
                            playWhenReady = exoNow.playWhenReady,
                            positionMs = positionMs,
                            lastPositionMs = frozenLastPositionMs,
                            frozenForMs = nowMs - frozenSinceMs,
                        )
                    ) {
                        logTakeover("封面凍結（位置 ${positionMs}ms 不動），重綁恢復")
                        frozenSinceMs = nowMs
                        textureView?.let { tex -> exoNow.setVideoTextureView(tex) }
                        exoNow.prepare()
                        exoNow.playWhenReady = true
                        applyPlaybackState()
                    }
                }
                val waiting = desiredVisible && currentSrc.isNotEmpty() &&
                    currentSrc != failedSrc && !firstFrameRendered &&
                    currentOwner.isNotEmpty()
                if (!waiting) {
                    // 首幀已出但表面仍可見：繼續守暫停自動恢復；
                    // 無表面／無來源才停（只靜態封面，不亂載入）。
                    if (desiredVisible && currentSrc.isNotEmpty() &&
                        currentOwner.isNotEmpty()
                    ) {
                        watchdogHandler.postDelayed(this, 1000L)
                    } else {
                        watchdogRunning = false
                    }
                    return
                }
                if (loadStartedAtMs <= 0L) {
                    loadStartedAtMs = SystemClock.elapsedRealtime()
                }
                val elapsed = SystemClock.elapsedRealtime() - loadStartedAtMs
                when (MotionCover.loadAction(elapsed, firstFrameRendered, loadRetries, player?.bufferedPosition ?: 0L)) {
                    MotionCover.LoadAction.RETRY -> {
                        loadRetries += 1
                        logTakeover("首幀逾時 ${elapsed}ms，自動重試第 $loadRetries 次")
                        val uri = localUriOrNull(currentSrc)
                        val act = activity
                        if (uri != null && act != null) {
                            textureView?.let { tex -> player?.setVideoTextureView(tex) }
                            val exo = ensurePlayer(act)
                            prepareStartedAtMs = SystemClock.elapsedRealtime()
                            // 只重新 prepare 現有 MediaItem，不換源重置
                            exo.prepare()
                            exo.playWhenReady = !lifecyclePaused
                            loadStartedAtMs = SystemClock.elapsedRealtime()
                            applyPlaybackState()
                        }
                    }
                    MotionCover.LoadAction.FAIL -> {
                        watchdogRunning = false
                        failedSrc = currentSrc
                        failedAtMs = SystemClock.elapsedRealtime()
                        lastError = "載入逾時（${elapsed}ms，已重試 $loadRetries 次）"
                        lastErrorCode = "LOAD_TIMEOUT"
                        logTakeover("載入逾時退回靜態封面（${elapsed}ms）")
                        emitError(currentOwner, currentSrc, "LOAD_TIMEOUT: $lastError")
                        applyPlaybackState()
                        return
                    }
                    MotionCover.LoadAction.WAIT -> Unit
                }
                watchdogHandler.postDelayed(this, 1000L)
            }
        }, 1000L)
    }

    private fun ensureOverlay(act: android.app.Activity): MotionCoverOverlayView {
        overlay?.let { existing ->
            if (existing.parent != null) return existing
        }
        val decor = act.window.decorView as ViewGroup
        backdropGradientKey = ""
        // 全新 overlay／surface 尚未畫出任何幀，首幀旗標一併重置。
        firstFrameRendered = false
        val container = MotionCoverOverlayView(act)
        val texture = TextureView(act).apply {
            isOpaque = false
            isClickable = false
            isFocusable = false
            // Re-adding the overlay (backdrop switch on rotation, decor
            // reparenting) destroys and recreates the surface; without
            // re-attaching, ExoPlayer keeps rendering into the dead
            // surface and the cover freezes on the static artwork —
            // the landscape "video never moves" report (v2.6.1).
            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(
                    surface: SurfaceTexture,
                    width: Int,
                    height: Int,
                ) {
                    // 1.0.37：接回保留的 SurfaceTexture，同一播放器
                    // 繼續畫同一支影片（展開/收起/backdrop 切換無縫）。
                    val retained = retainedSurfaceTexture
                    if (retained != null && retained !== surface) {
                        runCatching { this@apply.setSurfaceTexture(retained) }
                    }
                    player?.setVideoTextureView(this@apply)
                    applyTextureLayout()
                    applyPlaybackState()
                }

                override fun onSurfaceTextureSizeChanged(
                    surface: SurfaceTexture,
                    width: Int,
                    height: Int,
                ) {
                    applyTextureLayout()
                }

                override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
                    needsSurfaceRebind = true
                    // 1.0.37：保留 SurfaceTexture 不釋放（回 false），
                    // reparent 後接回同一 surface，畫面不黑幀；
                    // 首幀旗標保留，JS 靜幀不閃現。
                    retainedSurfaceTexture = surface
                    applyPlaybackState()
                    return false
                }

                override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit
            }
        }
        container.addView(
            texture,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER,
            ),
        )
        container.visibility = View.INVISIBLE
        if (backdropMode) {
            // 1.0.46 方案 C：漸層 0、影片 1，都在 WebView 之下。
            val gradientView = ensureBackdropGradientView(act)
            if (gradientView.parent !== decor) {
                (gradientView.parent as? ViewGroup)?.removeView(gradientView)
                decor.addView(gradientView, 0, backdropGradientLayoutParams())
            }
            decor.addView(container, 1, FrameLayout.LayoutParams(1, 1))
        } else {
            decor.addView(
                container,
                FrameLayout.LayoutParams(1, 1),
            )
        }
        overlay = container
        textureView = texture
        player?.setVideoTextureView(texture)
        return container
    }

    private fun ensurePlayer(act: android.app.Activity): ExoPlayer {
        player?.let { return it }
        val exo = createPlayer(act, isPreload = false)
        textureView?.let { exo.setVideoTextureView(it) }
        player = exo
        return exo
    }

    private fun createPlayer(act: android.app.Activity, isPreload: Boolean): ExoPlayer {
        val renderersFactory = DefaultRenderersFactory(act)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
            // Hardware HEVC/H.264 first; FFmpeg extension only as fallback.
            .setEnableDecoderFallback(true)
        val loadControl = DefaultLoadControl.Builder()
            // Local file: start on a sliver of buffer (v2.5 loading:
            // 250ms to first frame instead of 500ms) and never buffer a
            // 90MB 2160p cover wholesale.
            .setBufferDurationsMs(1000, 4000, 250, 500)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
        val exo = ExoPlayer.Builder(act, renderersFactory)
            .setLoadControl(loadControl)
            .build()
        exo.repeatMode = Player.REPEAT_MODE_ALL
        exo.volume = 0f
        exo.videoScalingMode = C.VIDEO_SCALING_MODE_SCALE_TO_FIT
        exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            .build()
        exo.addListener(object : Player.Listener {
            override fun onRenderedFirstFrame() {
                // The listener follows its player across preload swaps:
                // identity decides which slot's flag it sets.
                if (exo === player) {
                    firstFrameRendered = true
                    // A rendered frame supersedes any earlier transient
                    // error; diagnostics must not keep reporting it.
                    lastError = ""
                    lastErrorCode = ""
                    val elapsed =
                        if (prepareStartedAtMs > 0L) {
                            SystemClock.elapsedRealtime() - prepareStartedAtMs
                        } else {
                            0L
                        }
                    prepareStartedAtMs = 0L
                    emitFirstFrame(currentOwner, currentSrc, elapsed)
                    applyTextureLayout()
                    applyPlaybackState()
                } else if (exo === preloadPlayer) {
                    preloadFirstFrame = true
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (exo !== player) return
                when (playbackState) {
                    Player.STATE_READY -> {
                        // 就緒即顯示：重申播放狀態讓 overlay 露出，
                        // 首幀已畫出時補發心跳，JS 靜態 poster 才退場
                        // （靜幀與影片同框，影片沒畫出前 poster 墊底）。
                        applyPlaybackState()
                        if (firstFrameRendered && currentSrc.isNotEmpty() &&
                            currentSrc != failedSrc
                        ) {
                            emitFirstFrame(currentOwner, currentSrc, 0L)
                        }
                    }
                    Player.STATE_ENDED -> {
                        // repeat 理應不結束；真的結束且表面仍要播，
                        // 回捲自動恢復，不停在靜態封面。
                        if (desiredVisible && desiredActive &&
                            currentSrc.isNotEmpty() && currentSrc != failedSrc
                        ) {
                            exo.seekTo(0L)
                            applyPlaybackState()
                        }
                    }
                }
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                if (videoSize.width <= 0 || videoSize.height <= 0) return
                val rotation = videoSize.unappliedRotationDegrees
                val aspect = MotionCover.effectiveAspect(
                    videoSize.width,
                    videoSize.height,
                    videoSize.pixelWidthHeightRatio,
                    rotation,
                )
                if (exo === player) {
                    videoAspect = aspect
                    videoRotationDeg = rotation
                    applyTextureLayout()
                } else if (exo === preloadPlayer) {
                    // Remembered for the swap; no callback re-fires then.
                    preloadVideoAspect = aspect
                    preloadVideoRotationDeg = rotation
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                if (exo === player) {
                    firstFrameRendered = false
                    failedSrc = currentSrc
                    failedAtMs = SystemClock.elapsedRealtime()
                    lastError = error.message ?: "playback error"
                    lastErrorCode = error.errorCodeName
                    emitError(
                        currentOwner,
                        currentSrc,
                        "${error.errorCodeName}: ${error.message ?: "playback error"}",
                    )
                    applyPlaybackState()
                } else if (exo === preloadPlayer) {
                    // Preload failure is silent: show() will retry in the
                    // primary player and surface the error then.
                    preloadSrc = ""
                    preloadFirstFrame = false
                }
            }
        })
        return exo
    }

    /**
     * Aspect-fit (object-fit: contain) for every surface — fullscreen
     * backdrop, landscape card, square cover, 3D/shelf/stack centre,
     * album header (v2.6.3, replaces aspect-fill): size the TextureView
     * to the largest rect with the video's aspect that fits inside the
     * container, centered, so the whole frame shows and nothing is
     * cropped; the remaining area is the blurred cover extension /
     * palette gradient underneath. Recomputed on every rect change
     * (rotation / foldable resize arrives as a new JS rect) and on
     * every video-size change. LayoutParams are only replaced when the
     * size actually changes, so per-frame rect updates never resize
     * the surface needlessly.
     */
    private fun applyTextureLayout() {
        val texture = textureView ?: return
        if (containerWidthPx <= 0 || containerHeightPx <= 0) return
        // Portrait immersive backdrop with a tall rendition: full-width
        // 3:4 rect pinned to the top, complete frame uncropped (Apple
        // Music treatment); the mirrored blurred extension + gradient
        // below it are the WebView UI layer's job. Square / landscape
        // renditions and every framed cover aspect-fit centred.
        // 1.0.46 方案 C：容器就是封面框，影片在框內 aspect-fit
        // （完整不裁不拉伸，tall 貼框頂、其餘置中）；承托漸層
        // 是獨立全屏層，不參與影片幾何。
        val fitWidthPx = containerWidthPx
        val fitHeightPx = containerHeightPx
        val tallBackdrop = backdropMode && MotionCover.isTallBackdropVideo(videoAspect)
        val fit = if (tallBackdrop) {
            MotionCover.backdropTallLayout(
                fitWidthPx,
                fitHeightPx,
                videoAspect,
                videoRotationDeg,
            )
        } else {
            MotionCover.aspectFitLayout(
                fitWidthPx,
                fitHeightPx,
                videoAspect,
                videoRotationDeg,
            )
        }
        val targetGravity = if (tallBackdrop) {
            Gravity.TOP or Gravity.CENTER_HORIZONTAL
        } else {
            Gravity.CENTER
        }
        val targetWidth = fit?.layoutWidthPx ?: fitWidthPx
        val targetHeight = fit?.layoutHeightPx ?: fitHeightPx
        val targetLeftMargin = 0
        val targetTopMargin = 0
        val current = texture.layoutParams as? FrameLayout.LayoutParams
        if (current == null ||
            current.width != targetWidth ||
            current.height != targetHeight ||
            current.gravity != targetGravity ||
            current.leftMargin != targetLeftMargin ||
            current.topMargin != targetTopMargin
        ) {
            texture.layoutParams = FrameLayout.LayoutParams(
                targetWidth,
                targetHeight,
                targetGravity,
            ).apply {
                leftMargin = targetLeftMargin
                topMargin = targetTopMargin
            }
        }
        texture.rotation = if (fit != null) videoRotationDeg.toFloat() else 0f
    }

    private fun releaseAll() {
        setBackdropMode(false)
        runCatching { retainedSurfaceTexture?.release() }
        retainedSurfaceTexture = null
        player?.let { exo ->
            runCatching { textureView?.let { exo.clearVideoTextureView(it) } }
            runCatching { exo.release() }
        }
        player = null
        runCatching { preloadPlayer?.release() }
        preloadPlayer = null
        preloadSrc = ""
        preloadFirstFrame = false
        overlay?.let { (it.parent as? ViewGroup)?.removeView(it) }
        overlay = null
        backdropGradientView?.let { (it.parent as? ViewGroup)?.removeView(it) }
        backdropGradientView = null
        backdropGradientKey = ""

        textureView = null
        claims.clear()
        takeoverLog.clear()
        currentOwner = ""
        currentPriority = 0
        currentSrc = ""
        failedSrc = ""
        failedAtMs = 0L
        needsSurfaceRebind = false
        desiredVisible = false
        desiredActive = false
        firstFrameRendered = false
        videoAspect = 0f
        videoRotationDeg = 0
        preloadVideoAspect = 0f
        preloadVideoRotationDeg = 0
    }

    private fun emitFirstFrame(owner: String, src: String, firstFrameMs: Long) {
        notifyListeners(
            "motionCoverFirstFrame",
            JSObject()
                .put("owner", owner)
                .put("src", src)
                .put("firstFrameMs", firstFrameMs),
        )
    }

    private fun emitError(owner: String, src: String, message: String) {
        notifyListeners(
            "motionCoverError",
            JSObject()
                .put("owner", owner)
                .put("src", src)
                .put("message", message),
        )
    }

    /** Local sources only — a motion cover must never hit the network. */
    private fun localUriOrNull(src: String): Uri? {
        if (src.isEmpty()) return null
        return when {
            src.startsWith("content://", ignoreCase = true) -> Uri.parse(src)
            src.startsWith("file://", ignoreCase = true) -> Uri.parse(src)
            src.startsWith("/") -> Uri.fromFile(File(src))
            else -> null
        }
    }
}

/**
 * Overlay container: clips its child TextureView to the cover's rounded
 * rect minus the badge notch, and never intercepts touches so cover
 * gestures fall through to the WebView below.
 */
private class MotionCoverOverlayView(context: Context) : FrameLayout(context) {

    private var cornerRadiusPx: Float = 0f
    private var badgeRectPx: RectF? = null
    private var badgeRadiusPx: Float = 0f
    // 1.0.26 右緣漸隱比例＋浮條挖洞（橫屏融合無硬邊、浮條最上）
    private var fadeRightFraction: Float = 0f
    // 1.0.46 方案 C：羽化離屏層已移除，框緣融合靠全屏漸層＋
    // WebView scrim，不再用 saveLayer/DST_OUT 擦 TextureView。
    private var notchRectsPx: List<Pair<RectF, Float>> = emptyList()
    private val fadePaint = Paint().apply {
        xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OUT)
    }
    private val clipPath = Path()
    private var clipDirty: Boolean = true

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    }

    fun setClip(
        cornerRadiusPx: Float,
        badgeRectPx: RectF?,
        badgeRadiusPx: Float,
        fadeRightFraction: Float = 0f,
        notchRectsPx: List<Pair<RectF, Float>> = emptyList(),
    ) {
        if (cornerRadiusPx == this.cornerRadiusPx &&
            badgeRectPx == this.badgeRectPx &&
            badgeRadiusPx == this.badgeRadiusPx &&
            fadeRightFraction == this.fadeRightFraction &&
            notchRectsPx == this.notchRectsPx
        ) {
            return
        }
        this.cornerRadiusPx = cornerRadiusPx
        this.badgeRectPx = badgeRectPx
        this.badgeRadiusPx = badgeRadiusPx
        this.fadeRightFraction = fadeRightFraction.coerceIn(0f, 0.9f)
        this.notchRectsPx = notchRectsPx
        clipDirty = true
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        clipDirty = true
    }

    override fun dispatchDraw(canvas: Canvas) {
        if (clipDirty) {
            clipPath.reset()
            clipPath.addRoundRect(
                RectF(0f, 0f, width.toFloat(), height.toFloat()),
                cornerRadiusPx,
                cornerRadiusPx,
                Path.Direction.CW,
            )
            badgeRectPx?.let { badge ->
                val badgePath = Path()
                badgePath.addRoundRect(badge, badgeRadiusPx, badgeRadiusPx, Path.Direction.CW)
                clipPath.op(badgePath, Path.Op.DIFFERENCE)
            }
            // 1.0.26 浮條挖洞：影片不蓋橫屏浮條
            for ((notch, radius) in notchRectsPx) {
                val notchPath = Path()
                notchPath.addRoundRect(notch, radius, radius, Path.Direction.CW)
                clipPath.op(notchPath, Path.Op.DIFFERENCE)
            }
            clipDirty = false
        }
        canvas.save()
        canvas.clipPath(clipPath)
        if (fadeRightFraction > 0.001f && width > 0 && height > 0) {
            // 1.0.26 右緣漸隱（橫屏 Duo）：離屏層畫影片後以
            // DST_OUT 漸變擦除右段，融進右欄主色。直屏 backdrop
            // fadeRight=0 不走這條（1.0.46 羽化離屏層已移除）。
            val layer = canvas.saveLayer(0f, 0f, width.toFloat(), height.toFloat(), null)
            super.dispatchDraw(canvas)
            val fadeStart = width * (1f - fadeRightFraction)
            fadePaint.shader = LinearGradient(
                fadeStart, 0f, width.toFloat(), 0f,
                intArrayOf(Color.TRANSPARENT, Color.BLACK),
                floatArrayOf(0f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawRect(fadeStart, 0f, width.toFloat(), height.toFloat(), fadePaint)
            canvas.restoreToCount(layer)
        } else {
            super.dispatchDraw(canvas)
        }
        canvas.restore()
    }

    override fun onInterceptTouchEvent(ev: MotionEvent): Boolean = false

    override fun onTouchEvent(event: MotionEvent): Boolean = false
}
