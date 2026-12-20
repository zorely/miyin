package com.shengqiong.glow.airplay

import java.io.ByteArrayOutputStream

class RtspFrameAssembler(
    private val readFrame: () -> ByteArray,
    private val onSplit: (String) -> Unit = {},
) {

    fun read(): ByteArray {
        val buffer = ByteArrayOutputStream()
        while (true) {
            val frame = readFrame()
            if (buffer.size() == 0 && frame.size >= 8 &&
                frame.copyOfRange(0, 8).toString(Charsets.US_ASCII) == "bplist00"
            ) {
                return frame
            }
            buffer.write(frame)

            val bytes = buffer.toByteArray()
            val text = bytes.toString(Charsets.ISO_8859_1)
            val headEnd = text.indexOf("\r\n\r\n")
            if (headEnd >= 0) {
                var contentLength = 0
                for (raw in text.substring(0, headEnd).lineSequence().drop(1)) {
                    val line = raw.trimEnd('\r')
                    val separator = line.indexOf(':')
                    if (separator > 0 &&
                        line.substring(0, separator).trim().equals("content-length", true)
                    ) {
                        contentLength = line.substring(separator + 1).trim().toIntOrNull() ?: 0
                    }
                }
                if (contentLength < 0) contentLength = 0
                val needed = headEnd + 4 + contentLength
                if (bytes.size >= needed) {
                    return bytes.copyOf(needed)
                }
                onSplit(
                    "response split across frames " +
                        "(${bytes.size}B so far, need ${needed}B)"
                )
            }
        }
    }
}
