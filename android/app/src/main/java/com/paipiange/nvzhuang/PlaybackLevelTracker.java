package com.paipiange.nvzhuang;

import java.util.ArrayDeque;

final class PlaybackLevelTracker {
    static final int WINDOW_FRAMES = 600;
    private static final double SAMPLE_RATE = 24000.0;

    static final class Level {
        final boolean active;
        final double rms;
        final double peak;
        final String mouthShape;

        Level(boolean active, double rms, double peak) {
            this(active, rms, peak, active && rms > 0 ? "wide" : "closed");
        }

        Level(boolean active, double rms, double peak, String mouthShape) {
            this.active = active;
            this.rms = rms;
            this.peak = peak;
            this.mouthShape = mouthShape;
        }
    }

    private static final Level SILENT = new Level(false, 0, 0);

    static final class LevelAccumulator {
        private boolean active;
        private double rms;
        private double peak;
        private double mouthScore;
        private String mouthShape = "closed";

        void add(Level level) {
            if (!level.active) return;
            active = true;
            rms = Math.max(rms, level.rms);
            peak = Math.max(peak, level.peak);
            double score = level.rms + level.peak * 0.25;
            if (score >= mouthScore) {
                mouthScore = score;
                mouthShape = level.mouthShape;
            }
        }

        Level drain() {
            Level result = active ? new Level(true, rms, peak, mouthShape) : SILENT;
            active = false;
            rms = 0;
            peak = 0;
            mouthScore = 0;
            mouthShape = "closed";
            return result;
        }
    }

    private static final class Window {
        final long startFrame;
        final long endFrame;
        final double rms;
        final double peak;
        final String mouthShape;

        Window(long startFrame, long endFrame, double rms, double peak, String mouthShape) {
            this.startFrame = startFrame;
            this.endFrame = endFrame;
            this.rms = rms;
            this.peak = peak;
            this.mouthShape = mouthShape;
        }
    }

    private final ArrayDeque<Window> windows = new ArrayDeque<>();
    private long nextFrame;

    synchronized void enqueue(byte[] pcm) {
        int frameOffset = 0;
        int frameCount = pcm.length / 2;
        while (frameOffset < frameCount) {
            int frames = Math.min(WINDOW_FRAMES, frameCount - frameOffset);
            double squared = 0;
            int peak = 0;
            for (int index = 0; index < frames; index++) {
                int byteOffset = (frameOffset + index) * 2;
                int sample = (short) ((pcm[byteOffset] & 0xff) | (pcm[byteOffset + 1] << 8));
                int magnitude = Math.abs(sample);
                peak = Math.max(peak, magnitude);
                double normalized = sample / 32768.0;
                squared += normalized * normalized;
            }
            long startFrame = nextFrame;
            nextFrame += frames;
            double rms = Math.sqrt(squared / frames);
            windows.addLast(new Window(
                    startFrame,
                    nextFrame,
                    rms,
                    peak / 32768.0,
                    classifyMouthShape(pcm, frameOffset, frames, rms, peak / 32768.0)));
            frameOffset += frames;
        }
    }

    synchronized Level levelAt(long playbackFrame, long writtenFrames) {
        if (playbackFrame >= writtenFrames) {
            return SILENT;
        }
        while (!windows.isEmpty() && playbackFrame >= windows.peekFirst().endFrame) {
            windows.removeFirst();
        }
        Window window = windows.peekFirst();
        if (window == null || playbackFrame < window.startFrame) {
            return SILENT;
        }
        return new Level(true, window.rms, window.peak, window.mouthShape);
    }

    private static String classifyMouthShape(byte[] pcm, int frameOffset, int frames, double rms, double peak) {
        if (frames < 2 || rms < 0.006) return "closed";
        int zeroCrossings = 0;
        int previous = sampleAt(pcm, frameOffset);
        for (int index = 1; index < frames; index++) {
            int current = sampleAt(pcm, frameOffset + index);
            if ((previous < 0 && current >= 0) || (previous >= 0 && current < 0)) zeroCrossings++;
            previous = current;
        }
        double crossingRate = zeroCrossings / (double) (frames - 1);
        double crest = peak / Math.max(rms, 0.000001);
        if (crossingRate >= 0.22 || crest >= 4.5) return "small";

        double low = goertzelPower(pcm, frameOffset, frames, 300)
                + goertzelPower(pcm, frameOffset, frames, 450)
                + goertzelPower(pcm, frameOffset, frames, 650)
                + goertzelPower(pcm, frameOffset, frames, 850);
        double middle = goertzelPower(pcm, frameOffset, frames, 1100)
                + goertzelPower(pcm, frameOffset, frames, 1450);
        double high = goertzelPower(pcm, frameOffset, frames, 1800)
                + goertzelPower(pcm, frameOffset, frames, 2400)
                + goertzelPower(pcm, frameOffset, frames, 3200)
                + goertzelPower(pcm, frameOffset, frames, 4000);
        if (low > middle && low > high * 1.2) return "round";
        if (high > low || middle > low) return "wide";
        return crossingRate < 0.06 ? "round" : "wide";
    }

    private static double goertzelPower(byte[] pcm, int frameOffset, int frames, double frequency) {
        double coefficient = 2 * Math.cos(2 * Math.PI * frequency / SAMPLE_RATE);
        double previous = 0;
        double previousPrevious = 0;
        for (int index = 0; index < frames; index++) {
            double window = frames <= 1 ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * index / (frames - 1));
            double sample = sampleAt(pcm, frameOffset + index) / 32768.0 * window;
            double current = sample + coefficient * previous - previousPrevious;
            previousPrevious = previous;
            previous = current;
        }
        return previousPrevious * previousPrevious + previous * previous - coefficient * previous * previousPrevious;
    }

    private static int sampleAt(byte[] pcm, int frame) {
        int byteOffset = frame * 2;
        return (short) ((pcm[byteOffset] & 0xff) | (pcm[byteOffset + 1] << 8));
    }

    synchronized void clear() {
        windows.clear();
        nextFrame = 0;
    }
}
