package com.shengqiong.glow;

public final class AudioBuffer {

    private final short[] buf;
    private int writePos;
    private int readPos;
    private int count;
    private int delayFrames;
    private int pendingSilenceFrames;

    public AudioBuffer(int capacitySamples) {

        int cap = Math.max(capacitySamples, 4096) - 1;
        cap |= cap >>> 1;
        cap |= cap >>> 2;
        cap |= cap >>> 4;
        cap |= cap >>> 8;
        cap |= cap >>> 16;
        buf = new short[Math.max(cap + 1, 4096)];
    }

    public synchronized void write(short[] src, int samples) {
        if (samples <= 0) {
            return;
        }
        if (samples > buf.length) {
            samples = buf.length & ~1;
        }

        int overflow = count + samples - buf.length;
        if (overflow > 0) {
            readPos = (readPos + overflow) & (buf.length - 1);
            count -= overflow;
        }
        int pos = writePos;
        int remaining = samples;
        int srcPos = 0;
        while (remaining > 0) {
            int chunk = Math.min(remaining, buf.length - pos);
            System.arraycopy(src, srcPos, buf, pos, chunk);
            pos = (pos + chunk) & (buf.length - 1);
            srcPos += chunk;
            remaining -= chunk;
        }
        writePos = pos;
        count += samples;
    }

    public synchronized int read(short[] dst, int frames) {
        int need = frames * 2;
        int silenceFrames = Math.min(frames, pendingSilenceFrames);
        int silenceSamples = silenceFrames * 2;
        if (silenceSamples > 0) {
            java.util.Arrays.fill(dst, 0, silenceSamples, (short) 0);
            pendingSilenceFrames -= silenceFrames;
        }
        int audioFrames = frames - silenceFrames;
        int audioNeed = audioFrames * 2;
        int take = Math.min(audioNeed, count);
        if (take < audioNeed) {
            java.util.Arrays.fill(dst, silenceSamples + take, need, (short) 0);
        }
        int pos = readPos;
        int remaining = take;
        int dstPos = silenceSamples;
        while (remaining > 0) {
            int chunk = Math.min(remaining, buf.length - pos);
            System.arraycopy(buf, pos, dst, dstPos, chunk);
            pos = (pos + chunk) & (buf.length - 1);
            dstPos += chunk;
            remaining -= chunk;
        }
        readPos = pos;
        count -= take;
        return silenceFrames + take / 2;
    }

    public synchronized void resetWithSilence(int frames) {
        writePos = 0;
        readPos = 0;
        count = 0;
        delayFrames = Math.max(0, Math.min(frames, buf.length / 2));

        pendingSilenceFrames = delayFrames;
    }

    public synchronized void setDelayFrames(int frames) {
        int target = Math.max(0, Math.min(frames, buf.length / 2));
        int delta = target - delayFrames;
        if (delta > 0) {
            pendingSilenceFrames += delta;
        } else if (delta < 0) {
            int reduce = -delta;
            int cancel = Math.min(reduce, pendingSilenceFrames);
            pendingSilenceFrames -= cancel;
            reduce -= cancel;
            if (reduce > 0) {
                int drop = Math.min(reduce, count / 2);
                readPos = (readPos + drop * 2) & (buf.length - 1);
                count -= drop * 2;
            }
        }
        delayFrames = target;
    }

    public synchronized int bufferedFrames() {
        return count / 2 + pendingSilenceFrames;
    }

    public synchronized int dropOldestFrames(int frames) {
        if (frames <= 0) {
            return 0;
        }
        int samples = Math.min(frames * 2, count);
        samples &= ~1;
        if (samples <= 0) {
            return 0;
        }
        readPos = (readPos + samples) & (buf.length - 1);
        count -= samples;
        return samples / 2;
    }

    public synchronized int audioFrames() {
        return count / 2;
    }

    public synchronized int pendingSilenceFrames() {
        return pendingSilenceFrames;
    }

    public synchronized void clear() {
        writePos = 0;
        readPos = 0;
        count = 0;
        delayFrames = 0;
        pendingSilenceFrames = 0;
    }
}
