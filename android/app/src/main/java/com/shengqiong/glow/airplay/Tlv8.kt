package com.shengqiong.glow.airplay

import java.io.ByteArrayOutputStream

object Tlv8 {
    const val METHOD = 0x00
    const val IDENTIFIER = 0x01
    const val SALT = 0x02
    const val PUBLIC_KEY = 0x03
    const val PROOF = 0x04
    const val ENCRYPTED_DATA = 0x05
    const val STATE = 0x06
    const val ERROR = 0x07
    const val RETRY_DELAY = 0x08
    const val SIGNATURE = 0x0A
    const val NAME = 0x11
    const val FLAGS = 0x13
    const val SEPARATOR = 0xFF

    const val FLAG_TRANSIENT_PAIRING = 0x10

    fun errorName(code: Int): String = when (code) {
        0x01 -> "unknown"
        0x02 -> "authentication"
        0x03 -> "backoff"
        0x04 -> "maxTries"
        0x05 -> "maxPeers"
        0x06 -> "unavailable"
        0x07 -> "busy"
        else -> "code $code"
    }

    fun encode(entries: List<Pair<Int, ByteArray>>): ByteArray {
        val out = ByteArrayOutputStream()
        for ((type, value) in entries) {
            require(type in 0..255) { "TLV type out of range: $type" }
            var off = 0

            do {
                val chunk = minOf(255, value.size - off)
                out.write(type)
                out.write(chunk)
                out.write(value, off, chunk)
                off += chunk
            } while (off < value.size)
        }
        return out.toByteArray()
    }

    fun decode(data: ByteArray): List<Pair<Int, ByteArray>> {
        val frags = ArrayList<Pair<Int, ByteArray>>()
        var i = 0
        while (i + 2 <= data.size) {
            val type = data[i].toInt() and 0xFF
            val len = data[i + 1].toInt() and 0xFF
            require(i + 2 + len <= data.size) { "TLV8 truncated at offset $i" }
            frags.add(type to data.copyOfRange(i + 2, i + 2 + len))
            i += 2 + len
        }
        require(i == data.size) { "TLV8 trailing byte at offset $i" }
        val pending = LinkedHashMap<Int, ByteArrayOutputStream>()
        for ((t, v) in frags) {
            pending.getOrPut(t) { ByteArrayOutputStream() }.write(v)
        }
        return pending.map { (t, b) -> t to b.toByteArray() }
    }

    fun first(entries: List<Pair<Int, ByteArray>>, type: Int): ByteArray? =
        entries.firstOrNull { it.first == type }?.second

    fun hex(b: ByteArray): String = buildString(b.size * 2) {
        for (x in b) append("%02x".format(x))
    }

    fun summary(entries: List<Pair<Int, ByteArray>>): String =
        entries.joinToString(", ") { (t, v) ->
            if (t == RETRY_DELAY && v.isNotEmpty()) {
                "0x%02x=%dB(0x%s)".format(t, v.size, hex(v))
            } else {
                "0x%02x=%dB".format(t, v.size)
            }
        }
}
