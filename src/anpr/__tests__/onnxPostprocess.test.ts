import { describe, expect, it } from 'vitest';
import {
  computeCoverSourceRect,
  computeCropSharpness,
  computeLetterbox,
  decodePlateOcrOutput,
  enhancePlateCropContrast,
  mapCropBoxToViewBox,
  OCR_ALPHABET,
  parseYoloEnd2EndDetections,
  YOLO_INPUT_SIZE,
} from '../onnxPostprocess';

describe('onnxPostprocess', () => {
  it('defaults YOLO_INPUT_SIZE to 256 for fast on-device inference', () => {
    expect(YOLO_INPUT_SIZE).toBe(256);
    const lb = computeLetterbox(1280, 720);
    expect(lb.targetSize).toBe(256);
    expect(lb.drawW).toBe(256);
    expect(lb.drawH).toBe(144);
    expect(lb.padY).toBe(56);
  });

  it('computes exact object-fit: cover crop for 16:9 video on portrait iPhone screen', () => {
    // 1920x1080 landscape video inside 390x844 portrait iPhone screen
    const rect = computeCoverSourceRect(1920, 1080, 390, 844, 1);
    expect(rect.sy).toBe(0);
    expect(rect.sh).toBe(1080);
    // Visible width should be ~499px (much narrower than 1920px -> ~3.8x sharper!)
    expect(rect.sw).toBeCloseTo(1080 * (390 / 844), 1);
    expect(rect.sx).toBeCloseTo((1920 - rect.sw) / 2, 1);
    expect(rect.viewBox).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it('shrinks center region cleanly on digitalZoom = 2 and maps boxes back to viewport', () => {
    const rect = computeCoverSourceRect(1280, 720, 1280, 720, 2);
    expect(rect.sw).toBeCloseTo(640);
    expect(rect.sh).toBeCloseTo(360);
    expect(rect.sx).toBeCloseTo(320);
    expect(rect.sy).toBeCloseTo(180);
    expect(rect.viewBox).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });

    const mapped = mapCropBoxToViewBox(
      { x: 0.2, y: 0.4, width: 0.6, height: 0.2 },
      rect.viewBox
    );
    expect(mapped.x).toBeCloseTo(0.35);
    expect(mapped.y).toBeCloseTo(0.45);
    expect(mapped.width).toBeCloseTo(0.3);
    expect(mapped.height).toBeCloseTo(0.1);
  });

  it('computes aspect-preserving letterbox params for custom target sizes', () => {
    const lb = computeLetterbox(1280, 720, 384);
    expect(lb.drawW).toBe(384);
    expect(lb.drawH).toBe(216);
    expect(lb.padX).toBe(0);
    expect(lb.padY).toBe(84);
    expect(lb.scale).toBeCloseTo(0.3);
  });

  it('parses YOLOv9 end2end detections back to normalized boxes (256x256)', () => {
    const lb = computeLetterbox(1280, 720, 256);
    // plate box in 256x256 letterbox space (padY = 56, drawH = 144)
    const data = new Float32Array([
      0, 64, 120, 192, 152, 0, 0.87,
      0, 10, 100, 80, 120, 0, 0.25,
    ]);
    const dets = parseYoloEnd2EndDetections(data, [2, 7], lb, 1280, 720, 0.4);
    expect(dets).toHaveLength(1);
    expect(dets[0].score).toBeCloseTo(0.87);
    expect(dets[0].box.x).toBeCloseTo(0.25, 2);
    expect(dets[0].box.width).toBeCloseTo(0.5, 2);
    expect(dets[0].box.y).toBeGreaterThan(0.4);
    expect(dets[0].box.y).toBeLessThan(0.5);
  });

  it('decodes cct_xs_v2_global softmax output and strips pad chars', () => {
    const numClasses = OCR_ALPHABET.length;
    const maxSlots = 10;
    const target = 'MLB98F____';
    const data = new Float32Array(maxSlots * numClasses).fill(0.001);

    for (let s = 0; s < maxSlots; s++) {
      const idx = OCR_ALPHABET.indexOf(target[s]);
      data[s * numClasses + idx] = s < 6 ? 0.96 : 0.99;
      let sum = 0;
      for (let c = 0; c < numClasses; c++) sum += data[s * numClasses + c];
      for (let c = 0; c < numClasses; c++) data[s * numClasses + c] /= sum;
    }

    const decoded = decodePlateOcrOutput(data, [1, 10, 37]);
    expect(decoded.text).toBe('MLB98F');
    expect(decoded.confidence).toBeGreaterThan(0.92);
    expect(decoded.slotProbabilities).toHaveLength(6);
  });

  it('also decodes raw logits when probabilities do not sum to 1', () => {
    const numClasses = OCR_ALPHABET.length;
    const maxSlots = 10;
    const target = '304512____';
    const logits = new Float32Array(maxSlots * numClasses).fill(-4);
    for (let s = 0; s < maxSlots; s++) {
      logits[s * numClasses + OCR_ALPHABET.indexOf(target[s])] = 8;
    }
    const decoded = decodePlateOcrOutput(logits, [1, 10, 37]);
    expect(decoded.text).toBe('304512');
    expect(decoded.confidence).toBeGreaterThan(0.95);
  });

  it('scores sharp high-contrast crops much higher than flat uniform crops', () => {
    const w = 64;
    const h = 32;
    const flat = new Uint8ClampedArray(w * h * 4);
    const sharp = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        flat[i] = 128;
        flat[i + 1] = 128;
        flat[i + 2] = 128;
        flat[i + 3] = 255;

        const v = (x >> 1) % 2 === 0 ? 20 : 235;
        sharp[i] = v;
        sharp[i + 1] = v;
        sharp[i + 2] = v;
        sharp[i + 3] = 255;
      }
    }
    expect(computeCropSharpness(flat, w, h)).toBeLessThan(10);
    expect(computeCropSharpness(sharp, w, h)).toBeGreaterThan(40);
  });

  it('enhances dim low-contrast crops and leaves crisp high-contrast crops unchanged', () => {
    const w = 40;
    const h = 20;
    const crisp = new Uint8ClampedArray(w * h * 4);
    const dim = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const hi = (x >> 1) % 2 === 0 ? 15 : 240;
        crisp[i] = hi;
        crisp[i + 1] = hi;
        crisp[i + 2] = hi;
        crisp[i + 3] = 255;

        const lo = (x >> 1) % 2 === 0 ? 90 : 140;
        dim[i] = lo;
        dim[i + 1] = lo;
        dim[i + 2] = lo;
        dim[i + 3] = 255;
      }
    }

    expect(enhancePlateCropContrast(crisp, w, h)).toBe(crisp);

    const boosted = enhancePlateCropContrast(dim, w, h);
    expect(boosted).not.toBe(dim);
    let minV = 255;
    let maxV = 0;
    for (let i = 0; i < boosted.length; i += 4) {
      if (boosted[i] < minV) minV = boosted[i];
      if (boosted[i] > maxV) maxV = boosted[i];
    }
    expect(maxV - minV).toBeGreaterThan(50 * 2);
  });
});
