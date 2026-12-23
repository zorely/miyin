package com.xhd2005.puretone

import com.xhd2005.puretone.player.DecoderAdaptation
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Soft/hard decoder adaptation policy: ALAC/AC-3/E-AC-3 always software
 * (platform decoders absent/broken on many devices — the v2.1 real-device
 * ALAC failure), FLAC software for true 24-bit float output (platform
 * decoders commonly truncate 24-bit FLAC to 16-bit PCM), other common
 * formats hardware first, runtime hardware failure flips a mime to
 * software for the in-place retry.
 */
class DecoderAdaptationTest {

    @Test
    fun alacAndDolbyAlwaysSoftware() {
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("audio/alac"))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("audio/ac3"))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("audio/eac3"))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("audio/eac3-joc"))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("AUDIO/ALAC"))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode("audio/flac"))
    }

    @Test
    fun commonFormatsStayHardwareFirst() {
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode("audio/mp4a-latm"))
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode("audio/mpeg"))
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode(null))
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode(""))
    }

    @Test
    fun mpeghMimesIdentifiedForSoftwareRenderer() {
        // 360RA: FFmpeg cannot decode MPEG-H, so mha1/mhm1 are not in the
        // FFmpeg-gated always-software set; the selector hides platform
        // codecs for them when the vendored mpeghdec is loadable instead.
        assertTrue(DecoderAdaptation.isMpeghMime("audio/mha1"))
        assertTrue(DecoderAdaptation.isMpeghMime("audio/mhm1"))
        assertTrue(DecoderAdaptation.isMpeghMime("AUDIO/MHA1"))
        assertFalse(DecoderAdaptation.isMpeghMime("audio/mp4a-latm"))
        assertFalse(DecoderAdaptation.isMpeghMime(null))
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode("audio/mha1"))
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode("audio/mhm1"))
    }

    @Test
    fun runtimeHardwareFailureFlipsToSoftwareOnce() {
        val mime = "audio/x-test-runtime-failure"
        assertFalse(DecoderAdaptation.shouldForceSoftwareDecode(mime))
        assertTrue(DecoderAdaptation.markHardDecodeFailed(mime))
        assertTrue(DecoderAdaptation.shouldForceSoftwareDecode(mime))
        // Second mark is a no-op: retrying again would loop.
        assertFalse(DecoderAdaptation.markHardDecodeFailed(mime))
        // Already-software mimes never report a fresh flip.
        assertFalse(DecoderAdaptation.markHardDecodeFailed("audio/alac"))
    }
}
