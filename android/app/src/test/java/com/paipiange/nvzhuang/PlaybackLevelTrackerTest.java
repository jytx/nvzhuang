package com.paipiange.nvzhuang;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class PlaybackLevelTrackerTest {
    @Test
    public void followsPlaybackHeadInsteadOfQueuedAudio() {
        PlaybackLevelTracker tracker = new PlaybackLevelTracker();
        tracker.enqueue(pcm(PlaybackLevelTracker.WINDOW_FRAMES, 16384));
        tracker.enqueue(pcm(PlaybackLevelTracker.WINDOW_FRAMES, 8192));
        assertFalse(tracker.levelAt(0, 0).active);

        PlaybackLevelTracker.Level first = tracker.levelAt(0, PlaybackLevelTracker.WINDOW_FRAMES);
        assertTrue(first.active);
        assertEquals(0.5, first.rms, 0.0001);
        assertEquals(0.5, first.peak, 0.0001);

        PlaybackLevelTracker.Level second = tracker.levelAt(
                PlaybackLevelTracker.WINDOW_FRAMES,
                PlaybackLevelTracker.WINDOW_FRAMES * 2L);
        assertTrue(second.active);
        assertEquals(0.25, second.rms, 0.0001);
        assertEquals(0.25, second.peak, 0.0001);

        assertFalse(tracker.levelAt(
                PlaybackLevelTracker.WINDOW_FRAMES * 2L,
                PlaybackLevelTracker.WINDOW_FRAMES * 2L).active);
    }

    @Test
    public void splitsLargeChunksIntoBoundedTwentyFiveMillisecondWindows() {
        PlaybackLevelTracker tracker = new PlaybackLevelTracker();
        byte[] pcm = new byte[(PlaybackLevelTracker.WINDOW_FRAMES + 1) * 2];
        putSample(pcm, 0, 32767);
        putSample(pcm, PlaybackLevelTracker.WINDOW_FRAMES, 4096);
        tracker.enqueue(pcm);

        long writtenFrames = PlaybackLevelTracker.WINDOW_FRAMES + 1L;
        PlaybackLevelTracker.Level first = tracker.levelAt(0, writtenFrames);
        PlaybackLevelTracker.Level tail = tracker.levelAt(PlaybackLevelTracker.WINDOW_FRAMES, writtenFrames);
        assertTrue(first.active);
        assertEquals(32767 / 32768.0, first.peak, 0.0001);
        assertTrue(tail.active);
        assertEquals(0.125, tail.rms, 0.0001);
    }

    @Test
    public void clearsQueuedEnvelopesOnInterruption() {
        PlaybackLevelTracker tracker = new PlaybackLevelTracker();
        tracker.enqueue(pcm(120, 16384));
        assertTrue(tracker.levelAt(0, 120).active);
        tracker.clear();
        assertFalse(tracker.levelAt(0, 120).active);
    }

    @Test
    public void restartsFramePositionsAfterClear() {
        PlaybackLevelTracker tracker = new PlaybackLevelTracker();
        tracker.enqueue(pcm(120, 16384));
        tracker.clear();
        tracker.enqueue(pcm(120, 8192));

        PlaybackLevelTracker.Level restarted = tracker.levelAt(0, 120);
        assertTrue(restarted.active);
        assertEquals(0.25, restarted.rms, 0.0001);
    }

    @Test
    public void preservesBriefAttacksAcrossAThrottledEmissionWindow() {
        PlaybackLevelTracker.LevelAccumulator accumulator = new PlaybackLevelTracker.LevelAccumulator();
        accumulator.add(new PlaybackLevelTracker.Level(true, 0.2, 0.4));
        accumulator.add(new PlaybackLevelTracker.Level(true, 0.1, 0.9));
        accumulator.add(new PlaybackLevelTracker.Level(false, 0, 0));

        PlaybackLevelTracker.Level combined = accumulator.drain();
        assertTrue(combined.active);
        assertEquals(0.2, combined.rms, 0.0001);
        assertEquals(0.9, combined.peak, 0.0001);

        assertFalse(accumulator.drain().active);
    }

    @Test
    public void classifiesPlaybackWindowsIntoAcousticMouthShapes() {
        PlaybackLevelTracker tracker = new PlaybackLevelTracker();
        tracker.enqueue(tonePcm(350, PlaybackLevelTracker.WINDOW_FRAMES, 12000));
        tracker.enqueue(tonePcm(2400, PlaybackLevelTracker.WINDOW_FRAMES, 12000));
        tracker.enqueue(alternatingPcm(PlaybackLevelTracker.WINDOW_FRAMES, 12000));

        long writtenFrames = PlaybackLevelTracker.WINDOW_FRAMES * 3L;
        assertEquals("round", tracker.levelAt(0, writtenFrames).mouthShape);
        assertEquals("wide", tracker.levelAt(PlaybackLevelTracker.WINDOW_FRAMES, writtenFrames).mouthShape);
        assertEquals("small", tracker.levelAt(PlaybackLevelTracker.WINDOW_FRAMES * 2L, writtenFrames).mouthShape);
    }

    private static byte[] pcm(int frames, int sample) {
        byte[] result = new byte[frames * 2];
        for (int index = 0; index < frames; index++) {
            putSample(result, index, sample);
        }
        return result;
    }

    private static byte[] tonePcm(double frequency, int frames, int amplitude) {
        byte[] result = new byte[frames * 2];
        for (int index = 0; index < frames; index++) {
            int sample = (int) Math.round(Math.sin(2 * Math.PI * frequency * index / 24000.0) * amplitude);
            putSample(result, index, sample);
        }
        return result;
    }

    private static byte[] alternatingPcm(int frames, int amplitude) {
        byte[] result = new byte[frames * 2];
        for (int index = 0; index < frames; index++) {
            putSample(result, index, index % 2 == 0 ? amplitude : -amplitude);
        }
        return result;
    }

    private static void putSample(byte[] pcm, int frame, int sample) {
        int offset = frame * 2;
        pcm[offset] = (byte) (sample & 0xff);
        pcm[offset + 1] = (byte) ((sample >>> 8) & 0xff);
    }
}
