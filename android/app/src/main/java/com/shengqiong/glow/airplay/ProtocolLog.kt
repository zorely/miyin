package com.shengqiong.glow.airplay

import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale

object ProtocolLog {
    private const val MAX_LINES = 1200
    private val lines = ArrayDeque<String>()
    private val lock = Any()
    private val time = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)

    @JvmStatic
    var sink: java.util.function.Consumer<String>? = null

    @JvmStatic
    var enabled: Boolean = false

    @JvmStatic
    fun log(msg: String) {
        if (!enabled && sink == null) {
            return
        }
        val line = synchronized(time) { time.format(Date()) } + " " + msg
        synchronized(lock) {
            lines.addLast(line)
            while (lines.size > MAX_LINES) {
                lines.removeFirst()
            }
        }
        android.util.Log.i("XiangTouAirPlay", line)
        sink?.accept(line)
    }

    @JvmStatic
    fun dump(): String {
        val sb = StringBuilder()
        synchronized(lock) {
            for (line in lines) {
                sb.append(line).append('\n')
            }
        }
        return sb.toString()
    }

    @JvmStatic
    fun clear() {
        synchronized(lock) {
            lines.clear()
        }
    }
}
