package com.shengqiong.glow.airplay

import java.security.MessageDigest
import java.util.Base64
import kotlin.random.Random

internal object HttpAuth {

    fun build(requestLine: String, challenge: String, password: String): String? {
        val trimmed = challenge.trim()
        if (trimmed.startsWith("Basic", ignoreCase = true)) {
            val realm = parseParams(trimmed)["realm"] ?: "AirPlay"
            val user = username(realm)
            val token = Base64.getEncoder().encodeToString(
                "$user:$password".toByteArray(Charsets.UTF_8),
            )
            return "Basic $token"
        }
        if (!trimmed.startsWith("Digest", ignoreCase = true)) {
            return null
        }
        val params = parseParams(trimmed)
        val realm = params["realm"] ?: return null
        val nonce = params["nonce"] ?: return null
        val algorithm = params["algorithm"] ?: "MD5"
        if (!algorithm.equals("MD5", ignoreCase = true)) {
            return null
        }
        val parts = requestLine.split(' ', limit = 3)
        val method = parts.getOrElse(0) { "" }
        val uri = parts.getOrElse(1) { "/" }
        val user = username(realm)
        val ha1 = md5Hex("$user:$realm:$password")
        val ha2 = md5Hex("$method:$uri")
        val qop = params["qop"]
            ?.split(',')
            ?.map { it.trim() }
            ?.firstOrNull { it.equals("auth", ignoreCase = true) }

        val sb = StringBuilder("Digest ")
        sb.append("username=\"").append(user).append("\", ")
        sb.append("realm=\"").append(realm).append("\", ")
        sb.append("nonce=\"").append(nonce).append("\", ")
        sb.append("uri=\"").append(uri).append("\"")
        if (qop != null) {
            val nc = "00000001"
            val cnonce = "%08x".format(Random.nextInt())
            val response = md5Hex("$ha1:$nonce:$nc:$cnonce:$qop:$ha2")
            sb.append(", response=\"").append(response).append("\"")
            sb.append(", qop=").append(qop).append(", nc=").append(nc)
            sb.append(", cnonce=\"").append(cnonce).append("\"")
        } else {
            val response = md5Hex("$ha1:$nonce:$ha2")
            sb.append(", response=\"").append(response).append("\"")
        }
        params["opaque"]?.let {
            sb.append(", opaque=\"").append(it).append("\"")
        }
        return sb.toString()
    }

    private fun username(realm: String): String =
        if (realm.equals("raop", ignoreCase = true)) "iTunes" else "AirPlay"

    private fun parseParams(value: String): Map<String, String> {
        val body = value.substringAfter(' ', "")
        val result = LinkedHashMap<String, String>()
        var i = 0
        while (i < body.length) {
            while (i < body.length && (body[i] == ',' || body[i].isWhitespace())) i++
            val eq = body.indexOf('=', i)
            if (eq < 0) break
            val key = body.substring(i, eq).trim().lowercase()
            i = eq + 1
            while (i < body.length && body[i].isWhitespace()) i++
            val valueText: String
            if (i < body.length && body[i] == '"') {
                i++
                val start = i
                while (i < body.length && body[i] != '"') i++
                valueText = body.substring(start, i)
                if (i < body.length) i++
            } else {
                val start = i
                while (i < body.length && body[i] != ',') i++
                valueText = body.substring(start, i).trim()
            }
            result[key] = valueText
        }
        return result
    }

    private fun md5Hex(value: String): String {
        val bytes = MessageDigest.getInstance("MD5")
            .digest(value.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { "%02x".format(it.toInt() and 0xFF) }
    }
}
