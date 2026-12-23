import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  backfillSongSpecFromDecoded,
  formatSpecLabel,
  has360RaEvidence,
  is360RaCodec,
  isGenericQualityTag,
  ra360BadgeLabel,
  resolveDisplayAudioSpec,
} from '@/services/playback/hiResBadge';

const read = (path: string) => readFileSync(path, 'utf8');

/**
 * MPEG-H / 360RA identification: only mha1/mhm1 evidence (scanner flag,
 * scanner codec label, or decoded-stream codec) earns the 360RA badge.
 * Plain AAC/ALAC in the same .m4a container is never upgraded.
 */
describe('360RA (MPEG-H) badge policy', () => {
  it('recognizes MPEG-H codec labels only', () => {
    expect(is360RaCodec('360RA')).toBe(true);
    expect(is360RaCodec('mha1')).toBe(true);
    expect(is360RaCodec('MHM1')).toBe(true);
    expect(is360RaCodec('AAC')).toBe(false);
    expect(is360RaCodec('ALAC')).toBe(false);
    expect(is360RaCodec('M4A')).toBe(false);
    expect(is360RaCodec(null)).toBe(false);
    expect(is360RaCodec(undefined)).toBe(false);
  });

  it('badge needs scanner flag or codec evidence', () => {
    expect(ra360BadgeLabel({ is360Ra: true })).toBe('360RA');
    expect(ra360BadgeLabel({ codec: '360RA' })).toBe('360RA');
    expect(ra360BadgeLabel(null, { codec: '360RA', sampleRate: 48000 })).toBe('360RA');
    expect(ra360BadgeLabel(null, { is360Ra: true })).toBe('360RA');
    expect(ra360BadgeLabel({ codec: 'AAC' }, { codec: 'AAC' })).toBeNull();
    expect(ra360BadgeLabel({ isDolbyAtmos: true }, { codec: 'EAC3-JOC' })).toBeNull();
    expect(ra360BadgeLabel(null, null)).toBeNull();
    expect(has360RaEvidence({ codec: 'ALAC', is360Ra: false })).toBe(false);
  });

  it('spec label and generic-tag replacement cover 360RA', () => {
    expect(formatSpecLabel({ codec: '360RA', bitrateKbps: 512, sampleRate: 48000 })).toBe(
      'MPEG-H 512 kbps 48 kHz',
    );
    expect(isGenericQualityTag('MPEG-H 512 kbps 48 kHz')).toBe(true);
  });

  it('display spec and backfill carry 360RA evidence', () => {
    const spec = resolveDisplayAudioSpec(
      { codec: '360RA', sampleRate: 48000 },
      { codec: '360RA', sampleRate: 48000 },
      { isLocal: true },
    );
    expect(spec?.codec).toBe('360RA');
    expect(spec?.is360Ra).toBe(true);

    const song: { codec?: string; is360Ra?: boolean } = {};
    expect(backfillSongSpecFromDecoded(song, { codec: '360RA' })).toBe(true);
    expect(song.codec).toBe('360RA');
    expect(song.is360Ra).toBe(true);
  });

  it('native wiring: renderer added explicitly, platform codecs hidden', () => {
    const service = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt',
    );
    // Media3 1.5.1 does not reflectively load MpeghAudioRenderer.
    expect(service).toContain('MpeghAudioRenderer(eventHandler, eventListener, audioSink)');
    expect(service).toContain('MimeTypes.AUDIO_MPEGH_MHA1');
    const adaptation = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/DecoderAdaptation.kt',
    );
    expect(adaptation).toContain('"audio/mha1"');
    expect(adaptation).toContain('"audio/mhm1"');
    const parser = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt',
    );
    expect(parser).toContain('"mha1", "mhm1"');
  });
});
