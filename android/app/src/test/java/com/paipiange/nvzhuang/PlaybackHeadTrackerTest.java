package com.paipiange.nvzhuang;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public final class PlaybackHeadTrackerTest {
    @Test
    public void followsMonotonicUnsignedFramePositions() {
        PlaybackHeadTracker tracker = new PlaybackHeadTracker();

        assertEquals(0L, tracker.update(0));
        assertEquals(120L, tracker.update(120));
        assertEquals(Integer.toUnsignedLong(-1), tracker.update(-1));
    }

    @Test
    public void extendsTheThirtyTwoBitPlaybackHeadAcrossWraps() {
        PlaybackHeadTracker tracker = new PlaybackHeadTracker();

        assertEquals(0xfffffff0L, tracker.update(0xfffffff0));
        assertEquals(0x1_00000010L, tracker.update(0x10));
        assertEquals(0x1_00000100L, tracker.update(0x100));
    }

    @Test
    public void ignoresSmallTransientRegressionsWithoutMovingBackward() {
        PlaybackHeadTracker tracker = new PlaybackHeadTracker();

        assertEquals(1200L, tracker.update(1200));
        assertEquals(1200L, tracker.update(1190));
        assertEquals(1210L, tracker.update(1210));
    }
}
