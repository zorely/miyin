package com.shengqiong.glow.airplay

import java.nio.ByteBuffer
import java.nio.ByteOrder

object MrpVolume {

    data class Update(
        val volume01: Float? = null,
        val available: Boolean? = null,
        val capability: Int? = null,
        val deviceUid: String? = null,
    )

    fun parseBody(body: ByteArray): Update? {
        if (body.size >= 8 &&
            body.copyOfRange(0, 8).toString(Charsets.US_ASCII) == "bplist00") {
            val root = try {
                BplistReader.read(body) as? BplistReader.Val.Dict
            } catch (_: Exception) {
                null
            } ?: return null
            return parseEnvelope(root)
        }
        return parseMessage(body)
    }

    fun parseEnvelope(root: BplistReader.Val.Dict): Update? {
        val payload = root.dict("params")?.bytes("data")
            ?: root.bytes("data")
            ?: return null
        return parseMessage(payload)
    }

    fun parseMessage(payload: ByteArray): Update? {
        if (payload.size < 2) return null
        val message = ProtoReader.read(payload)
        return when (message.varint(1)) {
            TYPE_VOLUME_DID_CHANGE -> {
                val inner = ProtoReader.read(message.bytes(56) ?: return null)
                Update(
                    volume01 = inner.float(1),
                    deviceUid = inner.string(3)?.takeIf { it.isNotBlank() },
                )
            }
            TYPE_GET_VOLUME_RESULT -> {
                val inner = ProtoReader.read(message.bytes(54) ?: return null)
                Update(volume01 = inner.float(1))
            }
            TYPE_VOLUME_AVAILABILITY -> {
                val inner = ProtoReader.read(message.bytes(22) ?: return null)
                Update(
                    available = inner.bool(1),
                    capability = inner.varint(2)?.toInt(),
                )
            }
            TYPE_VOLUME_CAPABILITIES_CHANGED -> {
                val inner = ProtoReader.read(message.bytes(68) ?: return null)
                val caps = ProtoReader.read(inner.bytes(1) ?: return null)
                Update(
                    available = caps.bool(1),
                    capability = caps.varint(2)?.toInt(),
                    deviceUid = inner.string(4)?.takeIf { it.isNotBlank() },
                )
            }
            TYPE_DEVICE_INFO -> {
                val inner = ProtoReader.read(message.bytes(20) ?: return null)
                Update(
                    deviceUid = (inner.string(19) ?: inner.string(35))
                        ?.takeIf { it.isNotBlank() },
                )
            }
            else -> null
        }
    }

    private const val TYPE_DEVICE_INFO = 15L
    private const val TYPE_VOLUME_AVAILABILITY = 17L
    private const val TYPE_GET_VOLUME_RESULT = 50L
    private const val TYPE_VOLUME_DID_CHANGE = 52L
    private const val TYPE_VOLUME_CAPABILITIES_CHANGED = 64L

    private sealed interface Field {
        data class Varint(val value: Long) : Field
        data class Fixed32(val bits: Int) : Field
        data class Fixed64(val bits: Long) : Field
        data class Bytes(val value: ByteArray) : Field
    }

    private class ProtoReader private constructor(
        private val fields: Map<Int, List<Field>>,
    ) {
        fun varint(field: Int): Long? =
            (fields[field]?.lastOrNull() as? Field.Varint)?.value

        fun bool(field: Int): Boolean? = varint(field)?.let { it != 0L }

        fun float(field: Int): Float? =
            (fields[field]?.lastOrNull() as? Field.Fixed32)?.let {
                Float.fromBits(it.bits)
            }

        fun bytes(field: Int): ByteArray? =
            (fields[field]?.lastOrNull() as? Field.Bytes)?.value

        fun string(field: Int): String? =
            bytes(field)?.toString(Charsets.UTF_8)

        companion object {
            fun read(data: ByteArray): ProtoReader {
                val fields = LinkedHashMap<Int, MutableList<Field>>()
                var pos = 0
                fun put(field: Int, value: Field) {
                    fields.getOrPut(field) { ArrayList() }.add(value)
                }
                while (pos < data.size) {
                    val tag = readVarint(data, pos) ?: break
                    pos = tag.second
                    if (tag.first == 0L) break
                    val field = (tag.first ushr 3).toInt()
                    if (field <= 0) break
                    when ((tag.first and 7L).toInt()) {
                        0 -> {
                            val v = readVarint(data, pos) ?: break
                            pos = v.second
                            put(field, Field.Varint(v.first))
                        }
                        1 -> {
                            if (pos + 8 > data.size) break
                            val bits = ByteBuffer.wrap(data, pos, 8)
                                .order(ByteOrder.LITTLE_ENDIAN).long
                            pos += 8
                            put(field, Field.Fixed64(bits))
                        }
                        2 -> {
                            val len = readVarint(data, pos) ?: break
                            pos = len.second
                            val size = len.first.toInt()
                            if (size < 0 || pos + size > data.size) break
                            val value = data.copyOfRange(pos, pos + size)
                            pos += size
                            put(field, Field.Bytes(value))
                        }
                        5 -> {
                            if (pos + 4 > data.size) break
                            val bits = ByteBuffer.wrap(data, pos, 4)
                                .order(ByteOrder.LITTLE_ENDIAN).int
                            pos += 4
                            put(field, Field.Fixed32(bits))
                        }
                        3, 4 -> break
                        else -> break
                    }
                }
                return ProtoReader(fields)
            }

            private fun readVarint(data: ByteArray, start: Int): Pair<Long, Int>? {
                var value = 0L
                var shift = 0
                var pos = start
                while (pos < data.size && shift < 64) {
                    val b = data[pos].toInt() and 0xFF
                    value = value or ((b and 0x7F).toLong() shl shift)
                    pos++
                    if (b and 0x80 == 0) return value to pos
                    shift += 7
                }
                return null
            }
        }
    }
}
