package com.shengqiong.glow.airplay

import java.io.ByteArrayOutputStream

object MediaRemote {
    private const val MUSIC_BUNDLE = "com.shengqiong.glow"
    private const val CLIENT_NAME = "响投"
    private const val DEVICE_INFO_TYPE = 15L

    fun deviceInfo(
        sessionUuid: String,
        groupUuid: String,
        uid: String,
    ): ByteArray {
        val info = Proto()
            .text(1, uid)
            .text(2, CLIENT_NAME)
            .text(3, "iPhone")
            .text(4, "21F90")
            .text(5, MUSIC_BUNDLE)
            .number(7, 1L)
            .number(8, 139L)
            .number(9, 1L)
            .number(10, 1L)
            .text(12, MUSIC_BUNDLE)
            .number(13, 1L)
            .number(14, 1L)
            .number(17, 2L)
            .text(19, uid)
            .number(21, 1L)
            .number(22, 1L)
            .text(39, "iPhone17,1")
            .text(41, sessionUuid)
            .text(42, groupUuid)
            .bytes()

        val message = Proto()
            .number(1, DEVICE_INFO_TYPE)
            .block(20, info)
            .text(85, sessionUuid)
            .bytes()

        return BplistWriter.write(
            linkedMapOf(
                "params" to linkedMapOf(
                    "data" to Proto.lengthPrefix(message),
                ),
            ),
        )
    }

    fun nowPlayingClient(pid: Long): ByteArray {
        val client = Proto()
            .number(1, pid)
            .text(2, MUSIC_BUNDLE)
            .text(7, CLIENT_NAME)
            .bytes()
        return command(
            "updateMRNowPlayingClient",
            linkedMapOf("mrNowPlayingClient" to client),
        )
    }

    fun nowPlayingInfo(
        title: String,
        artist: String,
        album: String,
        artwork: ByteArray?,
        artworkMime: String?,
        itemId: Long,
        artworkId: Long,
        durationMs: Long = 0L,
        elapsedMs: Long = 0L,
    ): ByteArray {
        val info = linkedMapOf<String, Any?>(
            "kMRMediaRemoteNowPlayingInfoTitle" to title,
            "kMRMediaRemoteNowPlayingInfoArtist" to artist,
            "kMRMediaRemoteNowPlayingInfoAlbum" to album,
            "kMRMediaRemoteNowPlayingInfoElapsedTime" to
                (elapsedMs.coerceAtLeast(0L) / 1000.0),
            "kMRMediaRemoteNowPlayingInfoPlaybackRate" to 1.0,
            "kMRMediaRemoteNowPlayingInfoDefaultPlaybackRate" to 1.0,
            "kMRMediaRemoteNowPlayingInfoTimestamp" to
                BplistDate(System.currentTimeMillis() / 1000.0),
            "kMRMediaRemoteNowPlayingInfoMediaType" to
                "MRMediaRemoteMediaTypeMusic",
            "kMRMediaRemoteNowPlayingInfoUniqueIdentifier" to itemId,
        )
        if (durationMs > 0L) {
            info["kMRMediaRemoteNowPlayingInfoDuration"] = durationMs / 1000.0
        }
        if (artwork != null && artwork.isNotEmpty()) {
            info["kMRMediaRemoteNowPlayingInfoArtworkIdentifier"] =
                "%016x".format(artworkId)
            info["kMRMediaRemoteNowPlayingInfoArtworkMIMEType"] =
                artworkMime ?: "image/jpeg"
            info["kMRMediaRemoteNowPlayingInfoArtworkData"] = artwork
        }
        return command(
            "updateMRNowPlayingInfo",
            linkedMapOf(
                "type" to "npi-text",
                "mergePolicy" to "replace",
                "params" to info,
            ),
        )
    }

    fun nowPlayingProgress(elapsedMs: Long, durationMs: Long, playing: Boolean = true): ByteArray {
        val rate = if (playing) 1.0 else 0.0
        val info = linkedMapOf<String, Any?>(
            "kMRMediaRemoteNowPlayingInfoElapsedTime" to
                (elapsedMs.coerceAtLeast(0L) / 1000.0),
            "kMRMediaRemoteNowPlayingInfoPlaybackRate" to rate,
            "kMRMediaRemoteNowPlayingInfoDefaultPlaybackRate" to rate,
            "kMRMediaRemoteNowPlayingInfoTimestamp" to
                BplistDate(System.currentTimeMillis() / 1000.0),
        )
        if (durationMs > 0L) {
            info["kMRMediaRemoteNowPlayingInfoDuration"] = durationMs / 1000.0
        }
        return command(
            "updateMRNowPlayingInfo",
            linkedMapOf(
                "type" to "npi-text",
                "mergePolicy" to "merge",
                "params" to info,
            ),
        )
    }

    fun playbackState(): ByteArray = command(
        "updateMRPlaybackState",
        linkedMapOf("mrPlaybackState" to 1),
    )

    fun volumeControlAvailability(): ByteArray {
        val inner = Proto()
            .number(1, 1L)
            .number(2, 3L)
            .bytes()
        val message = Proto()
            .number(1, 17L)
            .block(22, inner)
            .bytes()
        return BplistWriter.write(
            linkedMapOf(
                "params" to linkedMapOf(
                    "data" to Proto.lengthPrefix(message),
                ),
            ),
        )
    }

    fun setVolume(volume01: Float, deviceUid: String): ByteArray {
        val inner = Proto()
            .fixed32(1, volume01.coerceIn(0f, 1f))
        if (deviceUid.isNotBlank()) inner.text(2, deviceUid)
        val message = Proto()
            .number(1, 51L)
            .block(55, inner.bytes())
            .bytes()
        return BplistWriter.write(
            linkedMapOf(
                "params" to linkedMapOf(
                    "data" to Proto.lengthPrefix(message),
                ),
            ),
        )
    }

    fun getVolume(deviceUid: String): ByteArray {
        val inner = Proto()
        if (deviceUid.isNotBlank()) inner.text(1, deviceUid)
        val message = Proto()
            .number(1, 49L)
            .block(53, inner.bytes())
            .bytes()
        return BplistWriter.write(
            linkedMapOf(
                "params" to linkedMapOf(
                    "data" to Proto.lengthPrefix(message),
                ),
            ),
        )
    }

    fun clientUpdatesConfig(): ByteArray {
        val inner = Proto()
            .number(1, 0L)
            .number(2, 0L)
            .number(3, 1L)
            .number(4, 0L)
            .number(5, 0L)
            .bytes()
        val message = Proto()
            .number(1, 16L)
            .block(21, inner)
            .bytes()
        return BplistWriter.write(
            linkedMapOf(
                "params" to linkedMapOf(
                    "data" to Proto.lengthPrefix(message),
                ),
            ),
        )
    }

    fun supportedCommands(): ByteArray {
        val commands = ArrayList<ByteArray>()
        fun add(command: Int, enabled: Boolean = true, options: Map<String, Any?>? = null) {
            val item = linkedMapOf<String, Any?>(
                "kCommandInfoCommandKey" to command,
                "kCommandInfoEnabledKey" to enabled,
            )
            if (options != null) item["kCommandInfoOptionsKey"] = options
            commands.add(BplistWriter.write(item))
        }
        add(
            24,
            options = linkedMapOf(
                "kMRMediaRemoteCommandInfoCanBeControlledByScrubbingKey" to true,
                "kMRMediaRemoteCommandInfoSupportsReferencePosition" to false,
            ),
        )
        add(18, enabled = false,
            options = linkedMapOf("kMRMediaRemoteCommandInfoPreferredIntervalsKey" to emptyList<Any>()))
        add(17, enabled = false,
            options = linkedMapOf("kMRMediaRemoteCommandInfoPreferredIntervalsKey" to emptyList<Any>()))
        for (command in listOf(10, 11, 8, 9)) add(command)
        for (command in listOf(5, 4, 3, 2, 1, 0)) add(command)
        return command(
            "updateMRSupportedCommands",
            linkedMapOf("mrSupportedCommandsFromSender" to commands),
        )
    }

    private fun command(type: String, params: Map<String, Any?>): ByteArray =
        BplistWriter.write(
            linkedMapOf(
                "type" to type,
                "params" to params,
            ),
        )

    private class Proto {
        private val out = ByteArrayOutputStream()

        fun number(field: Int, value: Long): Proto {
            tag(field, 0)
            rawVarint(value)
            return this
        }

        fun text(field: Int, value: String): Proto {
            val bytes = value.toByteArray(Charsets.UTF_8)
            tag(field, 2)
            rawVarint(bytes.size.toLong())
            out.write(bytes)
            return this
        }

        fun block(field: Int, value: ByteArray): Proto {
            tag(field, 2)
            rawVarint(value.size.toLong())
            out.write(value)
            return this
        }

        fun fixed32(field: Int, value: Float): Proto {
            tag(field, 5)
            out.write(
                java.nio.ByteBuffer.allocate(4)
                    .order(java.nio.ByteOrder.LITTLE_ENDIAN)
                    .putInt(value.toBits())
                    .array())
            return this
        }

        fun bytes(): ByteArray = out.toByteArray()

        private fun tag(field: Int, wire: Int) {
            rawVarint((field.toLong() shl 3) or wire.toLong())
        }

        private fun rawVarint(value: Long) {
            var v = value
            while (true) {
                val low = (v and 0x7f).toInt()
                v = v ushr 7
                if (v == 0L) {
                    out.write(low)
                    return
                }
                out.write(low or 0x80)
            }
        }

        companion object {
            fun lengthPrefix(payload: ByteArray): ByteArray {
                val out = ByteArrayOutputStream()
                var v = payload.size.toLong()
                while (true) {
                    val low = (v and 0x7f).toInt()
                    v = v ushr 7
                    if (v == 0L) {
                        out.write(low)
                        break
                    }
                    out.write(low or 0x80)
                }
                out.write(payload)
                return out.toByteArray()
            }
        }
    }
}
