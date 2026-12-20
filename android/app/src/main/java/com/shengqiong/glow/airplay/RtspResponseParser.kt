package com.shengqiong.glow.airplay

data class RtspResponseData(
    val status: Int,
    val headers: Map<String, String>,
    val body: ByteArray,
    val bareBplist: Boolean = false,
)

object RtspResponseParser {

    fun parse(bytes: ByteArray): RtspResponseData {
        if (bytes.size >= 8 &&
            bytes.copyOfRange(0, 8).toString(Charsets.US_ASCII) == "bplist00"
        ) {
            return RtspResponseData(
                status = 200,
                headers = emptyMap(),
                body = bytes,
                bareBplist = true,
            )
        }

        val text = bytes.toString(Charsets.ISO_8859_1)
        val statusLine = text.lineSequence().firstOrNull().orEmpty()
        val status = statusLine.split(" ").getOrNull(1)?.toIntOrNull() ?: -1

        val headers = LinkedHashMap<String, String>()
        for (raw in text.lineSequence().drop(1)) {
            val line = raw.trimEnd('\r')
            if (line.isEmpty()) break
            val separator = line.indexOf(':')
            if (separator > 0) {
                headers[line.substring(0, separator).trim().lowercase()] =
                    line.substring(separator + 1).trim()
            }
        }

        val headerEnd = text.indexOf("\r\n\r\n")
        val body = if (headerEnd < 0) {
            ByteArray(0)
        } else {
            val start = headerEnd + 4
            val declared = headers["content-length"]?.toIntOrNull()
            val end = if (declared != null && declared >= 0) {
                minOf(bytes.size, start + declared)
            } else {
                bytes.size
            }
            bytes.copyOfRange(start, end)
        }
        return RtspResponseData(status, headers, body)
    }
}
