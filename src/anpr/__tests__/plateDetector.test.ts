import { describe, expect, it } from 'vitest';
import {
  binarizePlateImageData,
  detectPlateCandidates,
} from '../plateDetector';

describe('plateDetector', () => {
  it('returns empty array for uniform blank or low-contrast noisy floor', () => {
    const w = 240;
    const h = 120;
    const flat = new Uint8Array(w * h).fill(110);
    expect(detectPlateCandidates(flat, w, h)).toEqual([]);

    // Uniform low-contrast floor speckles everywhere (no concentrated plate box)
    const noisyFloor = new Uint8Array(w * h);
    for (let i = 0; i < noisyFloor.length; i++) {
      noisyFloor[i] = 100 + ((i * 37) % 18);
    }
    expect(detectPlateCandidates(noisyFloor, w, h)).toEqual([]);
  });

  it('detects a synthetic white plate with dark vertical character strokes', () => {
    const w = 280;
    const h = 140;
    const gray = new Uint8Array(w * h).fill(45);

    // Draw a white horizontal plate rectangle with 6 dark vertical character bars
    const px0 = 80;
    const py0 = 52;
    const pw = 120;
    const ph = 32;

    for (let y = py0; y < py0 + ph; y++) {
      for (let x = px0; x < px0 + pw; x++) {
        gray[y * w + x] = 240;
      }
    }
    // 6 dark vertical strokes simulating plate characters
    for (let c = 0; c < 6; c++) {
      const bx = px0 + 12 + c * 16;
      for (let y = py0 + 6; y < py0 + ph - 6; y++) {
        for (let x = bx; x < bx + 8; x++) {
          gray[y * w + x] = 18;
        }
      }
    }

    const candidates = detectPlateCandidates(gray, w, h, { maxCandidates: 2 });
    expect(candidates.length).toBeGreaterThanOrEqual(1);

    const best = candidates[0];
    const cx = best.x + best.width / 2;
    const cy = best.y + best.height / 2;
    expect(cx).toBeGreaterThan(0.35);
    expect(cx).toBeLessThan(0.65);
    expect(cy).toBeGreaterThan(0.35);
    expect(cy).toBeLessThan(0.65);
  });

  it('binarizes white-background plates without inversion', () => {
    const w = 40;
    const h = 20;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      // 80% white background, 20% dark text
      const isDark = i % 5 === 0;
      const v = isDark ? 20 : 235;
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
    const res = binarizePlateImageData(rgba, w, h);
    expect(res.inverted).toBe(false);
    // Quiet border must be pure white
    expect(rgba[0]).toBe(255);
  });

  it('detects dark-background Swedish military plates and inverts polarity', () => {
    const w = 40;
    const h = 20;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      // 80% black plate background, 20% bright yellow digits
      const isDigit = i % 5 === 0;
      rgba[i * 4] = isDigit ? 245 : 15;
      rgba[i * 4 + 1] = isDigit ? 210 : 15;
      rgba[i * 4 + 2] = isDigit ? 30 : 15;
      rgba[i * 4 + 3] = 255;
    }
    const res = binarizePlateImageData(rgba, w, h);
    expect(res.inverted).toBe(true);
    // Quiet border must still be pure white for Tesseract
    expect(rgba[0]).toBe(255);
  });
});
