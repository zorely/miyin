package com.shengqiong.glow.airplay

import java.math.BigInteger
import java.security.MessageDigest
import java.security.SecureRandom

object SrpClient {
    const val IDENTITY = "Pair-Setup"
    const val PIN = "3939"

    private const val N_HEX = "FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD129024E088A67CC74020BBEA63B139B22514A08798E3404DDEF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7EDEE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3DC2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F83655D23DCA3AD961C62F356208552BB9ED529077096966D670C354E4ABC9804F1746C08CA18217C32905E462E36CE3BE39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9DE2BCBF6955817183995497CEA956AE515D2261898FA051015728E5A8AAAC42DAD33170D04507A33A85521ABDF1CBA64ECFB850458DBEF0A8AEA71575D060C7DB3970F85A6E1E4C7ABF5AE8CDB0933D71E8C94E04A25619DCEE3D2261AD2EE6BF12FFA06D98A0864D87602733EC86A64521F2B18177B200CBBE117577A615D6C770988C0BAD946E208E24FA074E5AB3143DB5BFCE0FD108E4B82D120A93AD2CAFFFFFFFFFFFFFFFF"
    val N: BigInteger = BigInteger(N_HEX, 16)
    val G: BigInteger = BigInteger.valueOf(5)

    const val KEY_LEN = 384

    private fun sha512(vararg parts: ByteArray): ByteArray {
        val md = MessageDigest.getInstance("SHA-512")
        for (p in parts) md.update(p)
        return md.digest()
    }

    fun pad(x: BigInteger): ByteArray {
        require(x.signum() >= 0) { "negative value cannot be padded" }
        val raw = x.toByteArray()
        val mag = if (raw.isNotEmpty() && raw[0] == 0.toByte()) {
            raw.copyOfRange(1, raw.size)
        } else {
            raw
        }
        require(mag.size <= KEY_LEN) { "value exceeds 384 bytes" }
        return ByteArray(KEY_LEN - mag.size) + mag
    }

    fun minimal(x: BigInteger): ByteArray {
        require(x.signum() >= 0) { "negative value cannot be minimal-encoded" }
        val raw = x.toByteArray()
        var start = 0
        while (start < raw.size - 1 && raw[start] == 0.toByte()) start++
        return raw.copyOfRange(start, raw.size)
    }

    fun bi(bytes: ByteArray): BigInteger = BigInteger(1, bytes)

    fun k(): BigInteger = bi(sha512(pad(N), pad(G)))

    fun x(salt: ByteArray, password: String = PIN): BigInteger =
        bi(sha512(salt, sha512("$IDENTITY:$password".toByteArray(Charsets.UTF_8))))

    data class Ephemeral(val a: BigInteger, val aPub: ByteArray)

    fun newEphemeral(random: SecureRandom = SecureRandom()): Ephemeral {
        val a = BigInteger(256, random)
        return Ephemeral(a, pad(G.modPow(a, N)))
    }

    data class SessionKeys(
        val k64: ByteArray,
        val m1: ByteArray,
        val aPub: ByteArray,

        val sRaw: ByteArray,
    )

    fun compute(
        salt: ByteArray,
        bBytes: ByteArray,
        a: BigInteger,
        password: String = PIN,
    ): SessionKeys {
        val aPub = pad(G.modPow(a, N))
        val b = bi(bBytes)
        require(b.mod(N) != BigInteger.ZERO) { "B mod N == 0 (invalid server key)" }
        val kk = k()
        val xx = x(salt, password)
        val u = bi(sha512(aPub, pad(b)))
        val base = (b - kk * G.modPow(xx, N)).mod(N)
        val s = base.modPow(a + u * xx, N)

        val k64 = sha512(minimal(s))
        val hN = bi(sha512(minimal(N)))
        val hg = bi(sha512(minimal(G)))
        val xorMin = minimal(hN xor hg)
        val hImin = minimal(bi(sha512(IDENTITY.toByteArray(Charsets.UTF_8))))
        val m1 = sha512(
            xorMin,
            hImin,
            salt,
            minimal(bi(aPub)),
            minimal(b),
            k64,
        )
        return SessionKeys(k64, m1, aPub, minimal(s))
    }

    fun expectedServerProof(aPub: ByteArray, m1: ByteArray, k64: ByteArray): ByteArray =
        sha512(minimal(bi(aPub)), m1, k64)

    fun verifyServerProof(
        aPub: ByteArray,
        m1: ByteArray,
        k64: ByteArray,
        serverProof: ByteArray,
    ): Boolean = expectedServerProof(aPub, m1, k64).contentEquals(serverProof)
}
