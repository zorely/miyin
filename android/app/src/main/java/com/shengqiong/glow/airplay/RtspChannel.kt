package com.shengqiong.glow.airplay

import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

class RtspChannel(
    private val input: InputStream,
    private val output: OutputStream,
    writeKey: ByteArray,
    readKey: ByteArray,
) {
    companion object {

        const val MAX_FRAME = 1024
    }

    private val wKey = writeKey.copyOf()
    private val rKey = readKey.copyOf()
    private var wSeq = 0L
    private var rSeq = 0L

    private fun nonce(seq: Long): ByteArray {
        val n = ByteArray(12)
        for (i in 0..7) n[4 + i] = (seq ushr (8 * i)).toByte()
        return n
    }

    private fun lenBytes(n: Int): ByteArray =
        byteArrayOf((n and 0xFF).toByte(), ((n ushr 8) and 0xFF).toByte())

    @Synchronized
    fun sendFrame(plain: ByteArray) {
        var off = 0
        do {
            val end = minOf(off + MAX_FRAME, plain.size)
            val chunk = plain.copyOfRange(off, end)
            val lb = lenBytes(chunk.size)
            val sealed = ChaCha20Poly1305.seal(wKey, nonce(wSeq++), chunk, lb)
            output.write(lb)
            output.write(sealed)
            off = end
        } while (off < plain.size)
        output.flush()
    }

    fun readFrame(): ByteArray {
        val lb = byteArrayOf(readByte().toByte(), readByte().toByte())
        val n = (lb[0].toInt() and 0xFF) or ((lb[1].toInt() and 0xFF) shl 8)
        require(n <= MAX_FRAME) { "AP2 frame too large: $n" }
        val buf = ByteArray(n + 16)
        readFully(buf)
        val seq = rSeq++
        return ChaCha20Poly1305.open(rKey, nonce(seq), buf, lb)
            ?: throw IOException("AP2 frame tag mismatch (read seq=$seq, len=$n)")
    }

    private fun readByte(): Int {
        val b = input.read()
        if (b < 0) throw EOFException("AP2 channel closed while reading frame")
        return b
    }

    private fun readFully(buf: ByteArray) {
        var off = 0
        while (off < buf.size) {
            val r = input.read(buf, off, buf.size - off)
            if (r < 0) throw EOFException("AP2 channel closed mid-frame")
            off += r
        }
    }
}
