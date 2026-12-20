package com.xhd2005.puretone.player

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * AirPlay 裝置發現（迷音 Mein 1.0.8 骨架，自行實作，未使用第三方程式碼）。
 *
 * 以 Android NsdManager（mDNS/Bonjour）搜尋同一 Wi-Fi 內的
 * `_airplay._tcp` 與 `_raop._tcp` 服務，解析 TXT record 的
 * model / deviceid，判讀 HomePod / Apple TV / Mac / 其他 AirPlay 裝置。
 * 僅在使用者主動點選搜尋時呼叫，不做背景常駐掃描。
 *
 * 注意：本檔案只做「發現」。AirPlay 2 音訊投送（HAP 配對、加密 RTSP、
 * RAOP RTP/ALAC 串流）尚未實作，呼叫端必須如實標示開發中。
 * 後續整合 XiangTou（Apache-2.0）時保留其 NOTICE，見 THIRD_PARTY_NOTICES.md。
 */
class AirPlayDiscovery(private val appContext: Context) {

    data class Device(
        val id: String,
        val name: String,
        val kind: String,
        val host: String,
        val port: Int,
        val model: String,
        val supportsRaop: Boolean,
    )

    private data class RawService(val info: NsdServiceInfo, val isRaop: Boolean)

    /** 同步搜尋約 [timeoutMs] 毫秒，須在背景執行緒呼叫。 */
    fun discover(timeoutMs: Long = 4000L): List<Device> {
        val nsd = appContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
            ?: return emptyList()
        val wifi = appContext.applicationContext
            .getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = wifi?.createMulticastLock("mein-airplay-discovery")?.apply {
            setReferenceCounted(false)
            runCatching { acquire() }
        }
        val found = ConcurrentHashMap<String, RawService>()
        val listeners = SERVICE_TYPES.map { (type, isRaop) ->
            val listener = object : NsdManager.DiscoveryListener {
                override fun onDiscoveryStarted(serviceType: String) {}
                override fun onDiscoveryStopped(serviceType: String) {}
                override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
                override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
                override fun onServiceLost(serviceInfo: NsdServiceInfo) {}
                override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                    val key = "${serviceInfo.serviceType}|${serviceInfo.serviceName}"
                    found[key] = RawService(serviceInfo, isRaop)
                }
            }
            runCatching {
                nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
            }
            listener
        }
        try {
            Thread.sleep(timeoutMs.coerceIn(1000L, 10000L))
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        } finally {
            listeners.forEach { runCatching { nsd.stopServiceDiscovery(it) } }
        }

        val byId = LinkedHashMap<String, Device>()
        for (raw in found.values) {
            val resolved = resolve(nsd, raw.info) ?: continue
            val host = resolved.host?.hostAddress?.substringBefore('%') ?: continue
            val port = resolved.port
            if (port <= 0) continue
            val attrs = resolved.attributes ?: emptyMap()
            val model = attrs["model"]?.toString(Charsets.UTF_8)?.trim().orEmpty()
            val deviceId = attrs["deviceid"]?.toString(Charsets.UTF_8)?.trim().orEmpty()
            val name = displayName(resolved.serviceName, raw.isRaop)
            if (name.isBlank()) continue
            val id = deviceId.ifBlank { "$host:$port" }
            val device = Device(
                id = id,
                name = name,
                kind = classify(model, name),
                host = host,
                port = port,
                model = model,
                supportsRaop = raw.isRaop,
            )
            val prev = byId[id.lowercase()]
            byId[id.lowercase()] = if (prev == null) {
                device
            } else {
                prev.copy(
                    model = prev.model.ifBlank { device.model },
                    kind = if (prev.kind != "airplay") prev.kind else device.kind,
                    supportsRaop = prev.supportsRaop || device.supportsRaop,
                )
            }
        }
        runCatching { if (lock?.isHeld == true) lock.release() }
        return byId.values.sortedBy { it.name.lowercase() }
    }

    private fun resolve(nsd: NsdManager, info: NsdServiceInfo): NsdServiceInfo? {
        repeat(3) {
            val latch = CountDownLatch(1)
            var result: NsdServiceInfo? = null
            var alreadyActive = false
            @Suppress("DEPRECATION")
            nsd.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    alreadyActive = errorCode == NsdManager.FAILURE_ALREADY_ACTIVE
                    latch.countDown()
                }

                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                    result = serviceInfo
                    latch.countDown()
                }
            })
            latch.await(2, TimeUnit.SECONDS)
            result?.let { return it }
            if (!alreadyActive) return null
            Thread.sleep(150)
        }
        return null
    }

    companion object {
        private val SERVICE_TYPES = listOf(
            "_airplay._tcp" to false,
            "_raop._tcp" to true,
        )

        /** RAOP 服務名格式為「MAC位址@裝置名」，顯示時去掉 MAC 前綴。 */
        fun displayName(serviceName: String?, isRaop: Boolean): String {
            val raw = serviceName?.trim().orEmpty()
            if (!isRaop) return raw
            val at = raw.indexOf('@')
            return if (at in 1..17) raw.substring(at + 1).trim().ifBlank { raw } else raw
        }

        fun classify(model: String, name: String): String {
            val m = model.trim()
            val n = name.trim()
            return when {
                m.startsWith("AudioAccessory", true) || n.contains("homepod", true) -> "homepod"
                m.startsWith("AppleTV", true) || n.contains("apple tv", true) -> "apple-tv"
                MAC_MODEL_PREFIXES.any { m.startsWith(it, true) } ||
                    MAC_NAME_HINTS.any { n.contains(it, true) } -> "mac"
                else -> "airplay"
            }
        }

        private val MAC_MODEL_PREFIXES = listOf(
            "MacBook", "Macmini", "iMac", "MacPro", "Mac,", "Mac1", "Mac2", "Mac3",
        )
        private val MAC_NAME_HINTS = listOf("macbook", "imac", "mac mini", "mac pro")
    }
}
