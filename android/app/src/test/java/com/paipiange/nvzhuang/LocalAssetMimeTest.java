package com.paipiange.nvzhuang;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class LocalAssetMimeTest {
    @Test
    public void servesWasmWithTheWebAssemblyMimeType() {
        assertEquals("application/wasm", LocalAssetMime.forPath("www/static/models/vision.wasm"));
    }

    @Test
    public void preservesExistingAssetTypesAndSafeFallback() {
        assertEquals("text/javascript", LocalAssetMime.forPath("www/assets/index.js"));
        assertEquals("image/webp", LocalAssetMime.forPath("www/static/avatar.webp"));
        assertEquals("application/octet-stream", LocalAssetMime.forPath("www/static/model.task"));
    }
}
