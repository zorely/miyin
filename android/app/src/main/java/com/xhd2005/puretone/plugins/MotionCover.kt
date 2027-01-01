package com.xhd2005.puretone.plugins

/**
 * Local album motion cover: an animated-cover video sitting in the album
 * folder (Apple Music style), shared by every track in that folder. The
 * file name need not match any track; when several videos share a folder,
 * a `cover.*` file wins, otherwise the first one (deterministic order).
 *
 * Pure selection logic lives here so it is JVM-unit-testable; the scanner
 * in EchoSystemPlugin owns the actual SAF/MediaStore queries. Since v2.4
 * the scanner records the candidate's `content://` URI directly and
 * MotionCoverPlugin streams it with Media3 ExoPlayer (hardware HEVC /
 * H.264), so nothing is copied into the app cache any more — a 90MB
 * 2160x2160 HEVC cover costs no scan time or cache space, and the file
 * content is never read at scan time. Everything stays on-device;
 * nothing here touches the network.
 */
object MotionCover {

    /**
     * Video extensions treated as motion-cover candidates. m4v is
     * included: Apple animated covers saved by download tools often
     * land as .m4v, and Media3's Mp4Extractor plays it; leaving it
     * out made those album folders look like they had no video.
     */
    val VIDEO_EXTENSIONS = setOf("mp4", "m4v", "mov", "webm")

    /**
     * Per-file size cap. Animated covers run from a few MB (486x486
     * H.264) to ~90MB (2160x2160 HEVC, 15-30s); anything past this is
     * almost certainly a real video that happens to share the folder.
     * Streaming playback makes the cap a sanity bound only, not a copy
     * budget, so it can cover the largest Apple rendition.
     */
    const val MAX_MOTION_COVER_BYTES = 192L * 1024L * 1024L

    /**
     * Renditions at or below this size are preferred over larger ones:
     * when a folder holds several Apple renditions (e.g. 1080x1440 HEVC
     * ~13-23MB next to 2160x2160 HEVC ~90MB), the smaller one already
     * exceeds the on-screen cover size and decodes with far less power.
     * A lone oversized rendition is still chosen.
     */
    const val PREFERRED_MAX_BYTES = 64L * 1024L * 1024L

    data class Candidate(
        val displayName: String,
        val uri: String,
        val sizeBytes: Long,
        val lastModifiedMs: Long = 0L,
    )

    fun extensionOf(displayName: String): String =
        displayName.substringAfterLast('.', "").lowercase()

    /**
     * [sizeBytes] < 0 means "size unknown" (SAF providers that omit
     * COLUMN_SIZE): the file is still a candidate — rejecting it made
     * whole SAF album folders lose their motion cover. A known-empty
     * file (0) is rejected.
     */
    fun isMotionCoverCandidate(displayName: String, sizeBytes: Long): Boolean {
        if (displayName.startsWith(".")) return false
        if (extensionOf(displayName) !in VIDEO_EXTENSIONS) return false
        return sizeBytes < 0L || sizeBytes in 1..MAX_MOTION_COVER_BYTES
    }

    /**
     * Loading-speed size bucket (v2.5): a mid-size rendition (roughly
     * 1080p-class, 6-64MB) decodes fast and still covers a fullscreen
     * phone; smaller files load faster but go soft fullscreen; tiny
     * files are likely thumbnails. Within a bucket the smallest wins.
     */
    private fun sizeBucket(sizeBytes: Long): Int = when {
        sizeBytes < 0L -> 2 // unknown size: after known-adequate renditions
        sizeBytes in (6L * 1024L * 1024L)..PREFERRED_MAX_BYTES -> 0
        sizeBytes in (1L * 1024L * 1024L) until (6L * 1024L * 1024L) -> 1
        sizeBytes <= PREFERRED_MAX_BYTES -> 2
        else -> 3
    }

    /**
     * Picks the folder's motion cover: `cover.*` first (an explicit name
     * always wins, even for a large file), then the fastest-loading
     * adequate rendition (size bucket, smallest first), then mp4 beats
     * mov beats webm (container support in Media3 extractors), then
     * name order so the choice is stable across scans.
     */
    /**
     * 專輯對應檢查（真機串圖修正）：資料夾內任意影片不再自動
     * 當封面（樓梯照片誤抓）。只有明確封面命名、解析度命名
     * （Apple 下載的 486/1080/1440/2160 等）或檔名含專輯
     * 資料夾名才合格；其餘一律不用，退回靜態封面。
     */
    fun isAlbumMatchedCover(displayName: String, folderName: String = ""): Boolean {
        if (isCoverNamed(displayName)) return true
        val base = displayName.substringBeforeLast('.').trim().lowercase()
        // 解析度命名（1080.mp4 等）不算對應來源：任意影片都可能這樣命名，
        // 沒有明確封面命名或專輯名就不載入，只顯示靜態封面。
        val folder = folderName.substringAfterLast('/').trim().lowercase()
        val generic = setOf(
            "music", "download", "downloads", "dcim", "movies", "movie",
            "video", "videos", "camera", "pictures", "根目錄",
        )
        // 1.0.27 分隔符差異（底線/連字號/空格/括號）正規化後再比，
        // 專輯名命名的影片才檢測得到；任意影片仍不用。
        fun norm(v: String) = v.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), "")
        val folderNorm = norm(folder)
        if (folderNorm.length >= 2 && folder !in generic && norm(base).contains(folderNorm)) return true
        return false
    }

    /** 同資料夾 tall/square 自動成對：檔名 token 判定版本。 */
    enum class Variant { SQUARE, TALL, GENERIC }
    data class CoverPair(val square: String, val tall: String)

    fun variantOf(displayName: String): Variant {
        val base = displayName.substringBeforeLast('.').trim().lowercase()
        val tokens = base.split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() }
        if (tokens.any { it in setOf("tall", "portrait", "vertical") } ||
            base.contains("3x4") || base.contains("3-4")) return Variant.TALL
        if (tokens.any { it == "square" } || base.contains("1x1")) return Variant.SQUARE
        return Variant.GENERIC
    }

    /** tall/square 各選一支，缺的版本用通用 cover 補；都沒有回 null。 */
    fun choosePair(candidates: List<Candidate>, folderName: String = ""): CoverPair? {
        val matched = candidates
            .filter { isMotionCoverCandidate(it.displayName, it.sizeBytes) }
            .filter { isAlbumMatchedCover(it.displayName, folderName) }
        if (matched.isEmpty()) return null
        val square = choose(matched.filter { variantOf(it.displayName) == Variant.SQUARE }, folderName)
        val tall = choose(matched.filter { variantOf(it.displayName) == Variant.TALL }, folderName)
        val generic = choose(matched.filter { variantOf(it.displayName) == Variant.GENERIC }, folderName)
        val sq = square?.uri ?: generic?.uri ?: tall?.uri ?: return null
        val ta = tall?.uri ?: generic?.uri ?: square?.uri ?: return null
        return CoverPair(sq, ta)
    }

    fun inheritFolderPair(folder: String, chosenByFolder: Map<String, CoverPair>): CoverPair? {
        val byLower = HashMap<String, CoverPair>(chosenByFolder.size)
        for ((key, value) in chosenByFolder) {
            val lower = key.trim().trim('/').lowercase()
            if (!byLower.containsKey(lower)) byLower[lower] = value
        }
        var current = folder.trim().trim('/')
        var hops = 0
        while (current.isNotEmpty() && hops <= 1) {
            hops += 1
            byLower[current.lowercase()]?.let { return it }
            val cut = current.lastIndexOf('/')
            if (cut < 0) break
            current = current.substring(0, cut)
        }
        return null
    }

    fun choose(candidates: List<Candidate>, folderName: String = ""): Candidate? =
        candidates
            .filter { isMotionCoverCandidate(it.displayName, it.sizeBytes) }
            .filter { isAlbumMatchedCover(it.displayName, folderName) }
            .minWithOrNull(
                compareBy<Candidate>(
                    { if (isCoverNamed(it.displayName)) 0 else 1 },
                    { sizeBucket(it.sizeBytes) },
                    { it.sizeBytes },
                    { extensionRank(it.displayName) },
                    { it.displayName.lowercase() },
                ),
            )

    /**
     * Explicit cover names win: `cover.*` plus the variants real
     * downloads produce (`cover (1).mp4`, `album-cover.mp4`,
     * `motion-cover.mp4`, `animated_cover.mp4`).
     */
    fun isCoverNamed(displayName: String): Boolean {
        val base = displayName.substringBeforeLast('.').trim().lowercase()
        if (base in setOf("cover", "folder", "artwork", "animated", "motion", "front", "tall", "square")) {
            return true
        }
        val tokens = base.split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() }
        if (tokens.any { it in setOf("cover", "artwork", "animated", "motion", "front", "folder") }) return true
        val joined = tokens.joinToString("")
        return listOf("animatedartwork", "motioncover", "albumcover", "coverart", "animatedcover")
            .any { joined.contains(it) }
    }

    /**
     * Folder inheritance: a motion video in the album folder also
     * covers tracks in disc subfolders (`Album/cover.mp4` +
     * `Album/Disc 1/01.m4a`). Returns the nearest ancestor folder's
     * chosen URI for [folder], or null. Folder keys use '/' separators
     * with no trailing slash.
     */
    fun inheritFolderCover(folder: String, chosenByFolder: Map<String, String>): String? {
        // Folder keys compare case-insensitively: MediaStore audio and
        // video RELATIVE_PATH rows (and SAF tree paths) do not always
        // agree on case, and an exact-case miss silently dropped the
        // cover for the whole album.
        val byLower = HashMap<String, String>(chosenByFolder.size)
        for ((key, value) in chosenByFolder) {
            val lower = key.trim().trim('/').lowercase()
            if (!byLower.containsKey(lower)) byLower[lower] = value
        }
        var current = folder.trim().trim('/')
        var hops = 0
        while (current.isNotEmpty() && hops <= 1) {
            hops += 1
            byLower[current.lowercase()]?.let { return it }
            val cut = current.lastIndexOf('/')
            if (cut < 0) break
            current = current.substring(0, cut)
        }
        return null
    }

    // --- Owner arbitration (v2.8.1, mirrored in utils/motionCover.ts) --
    // The single native overlay belongs to the highest-priority visible
    // owner (now-playing 100, album header 60, previews 40). A
    // lower-priority surface mounted behind the sheet must not steal
    // it with its periodic re-assert.

    fun shouldAcceptShow(
        currentOwner: String,
        currentPriority: Int,
        currentVisible: Boolean,
        incomingOwner: String,
        incomingPriority: Int,
        incomingVisible: Boolean,
    ): Boolean {
        if (!incomingVisible) return incomingOwner == currentOwner
        if (currentOwner.isEmpty() || !currentVisible) return true
        if (incomingOwner == currentOwner) return true
        return incomingPriority >= currentPriority
    }

    /** Failed-source retry cooldown; see MOTION_COVER_RETRY_COOLDOWN_MS. */
    const val RETRY_COOLDOWN_MS = 5000L

    fun retryDue(failedAtMs: Long, nowMs: Long): Boolean =
        failedAtMs <= 0L || nowMs - failedAtMs >= RETRY_COOLDOWN_MS

    private fun extensionRank(displayName: String): Int = when (extensionOf(displayName)) {
        "mp4", "m4v" -> 0
        "mov" -> 1
        else -> 2 // webm
    }

    // --- Surface-claim registry arbitration (v2.8.4) -----------------
    // Mirrors electMotionCoverOwner in utils/motionCover.ts. The old
    // single-owner state deadlocked on device: the mini player
    // (48x48, priority 50) hid under the sheet, which zeroed the
    // priority and paused playback while the owner field still named
    // the mini surface; if the fullscreen surface's show was delayed
    // by measurement/obscured checks, nothing was ever promoted and
    // diagnostics sat at "owner mini, priority 0, paused, loading".
    // Now every visible surface registers a claim and the highest
    // priority claim is always elected; when the owner leaves, the
    // next claim is promoted immediately and playback continues.

    data class SurfaceClaim(
        val owner: String,
        val priority: Int,
        val visible: Boolean,
        val active: Boolean,
        val seq: Long,
    )

    /** Highest-priority visible claim; ties go to the latest claim. */
    fun electOwner(claims: Collection<SurfaceClaim>): SurfaceClaim? =
        claims
            .filter { it.visible && it.owner.isNotEmpty() }
            .maxWithOrNull(compareBy<SurfaceClaim>({ it.priority }, { it.seq }))

    // --- Load watchdog (v2.8.4) --------------------------------------
    // A 35MB-class fMP4 that stalls before the first frame (surface
    // not ready, decoder contention, moov-at-end seek) used to sit
    // in BUFFERING forever with no error. Retry prepare once, then
    // fail explicitly (LOAD_TIMEOUT) so the static cover returns.

    // 1.0.11 根治 BUFFERING 重試迴圈：舊版每 6 秒 setMediaItem+
    // prepare 重置 extractor，大檔/moov 在檔尾永遠載不完首幀，
    // 診斷重試 6 次仍 BUFFERING。現在有緩衝進度就不打斷；
    // 完全無緩衝 12 秒才重試，最多 2 次，之後靜等不重置。
    const val LOAD_RETRY_MS = 12000L
    const val LOAD_MAX_RETRIES = 2
    // 1.0.9：不逾時判死。舊版 14 秒 FAIL＋冷卻讓真機等約 20 秒
    // 才退回靜態封面，期間 BUFFERING、playWhenReady 被交接重置。
    // 現在看門狗只週期性重新 prepare／重綁 surface，直到首幀畫出；
    // 靜態封面一直墊底，不黑屏、不假裝失敗。
    const val LOAD_TIMEOUT_MS = Long.MAX_VALUE

    enum class LoadAction { WAIT, RETRY, FAIL }

    fun loadAction(
        elapsedMs: Long,
        firstFrameRendered: Boolean,
        retries: Int,
        bufferedMs: Long = 0L,
    ): LoadAction {
        if (firstFrameRendered || elapsedMs < 0L) return LoadAction.WAIT
        if (bufferedMs > 0L) return LoadAction.WAIT
        if (elapsedMs >= LOAD_RETRY_MS && retries < LOAD_MAX_RETRIES) {
            return LoadAction.RETRY
        }
        return LoadAction.WAIT
    }

    /**
     * 暫停自動恢復：表面可見且要求播放（或首幀未出需先播到
     * 首幀）時，播放器卻停在 BUFFERING／READY 未播（owner 交接、
     * surface 重建、生命週期暫停殘留），就重新下 playWhenReady。
     * 已失敗來源與生命週期暫停不恢復；無來源（靜態封面）不載入。
     * Mirrors shouldAutoResumeMotionCover in utils/motionCover.ts。
     */
    /**
     * 1.0.45 凍結偵測：表面要求播放、首幀已出、playWhenReady
     * 為 true，但播放位置連續 [frozenThresholdMs] 不動（surface
     * 死了／解碼器卡住），封面停在首幀看起來不會動。舊看門狗
     * 只在 playWhenReady=false 時恢復，救不到這種凍結。
     * 位置有進展、未要求播放、首幀未出、已失敗、生命週期
     * 暫停時都不算凍結。呼叫端負責維護 lastPosition/since。
     */
    const val FROZEN_THRESHOLD_MS = 2000L

    fun isPlaybackFrozen(
        desiredVisible: Boolean,
        desiredActive: Boolean,
        firstFrameRendered: Boolean,
        hasSource: Boolean,
        failed: Boolean,
        lifecyclePaused: Boolean,
        playWhenReady: Boolean,
        positionMs: Long,
        lastPositionMs: Long,
        frozenForMs: Long,
    ): Boolean {
        if (!desiredVisible || !desiredActive || !firstFrameRendered) return false
        if (!hasSource || failed || lifecyclePaused || !playWhenReady) return false
        if (lastPositionMs < 0L || positionMs != lastPositionMs) return false
        return frozenForMs >= FROZEN_THRESHOLD_MS
    }

    fun shouldAutoResume(
        desiredVisible: Boolean,
        desiredActive: Boolean,
        firstFrameRendered: Boolean,
        hasSource: Boolean,
        failed: Boolean,
        lifecyclePaused: Boolean,
        isPlaying: Boolean,
        playWhenReady: Boolean,
    ): Boolean {
        if (!desiredVisible || !hasSource || failed || lifecyclePaused) return false
        if (!desiredActive && firstFrameRendered) return false
        return !isPlaying && !playWhenReady
    }

    /**
     * Track-selection size cap for a cover rect. The cap is floored at
     * 1080x1080 so a small square/mini rect never excludes the only
     * 1080 rendition from adaptive selection, and rounded up to a
     * 240px bucket so per-frame rect changes during sheet drag /
     * carousel morph do not re-set track parameters (and re-init the
     * renderer) every frame.
     */
    fun trackCapForRect(widthPx: Int, heightPx: Int): Pair<Int, Int> {
        fun bucket(px: Int): Int {
            val floored = maxOf(px, 1080)
            return ((floored + 239) / 240) * 240
        }
        return bucket(widthPx) to bucket(heightPx)
    }

    /**
     * Effective display aspect (w/h) of a video frame: pixel aspect ratio
     * applied, 90/270 rotation metadata swaps the axes. 0 when unknown.
     */
    fun effectiveAspect(
        width: Int,
        height: Int,
        pixelWidthHeightRatio: Float,
        rotationDeg: Int,
    ): Float {
        if (width <= 0 || height <= 0) return 0f
        val par = if (pixelWidthHeightRatio > 0f) pixelWidthHeightRatio else 1f
        var aspect = width * par / height
        if (rotationDeg == 90 || rotationDeg == 270) aspect = 1f / aspect
        return aspect
    }

    data class AspectFitLayout(
        /** TextureView layout size (pre-rotation axes). */
        val layoutWidthPx: Int,
        val layoutHeightPx: Int,
        /** On-screen size after rotation: always inside the container. */
        val visualWidthPx: Int,
        val visualHeightPx: Int,
    )

    /**
     * Aspect-fit (object-fit: contain) layout, v2.6.3 user request
     * (replaces the v2.6.1 aspect-fill): the largest rect with the
     * video's aspect that fits entirely inside the container, centered
     * by the parent's gravity, so the whole frame is always visible
     * and the subject is never cropped. The remaining area shows the
     * blurred cover extension (WebView) or the palette gradient
     * (fullscreen backdrop) underneath. Never stretches. Floor (not
     * round) so a fractional pixel can never overflow and crop. Null
     * when the video aspect or container size is not known yet.
     */
    fun aspectFitLayout(
        containerWidthPx: Int,
        containerHeightPx: Int,
        videoAspect: Float,
        rotationDeg: Int,
    ): AspectFitLayout? {
        if (containerWidthPx <= 0 || containerHeightPx <= 0 || videoAspect <= 0f) return null
        val containerAspect = containerWidthPx.toFloat() / containerHeightPx.toFloat()
        val visualWidth: Int
        val visualHeight: Int
        if (videoAspect > containerAspect) {
            visualWidth = containerWidthPx
            visualHeight = kotlin.math.floor(containerWidthPx / videoAspect).toInt()
                .coerceAtLeast(1)
        } else {
            visualHeight = containerHeightPx
            visualWidth = kotlin.math.floor(containerHeightPx * videoAspect).toInt()
                .coerceAtLeast(1)
        }
        val rotated = rotationDeg == 90 || rotationDeg == 270
        return AspectFitLayout(
            layoutWidthPx = if (rotated) visualHeight else visualWidth,
            layoutHeightPx = if (rotated) visualWidth else visualHeight,
            visualWidthPx = visualWidth,
            visualHeightPx = visualHeight,
        )
    }

    /**
     * Whether a backdrop rendition is the tall (portrait) variant:
     * 1080x1440 = 0.75 or 1080x1920 = 0.5625, both < 0.9. Square and
     * landscape renditions take the centred aspect-fit path instead.
     */
    fun isTallBackdropVideo(videoAspect: Float): Boolean =
        videoAspect > 0f && videoAspect < 0.9f

    /**
     * Height of the tall backdrop rect (Apple Music treatment, v2.8.2):
     * full screen width, 3:4, pinned to the top — NOT an aspect-fill
     * fullscreen crop. The lower half of the screen is the mirrored
     * blurred extension + colour gradient (WebView UI layer), so the
     * video itself keeps its whole frame and subject uncropped.
     */
    fun backdropTallRectHeight(containerWidthPx: Int, containerHeightPx: Int): Int =
        minOf(containerHeightPx, containerWidthPx * 4 / 3)

    /**
     * Tall backdrop layout: aspect-fit (complete, uncropped) inside the
     * full-width 3:4 top rect. A 3:4 rendition fills it exactly; a
     * taller 9:16 rendition fits by height and centres horizontally.
     * The caller pins the TextureView to the top of the container.
     */
    fun backdropTallLayout(
        containerWidthPx: Int,
        containerHeightPx: Int,
        videoAspect: Float,
        rotationDeg: Int,
    ): AspectFitLayout? = aspectFitLayout(
        containerWidthPx,
        backdropTallRectHeight(containerWidthPx, containerHeightPx),
        videoAspect,
        rotationDeg,
    )
}
