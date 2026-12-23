package com.xhd2005.puretone

import android.content.Context
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * 上次閃退紀錄（1.0.32）：原生未捕獲例外寫入 filesDir/crash/last-crash.txt，
 * JS error 經 EchoSystemPlugin 追加同一檔案。設定頁「上次閃退」讀取顯示，
 * 供真機閃退後回報根因；寫檔失敗不影響原閃退流程（仍交給系統處理）。
 * 注意：原生 SIGSEGV（如 JNI 解碼器）無法由 UncaughtExceptionHandler 捕捉，
 * 此紀錄只涵蓋 Java/Kotlin 例外與 JS error。
 */
object CrashLog {
    @Volatile
    private var installed = false

    private fun crashFile(context: Context): File =
        File(File(context.filesDir, "crash").apply { mkdirs() }, "last-crash.txt")

    /** 安裝未捕獲例外處理器（冪等）；寫檔後交回原處理器，不吞閃退。 */
    fun install(context: Context) {
        if (installed) return
        installed = true
        val appContext = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { write(appContext, "native", thread.name, error) }
            if (previous != null) previous.uncaughtException(thread, error)
            else {
                android.os.Process.killProcess(android.os.Process.myPid())
                kotlin.system.exitProcess(10)
            }
        }
    }

    private fun stamp(): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.TAIWAN).format(Date())

    fun write(context: Context, source: String, threadName: String, error: Throwable) {
        val sw = StringWriter()
        error.printStackTrace(PrintWriter(sw))
        crashFile(context).writeText(
            "[${stamp()}] source=$source thread=$threadName\n$sw",
        )
    }

    /** JS error 追加紀錄（截斷避免無限膨脹）。 */
    fun appendJsError(context: Context, message: String) {
        runCatching {
            val file = crashFile(context)
            val entry = "[${stamp()}] source=js\n${message.take(8000)}\n"
            val existing = if (file.exists()) file.readText() else ""
            file.writeText((existing + entry).takeLast(64_000))
        }
    }

    fun read(context: Context): String =
        runCatching { crashFile(context).takeIf { it.exists() }?.readText() ?: "" }
            .getOrDefault("")

    fun clear(context: Context) {
        runCatching { crashFile(context).delete() }
    }
}
