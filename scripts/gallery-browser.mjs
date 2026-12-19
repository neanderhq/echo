import { chromium } from '@playwright/test';

// Keep rasterization consistent between full-page captures of the same fixture.
export function galleryBrowser() {
  return chromium.launch({args:[
    '--disable-partial-raster',
    '--disable-gpu-rasterization',
    '--disable-skia-runtime-opts',
    '--num-raster-threads=1',
    '--force-color-profile=srgb',
  ]});
}
