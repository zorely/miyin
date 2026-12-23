# Vendored MPEG-H (360RA) decoder — provenance & licenses

Software decoding of MPEG-H 3D Audio (Sony 360 Reality Audio files carry
`mha1`/`mhm1` sample entries) to PCM, feeding the app's existing
AudioSink/DSP/DAC path. No closed-source SDK is used.

## Components

| Component | Source | Version | License |
| --- | --- | --- | --- |
| Media3 `decoder_mpegh` Java + JNI glue (`src/main/java`, `src/main/jni/mpegh_jni.cpp`, `proguard-rules.txt`, `README.md`) | https://github.com/androidx/media `libraries/decoder_mpegh` | tag `1.6.1` (`839c4a90f2ab36e48be73e1b5e907f3283dce72e`) | Apache-2.0 — full text in `LICENSE` (this directory) |
| Fraunhofer MPEG-H decoder (`src/main/jni/libmpegh`) | https://github.com/Fraunhofer-IIS/mpeghdec | tag `r2.0.0` (`4555490b82ff4cdb965c9501a96d1c248804fcb6`), `demo/` and `doc/` omitted | Fraunhofer FDK MPEG-H Software License — `src/main/jni/libmpegh/LICENSE.txt` |
| ilo (`src/main/jni/ilo`) | https://github.com/Fraunhofer-IIS/ilo | tag `r1.0.0` (`41ae4f7915df91525652fddd0d3fbb7f490067ac`) | Fraunhofer FDK MPEG-H Software License — `src/main/jni/ilo/LICENSE.txt` |
| mmtisobmff (`src/main/jni/mmtisobmff`) | https://github.com/Fraunhofer-IIS/mmtisobmff | tag `r1.0.0` (`ec5842a885c4e9a9df7905b783bf2264a392af94`) | Fraunhofer FDK MPEG-H Software License — `src/main/jni/mmtisobmff/LICENSE.txt` |

Note on the Fraunhofer license: redistribution in source/binary form is
permitted with the license text retained (done above) and complete source
made available to binary recipients (this repository). Patent licenses for
commercial products/services are a separate matter per that license text.

## Why Media3 1.6.1 sources against a 1.5.1 app

`decoder_mpegh` does not exist in the Media3 `1.5.1` tag (the version this
app depends on); it first shipped in 1.6.x. The vendored sources only use
APIs already present in 1.5.1 (`MimeTypes.AUDIO_MPEGH_MHA1/MHM1`, the MP4
extractor's `mha1`/`mhm1` handling, `SimpleDecoder`, `DecoderAudioRenderer`),
and this module compiles against the published 1.5.1 artifacts. One
consequence: 1.5.1's `DefaultRenderersFactory` does not reflectively load
`MpeghAudioRenderer`, so `EchoPlaybackService` adds it explicitly in its
`buildAudioRenderers` override.

## Local modifications

- `build.gradle` — rewritten for this project (upstream's
  `common_library_config.gradle` / project dependencies replaced with this
  repo's SDK/NDK pins and Maven Media3 1.5.1 artifacts).
- `src/main/jni/CMakeLists.txt` — upstream file plus
  `FETCHCONTENT_SOURCE_DIR_ILO` / `FETCHCONTENT_SOURCE_DIR_MMTISOBMFF`
  pointing at the vendored copies, so builds need no network clone
  (upstream mpeghdec FetchContent-clones ilo/mmtisobmff; mmtisobmff in turn
  declares ilo over SSH).
- Everything else is byte-identical upstream.
