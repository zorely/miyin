package com.shengqiong.glow.airplay

import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

object AirPlayPairing {
    private const val TAG = "airplay"
    private val passwordCredentials = ConcurrentHashMap<String, HapSession.PairCredentials>()

    open class PairingFailed(step: String, reason: String) : Exception("$step: $reason")

    class PinRequired(step: String, reason: String) : PairingFailed(step, reason)

    class WrongPin(reason: String) : PairingFailed("pair-setup (PIN)", reason)

    class PasswordRequired(step: String, reason: String) : PairingFailed(step, reason)

    class PairingBackoff(
        step: String,
        reason: String,
        val retryAfterSeconds: Int = 60,
    ) : PairingFailed(step, reason)

    class Established(
        val socket: Socket,
        val channel: RtspChannel,

        val k64: ByteArray,
        val localIp: String,
    )

    fun connect(host: String, port: Int, readTimeoutMs: Int = 12000): Established =
        connect(host, port, readTimeoutMs, "")

    fun connect(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        password: String,
    ): Established = connect(host, port, readTimeoutMs, password, 4)

    fun connect(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        password: String,
        hkp: Int,
    ): Established {
        return pair(host, port, readTimeoutMs, password, hkp, transient = true)
    }

    private fun pair(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        password: String,
        hkp: Int,
        transient: Boolean,
    ): Established {
        ProtocolLog.log("[$TAG] step 1: TCP connect $host:$port")
        val socket = Socket()
        try {
            socket.connect(InetSocketAddress(host, port), 8000)
            socket.soTimeout = readTimeoutMs
        } catch (e: Exception) {
            try { socket.close() } catch (_: Exception) {}
            throw PairingFailed("step 1 (TCP connect)", e.message ?: e.javaClass.simpleName)
        }
        ProtocolLog.log("[$TAG] step 1: connected (local ${socket.localAddress.hostAddress})")
        val input = socket.getInputStream()
        val output = socket.getOutputStream()

        try {

            val m1Kind = if (transient) "transient" else "normal"
            val srpKind = if (password.isEmpty()) "fixed PIN 3939" else "${password.length} chars"
            ProtocolLog.log("[$TAG] step 2: POST /pair-setup M1 ($m1Kind, SRP password=$srpKind)")
            var resp = postPairSetup(host, input, output,
                m1Body(transient), "M1",
                hkp = hkp, password = password)
            if (resp.status == 470) {

                throw PinRequired("step 2 (M1)", "receiver requires PIN pairing (HTTP 470)")
            }
            var entries = handlePairResponse(resp, "M1")
            if (entries == null) {
                ProtocolLog.log("[$TAG] M1 rejected — retrying M1 once")
                resp = postPairSetup(host, input, output,
                    m1Body(transient), "M1-retry",
                    hkp = hkp, password = password)
                if (resp.status == 470) {
                    throw PinRequired("step 2 (M1)", "receiver requires PIN pairing (HTTP 470)")
                }
                entries = handlePairResponse(resp, "M1-retry")
                if (entries == null) {
                    throw PairingFailed("step 2 (M1)", "rejected twice")
                }
            }
            val salt = Tlv8.first(entries, Tlv8.SALT)
                ?: throw PairingFailed("step 2 (M2)", "no salt TLV (0x02)")
            val bBytes = Tlv8.first(entries, Tlv8.PUBLIC_KEY)
                ?: throw PairingFailed("step 2 (M2)", "no pubkey TLV (0x03)")
            ProtocolLog.log(
                "[$TAG] M2: salt=${salt.size}B B=${bBytes.size}B " +
                    "A-prefix=${Tlv8.hex(bBytes.copyOfRange(0, minOf(8, bBytes.size)))}…",
            )

            if (salt.size != 16 || bBytes.isEmpty() || bBytes.size > 384) {
                throw PairingFailed(
                    "step 2 (M2)",
                    "unexpected sizes salt=${salt.size} B=${bBytes.size} (want salt=16, 1<=B<=384)",
                )
            }

            ProtocolLog.log("[$TAG] step 3: SRP compute + POST /pair-setup M3")
            val eph = SrpClient.newEphemeral()
            val srpPassword = if (password.isEmpty()) SrpClient.PIN else password
            val keys = SrpClient.compute(salt, bBytes, eph.a, srpPassword)
            ProtocolLog.log(
                "[$TAG] SRP: A=${eph.aPub.size}B K=${keys.k64.size}B " +
                    "M1proof=${keys.m1.size}B",
            )
            val m3 = Tlv8.encode(
                listOf(
                    Tlv8.STATE to byteArrayOf(0x03),
                    Tlv8.PUBLIC_KEY to keys.aPub,
                    Tlv8.PROOF to keys.m1,
                ),
            )
            resp = postPairSetup(host, input, output, m3, "M3",
                hkp = hkp, password = password)
            entries = handlePairResponse(resp, "M3")
                ?: throw PairingFailed("step 3 (M3)", "rejected (see log)")
            val serverProof = Tlv8.first(entries, Tlv8.PROOF)
                ?: throw PairingFailed("step 3 (M4)", "no proof TLV (0x04)")
            val ok = SrpClient.verifyServerProof(keys.aPub, keys.m1, keys.k64, serverProof)
            ProtocolLog.log("[$TAG] M4: server proof ${if (ok) "VERIFIED ✓" else "MISMATCH ✗"}")
            if (!ok) throw PairingFailed("step 3 (M4)", "server proof mismatch")

            ProtocolLog.log("[$TAG] step 4: HKDF-SHA-512 control keys")
            val writeKey = Hkdf.derive(
                keys.k64,
                "Control-Salt".toByteArray(),
                "Control-Write-Encryption-Key".toByteArray(),
                32,
            )
            val readKey = Hkdf.derive(
                keys.k64,
                "Control-Salt".toByteArray(),
                "Control-Read-Encryption-Key".toByteArray(),
                32,
            )
            ProtocolLog.log(
                "[$TAG] writeKey=${Tlv8.hex(writeKey.copyOfRange(0, 8))}… " +
                    "readKey=${Tlv8.hex(readKey.copyOfRange(0, 8))}…",
            )

            return finishWithChannel(socket, input, output, writeKey, readKey, keys.k64)
        } catch (e: Exception) {
            try { socket.close() } catch (_: Exception) {}
            throw e
        }
    }

    private fun finishWithChannel(
        socket: Socket,
        input: java.io.InputStream,
        output: java.io.OutputStream,
        writeKey: ByteArray,
        readKey: ByteArray,
        secret: ByteArray,
    ): Established {
        ProtocolLog.log("[$TAG] step 5: encrypted OPTIONS * on the same TCP connection")
        val channel = RtspChannel(input, output, writeKey, readKey)
        val req =
            "OPTIONS * RTSP/1.0\r\n" +
                "CSeq: 0\r\n" +
                "Apple-Challenge: SdX9kFJVxgKVMFof/Znj4Q\r\n" +
                "\r\n"
        channel.sendFrame(req.toByteArray(Charsets.UTF_8))
        ProtocolLog.log("[$TAG] encrypted OPTIONS sent (${req.length}B plaintext)")
        val plain = channel.readFrame()
        val text = String(plain, Charsets.UTF_8)
        val statusLine = text.lineSequence().firstOrNull() ?: "<empty>"
        ProtocolLog.log("[$TAG] encrypted response: $statusLine")
        ProtocolLog.log("[$TAG] step 5: OPTIONS answered — pairing established")
        return Established(socket, channel, secret, socket.localAddress.hostAddress)
    }

    fun connectWithPassword(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        password: String,
        usePasswordPin: Boolean,
    ): Established {
        val cached = passwordCredentials[host]
        if (cached != null) {
            try {
                ProtocolLog.log("[$TAG] 尝试复用已配对的 HAP 凭据 $host:$port")
                return connectVerified(
                    host, port, cached,
                    HapSession.ControllerIdentity(cached.controllerSeed, cached.controllerId),
                )
            } catch (e: Exception) {
                ProtocolLog.log("[$TAG] 复用配对失败，重新配对: ${e.message}")
                passwordCredentials.remove(host)
            }
        }
        val seed = ByteArray(32)
        SecureRandom().nextBytes(seed)
        val identity = HapSession.ControllerIdentity(seed, UUID.randomUUID().toString())
        val pin = if (usePasswordPin) password else SrpClient.PIN
        ProtocolLog.log("[$TAG] 正常配对使用 PIN 来源=" +
            if (usePasswordPin) "AirPlay 密码" else "默认 3939")
        val creds = pairSetupWithPin(host, port, identity, password) { pin }
        val established = connectVerified(host, port, creds, identity)
        passwordCredentials[host] = creds
        return established
    }

    fun connectWithPin(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        pinProvider: () -> String?,
    ): Established {
        val cached = passwordCredentials[host]
        if (cached != null) {
            try {
                ProtocolLog.log("[$TAG] 尝试复用已配对的 HAP 凭据 $host:$port")
                return connectVerified(
                    host, port, cached,
                    HapSession.ControllerIdentity(cached.controllerSeed, cached.controllerId),
                )
            } catch (e: Exception) {
                ProtocolLog.log("[$TAG] 复用配对失败，重新配对: ${e.message}")
                passwordCredentials.remove(host)
            }
        }
        val seed = ByteArray(32)
        SecureRandom().nextBytes(seed)
        val identity = HapSession.ControllerIdentity(seed, UUID.randomUUID().toString())
        ProtocolLog.log("[$TAG] PIN 配对链路（Apple TV / Mac）")
        val creds = try {
            ProtocolLog.log("[$TAG] 先尝试固定 PIN 3939 配对（无需屏幕验证码的接收器）")
            pairSetupWithPin(host, port, identity, "") { SrpClient.PIN }
        } catch (e: PairingBackoff) {
            throw e
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] 固定 PIN 未通过，改为询问屏幕验证码: ${e.message}")
            pairSetupWithPin(host, port, identity, "", pinProvider)
        }
        val established = connectVerified(host, port, creds, identity)
        passwordCredentials[host] = creds
        return established
    }

    fun credentialsFor(host: String): String? =
        passwordCredentials[host]?.toStoredString()

    fun connectWithStoredCredentials(
        host: String,
        port: Int,
        readTimeoutMs: Int,
        stored: String,
    ): Established {
        val creds = HapSession.PairCredentials.parse(stored)
            ?: throw PairingFailed("pair-verify", "stored pairing credentials are invalid")
        val identity = HapSession.ControllerIdentity(creds.controllerSeed, creds.controllerId)
        ProtocolLog.log("[$TAG] pair-verify with stored credentials $host:$port")
        val established = connectVerified(host, port, creds, identity)
        passwordCredentials[host] = creds
        return established
    }

    private fun openSocket(host: String, port: Int): Socket {
        val socket = Socket()
        try {
            socket.connect(InetSocketAddress(host, port), 8000)
            socket.soTimeout = 12000
        } catch (e: Exception) {
            try { socket.close() } catch (_: Exception) {}
            throw PairingFailed("TCP connect", e.message ?: e.javaClass.simpleName)
        }
        return socket
    }

    fun probePasswordRequired(host: String, port: Int, timeoutMs: Int = 2500): Boolean? {
        val socket = Socket()
        return try {
            socket.connect(InetSocketAddress(host, port), timeoutMs)
            socket.soTimeout = timeoutMs
            val out = socket.getOutputStream()
            val dacp = "%016X".format(SecureRandom().nextLong())
            val req = "GET /info RTSP/1.0\r\n" +
                "CSeq: 1\r\n" +
                "User-Agent: AirPlay/999.0.0\r\n" +
                "DACP-ID: " + dacp + "\r\n" +
                "Client-Instance: " + dacp + "\r\n" +
                "Content-Length: 0\r\n\r\n"
            out.write(req.toByteArray(Charsets.UTF_8))
            out.flush()
            val resp = readHttpResponse(socket.getInputStream())
            if (resp.status != 200 || resp.body.isEmpty()) {
                ProtocolLog.log("[$TAG] /info probe: HTTP ${resp.status}, body ${resp.body.size}B")
                return null
            }
            val root = BplistReader.read(resp.body) as? BplistReader.Val.Dict
            if (root == null) {
                ProtocolLog.log("[$TAG] /info probe: response is not a bplist dict")
                return null
            }
            val flags = root.int("statusFlags")
            if (flags != null) {
                val required = (flags and 0x80L) != 0L
                ProtocolLog.log("[$TAG] /info probe: statusFlags=0x" +
                    flags.toString(16) + " passwordRequired=" + required)
                return required
            }
            when (val pw = root.map["pw"]) {
                is BplistReader.Val.BoolV -> {
                    ProtocolLog.log("[$TAG] /info probe: pw=${pw.b}")
                    pw.b
                }
                is BplistReader.Val.IntV -> {
                    ProtocolLog.log("[$TAG] /info probe: pw=${pw.v}")
                    pw.v != 0L
                }
                else -> {
                    ProtocolLog.log("[$TAG] /info probe: no statusFlags/pw in response")
                    null
                }
            }
        } catch (e: Exception) {
            ProtocolLog.log("[$TAG] /info probe failed: ${e.message}")
            null
        } finally {
            try { socket.close() } catch (_: Exception) {}
        }
    }

    fun pairSetupWithPin(
        host: String,
        port: Int,
        identity: HapSession.ControllerIdentity,
        password: String = "",
        pinProvider: () -> String?,
    ): HapSession.PairCredentials {
        ProtocolLog.log("[$TAG] PIN pair-setup: TCP connect $host:$port")
        val socket = openSocket(host, port)
        val input = socket.getInputStream()
        val output = socket.getOutputStream()
        try {
            ProtocolLog.log("[$TAG] PIN pair-setup: POST /pair-pin-start")
            val pinStart = postRaw(
                host, input, output, "POST /pair-pin-start HTTP/1.1",
                ByteArray(0), hkp = 3,
            )
            ProtocolLog.log("[$TAG] pair-pin-start -> ${pinStart.statusLine}")
            ProtocolLog.log("[$TAG] PIN pair-setup: POST /pair-setup M1 (Apple HKP 3, no transient flag)")
            val m1 = Tlv8.encode(
                listOf(
                    Tlv8.METHOD to byteArrayOf(0x00),
                    Tlv8.STATE to byteArrayOf(0x01),
                ),
            )
            var resp = postPairSetup(host, input, output, m1, "PIN-M1", hkp = 3, password = password)
            var entries = handlePairResponse(resp, "PIN-M1")
                ?: throw PairingFailed("PIN pair-setup (M1)", "rejected (HTTP ${resp.status})")
            val salt = Tlv8.first(entries, Tlv8.SALT)
                ?: throw PairingFailed("PIN pair-setup (M2)", "no salt TLV (0x02)")
            val bBytes = Tlv8.first(entries, Tlv8.PUBLIC_KEY)
                ?: throw PairingFailed("PIN pair-setup (M2)", "no pubkey TLV (0x03)")
            if (salt.size != 16 || bBytes.isEmpty() || bBytes.size > 384) {
                throw PairingFailed(
                    "PIN pair-setup (M2)",
                    "unexpected sizes salt=${salt.size} B=${bBytes.size}",
                )
            }

            ProtocolLog.log("[$TAG] PIN pair-setup: waiting for the code shown on the receiver")
            socket.soTimeout = 0
            val pin = try {
                pinProvider()
            } catch (e: Exception) {
                ProtocolLog.log("[$TAG] PIN pair-setup: PIN provider failed: ${e.message}")
                null
            } finally {
                try { socket.soTimeout = 12000 } catch (_: Exception) {}
            }
            if (pin.isNullOrBlank()) {
                throw PairingFailed("PIN pair-setup", "cancelled — no code entered")
            }
            ProtocolLog.log("[$TAG] PIN pair-setup: code received, running SRP")

            val eph = SrpClient.newEphemeral()
            val keys = SrpClient.compute(salt, bBytes, eph.a, pin)
            val m3 = Tlv8.encode(
                listOf(
                    Tlv8.STATE to byteArrayOf(0x03),
                    Tlv8.PUBLIC_KEY to keys.aPub,
                    Tlv8.PROOF to keys.m1,
                ),
            )
            resp = postPairSetup(host, input, output, m3, "PIN-M3", hkp = 3, password = password)

            val m4 = decodeTlv(resp.body)
            val m4Error = m4?.let { Tlv8.first(it, Tlv8.ERROR) }?.firstOrNull()?.toInt()?.and(0xFF)
            when {
                resp.status == 470 || m4Error == 0x02 ->
                    throw WrongPin("the receiver rejected that code — check it and try again")
                resp.status != 200 ->
                    throw PairingFailed("PIN pair-setup (M4)", "HTTP ${resp.status}")
                m4Error != null ->
                    throw PairingFailed(
                        "PIN pair-setup (M4)",
                        "receiver error ${Tlv8.errorName(m4Error)}",
                    )
                m4 == null ->
                    throw PairingFailed("PIN pair-setup (M4)", "response is not TLV8")
            }
            val serverProof = Tlv8.first(m4, Tlv8.PROOF)
                ?: throw PairingFailed("PIN pair-setup (M4)", "no proof TLV (0x04)")
            if (!SrpClient.verifyServerProof(keys.aPub, keys.m1, keys.k64, serverProof)) {
                ProtocolLog.log("[$TAG] PIN-M4: server proof MISMATCH")
                throw WrongPin("the receiver rejected that code — check it and try again")
            }
            ProtocolLog.log("[$TAG] PIN-M4: server proof VERIFIED")

            ProtocolLog.log("[$TAG] PIN pair-setup: M5 identity exchange")
            val m5 = Tlv8.encode(
                listOf(
                    Tlv8.STATE to byteArrayOf(0x05),
                    Tlv8.ENCRYPTED_DATA to HapSession.buildM5Encrypted(identity, keys.k64),
                ),
            )
            resp = postPairSetup(host, input, output, m5, "PIN-M5", hkp = 3, password = password)
            entries = handlePairResponse(resp, "PIN-M6")
                ?: throw PairingFailed("PIN pair-setup (M6)", "rejected (HTTP ${resp.status})")
            val encData = Tlv8.first(entries, Tlv8.ENCRYPTED_DATA)
                ?: throw PairingFailed("PIN pair-setup (M6)", "no encrypted data TLV (0x05)")
            val accessory = try {
                HapSession.parseM6Encrypted(keys.k64, encData)
            } catch (e: HapSession.HapException) {
                throw PairingFailed("PIN pair-setup (M6)", e.message ?: "identity check failed")
            }
            ProtocolLog.log(
                "[$TAG] PIN pair-setup: paired with '${accessory.identifier}' — " +
                    "credentials ready to store",
            )
            return HapSession.PairCredentials(
                accessory.ltpk, identity.seed, accessory.identifier, identity.identifier,
            )
        } finally {
            try { socket.close() } catch (_: Exception) {}
        }
    }

    fun connectVerified(
        host: String,
        port: Int,
        creds: HapSession.PairCredentials,
        identity: HapSession.ControllerIdentity,
    ): Established {
        ProtocolLog.log("[$TAG] pair-verify: TCP connect $host:$port")
        val socket = openSocket(host, port)
        val input = socket.getInputStream()
        val output = socket.getOutputStream()
        try {
            val eph = X25519.generateKeyPair()
            ProtocolLog.log("[$TAG] pair-verify: POST /pair-verify M1")
            val m1 = Tlv8.encode(
                listOf(
                    Tlv8.STATE to byteArrayOf(0x01),
                    Tlv8.PUBLIC_KEY to eph.publicKey,
                ),
            )
            var resp = postPairVerify(host, input, output, m1, "PV-M1")
            var entries = handlePairResponse(resp, "PV-M2")
                ?: throw PairingFailed("pair-verify (M2)", "rejected (HTTP ${resp.status})")
            val accessoryEph = Tlv8.first(entries, Tlv8.PUBLIC_KEY)
                ?: throw PairingFailed("pair-verify (M2)", "no public key TLV (0x03)")
            val encData = Tlv8.first(entries, Tlv8.ENCRYPTED_DATA)
                ?: throw PairingFailed("pair-verify (M2)", "no encrypted data TLV (0x05)")
            if (accessoryEph.size != 32) {
                throw PairingFailed("pair-verify (M2)", "accessory key is ${accessoryEph.size}B, want 32")
            }
            val shared = X25519.exchange(eph.privateKey, accessoryEph)
            try {
                HapSession.parseVerifyM2(creds, shared, eph.publicKey, accessoryEph, encData)
            } catch (e: HapSession.HapException) {
                throw PairingFailed("pair-verify (M2)", e.message ?: "accessory check failed")
            }
            ProtocolLog.log("[$TAG] pair-verify: accessory identity VERIFIED")

            val m3 = Tlv8.encode(
                listOf(
                    Tlv8.STATE to byteArrayOf(0x03),
                    Tlv8.ENCRYPTED_DATA to HapSession.buildVerifyM3Encrypted(
                        identity, shared, eph.publicKey, accessoryEph,
                    ),
                ),
            )
            resp = postPairVerify(host, input, output, m3, "PV-M3")
            entries = handlePairResponse(resp, "PV-M4")
                ?: throw PairingFailed("pair-verify (M4)", "rejected (HTTP ${resp.status})")
            val state = Tlv8.first(entries, Tlv8.STATE)?.firstOrNull()?.toInt()?.and(0xFF)
            if (state != 4) {
                throw PairingFailed("pair-verify (M4)", "unexpected state $state")
            }
            ProtocolLog.log("[$TAG] pair-verify: established — deriving control keys from the verify secret")
            val (writeKey, readKey) = HapSession.controlKeys(shared)
            return finishWithChannel(socket, input, output, writeKey, readKey, shared)
        } catch (e: Exception) {
            try { socket.close() } catch (_: Exception) {}
            throw e
        }
    }

    private fun decodeTlv(body: ByteArray): List<Pair<Int, ByteArray>>? =
        runCatching { Tlv8.decode(body) }.getOrNull()

    private fun m1Body(transient: Boolean = true): ByteArray {
        val tlvs = mutableListOf<Pair<Int, ByteArray>>(
            Tlv8.METHOD to byteArrayOf(0x00),
            Tlv8.STATE to byteArrayOf(0x01),
        )
        if (transient) {
            tlvs.add(Tlv8.FLAGS to byteArrayOf(Tlv8.FLAG_TRANSIENT_PAIRING.toByte()))
        }
        ProtocolLog.log("[$TAG] M1 flags: " + if (transient) "transient" else "normal/password")
        return Tlv8.encode(tlvs)
    }

    private data class HttpResp(
        val statusLine: String,
        val status: Int,
        val body: ByteArray,
        val headers: Map<String, String> = emptyMap(),
    )

    private fun postPairSetup(
        host: String,
        input: java.io.InputStream,
        output: java.io.OutputStream,
        body: ByteArray,
        label: String,
        hkp: Int = 4,
        password: String = "",
    ): HttpResp {
        val resp = postRaw(host, input, output, "POST /pair-setup HTTP/1.1", body, hkp,
            password)
        ProtocolLog.log(
            "[$TAG] $label -> ${resp.statusLine} (body ${resp.body.size}B) " +
                "TLV[${Tlv8.summary(runCatching { Tlv8.decode(resp.body) }.getOrElse { emptyList() })}]",
        )
        return resp
    }

    private fun postPairVerify(
        host: String,
        input: java.io.InputStream,
        output: java.io.OutputStream,
        body: ByteArray,
        label: String,
        password: String = "",
    ): HttpResp {
        val resp = postRaw(host, input, output, "POST /pair-verify HTTP/1.1", body, hkp = 3,
            password = password)
        ProtocolLog.log(
            "[$TAG] $label -> ${resp.statusLine} (body ${resp.body.size}B) " +
                "TLV[${Tlv8.summary(runCatching { Tlv8.decode(resp.body) }.getOrElse { emptyList() })}]",
        )
        return resp
    }

    private fun postRaw(
        host: String,
        input: java.io.InputStream,
        output: java.io.OutputStream,
        requestLine: String,
        body: ByteArray,
        hkp: Int = 4,
        password: String = "",
    ): HttpResp {
        var resp = sendRaw(host, input, output, requestLine, body, hkp, null)
        if (resp.status == 401 && password.isNotEmpty()) {
            val challenge = resp.headers["www-authenticate"]
            val auth = challenge?.let { HttpAuth.build(requestLine, it, password) }
            if (auth != null) {
                ProtocolLog.log("[$TAG] $requestLine -> 401, retry with auth")
                try {
                    resp = sendRaw(host, input, output, requestLine, body, hkp, auth)
                } catch (e: Exception) {
                    throw PasswordRequired(
                        "auth retry ($requestLine)",
                        e.message ?: "receiver rejected the password",
                    )
                }
            }
        }
        return resp
    }

    private fun sendRaw(
        host: String,
        input: java.io.InputStream,
        output: java.io.OutputStream,
        requestLine: String,
        body: ByteArray,
        hkp: Int,
        authorization: String?,
    ): HttpResp {
        val sb = StringBuilder()
        sb.append(requestLine).append("\r\n")
        sb.append("Host: ").append(host).append("\r\n")
        sb.append("User-Agent: AirPlay/550.10\r\n")
        sb.append("X-Apple-HKP: ").append(hkp).append("\r\n")
        sb.append("Content-Type: application/octet-stream\r\n")
        sb.append("Content-Length: ").append(body.size).append("\r\n")
        sb.append("Connection: keep-alive\r\n")
        if (authorization != null) {
            sb.append("Authorization: ").append(authorization).append("\r\n")
        }
        sb.append("\r\n")
        output.write(sb.toString().toByteArray(Charsets.UTF_8))
        output.write(body)
        output.flush()
        return readHttpResponse(input)
    }

    private fun readHttpResponse(input: java.io.InputStream): HttpResp {
        val headBuf = ByteArrayOutputStream()
        val window = ByteArray(4)
        var filled = 0
        while (true) {
            val b = input.read()
            if (b < 0) throw java.io.EOFException("connection closed reading response head")
            headBuf.write(b)
            window[filled % 4] = b.toByte()
            filled++
            if (filled >= 4 &&
                window[(filled - 4) % 4] == '\r'.code.toByte() &&
                window[(filled - 3) % 4] == '\n'.code.toByte() &&
                window[(filled - 2) % 4] == '\r'.code.toByte() &&
                window[(filled - 1) % 4] == '\n'.code.toByte()
            ) {
                break
            }
            if (headBuf.size() > 65536) throw java.io.IOException("response head too large")
        }
        val head = String(headBuf.toByteArray(), Charsets.UTF_8)
        val lines = head.split("\r\n")
        val statusLine = lines.firstOrNull() ?: ""
        val status = statusLine.split(" ").getOrNull(1)?.toIntOrNull() ?: -1
        var contentLength = -1
        val headers = LinkedHashMap<String, String>()
        for (ln in lines.drop(1)) {
            val i = ln.indexOf(':')
            if (i <= 0) {
                continue
            }
            val key = ln.substring(0, i).trim().lowercase()
            val value = ln.substring(i + 1).trim()
            headers[key] = value
            if (key == "content-length") {
                contentLength = value.toIntOrNull() ?: -1
            }
        }
        if (contentLength < 0) {
            if (status == 401 || status == 204) {
                contentLength = 0
            } else {
                throw java.io.IOException("no Content-Length in response ($statusLine)")
            }
        }
        val body = ByteArray(contentLength)
        var off = 0
        while (off < contentLength) {
            val r = input.read(body, off, contentLength - off)
            if (r < 0) throw java.io.EOFException("connection closed reading response body")
            off += r
        }
        return HttpResp(statusLine, status, body, headers)
    }

    private fun handlePairResponse(resp: HttpResp, label: String): List<Pair<Int, ByteArray>>? {
        if (resp.status == 401) {
            throw PasswordRequired(label, "receiver requires an AirPlay password (401)")
        }
        if (resp.status != 200) {
            ProtocolLog.log("[$TAG] $label: HTTP ${resp.status} — rejected")
            return null
        }
        val entries = runCatching { Tlv8.decode(resp.body) }.getOrElse {
            ProtocolLog.log("[$TAG] $label: body is not TLV8 (${it.message})")
            return null
        }
        val err = Tlv8.first(entries, Tlv8.ERROR)
        if (err != null && err.isNotEmpty()) {
            val code = err[0].toInt() and 0xFF
            ProtocolLog.log("[$TAG] $label: TLV error ${Tlv8.errorName(code)}")
            when (code) {
                0x02 -> throw PasswordRequired(
                    label,
                    "receiver rejected the pairing password (SRP authentication)",
                )
                0x03 -> {
                    val delayBytes = Tlv8.first(entries, Tlv8.RETRY_DELAY)
                    var delay = 60
                    if (delayBytes != null && delayBytes.isNotEmpty() && delayBytes.size <= 4) {
                        var value = 0L
                        for (i in delayBytes.indices) {
                            value = value or ((delayBytes[i].toLong() and 0xFFL) shl (8 * i))
                        }
                        if (value in 1L..86400L) delay = value.toInt()
                    }
                    throw PairingBackoff(
                        label,
                        "receiver is rate-limiting pairing; retry after ${delay}s",
                        delay,
                    )
                }
            }
            return null
        }
        val state = Tlv8.first(entries, Tlv8.STATE)?.firstOrNull()?.toInt()?.and(0xFF)
        if (state == null) {
            ProtocolLog.log("[$TAG] $label: no state TLV")
            return null
        }
        ProtocolLog.log("[$TAG] $label: state=$state")
        return entries
    }
}
