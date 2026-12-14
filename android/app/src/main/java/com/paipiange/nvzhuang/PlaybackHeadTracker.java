package com.paipiange.nvzhuang;

final class PlaybackHeadTracker {
    private static final long WRAP_THRESHOLD = 1L << 31;

    private boolean initialized;
    private long previousRaw;
    private long wraps;
    private long position;

    synchronized long update(int rawPosition) {
        long raw = Integer.toUnsignedLong(rawPosition);
        if (!initialized) {
            initialized = true;
        } else if (raw < previousRaw) {
            if (previousRaw - raw > WRAP_THRESHOLD) {
                wraps++;
            } else {
                return position;
            }
        }
        previousRaw = raw;
        long next = (wraps << 32) + raw;
        if (next > position) {
            position = next;
        }
        return position;
    }
}
