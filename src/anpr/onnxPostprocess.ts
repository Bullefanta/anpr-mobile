import type { NormalizedBox } from './types';

export const YOLO_INPUT_SIZE = 256;
export const OCR_INPUT_WIDTH = 128;
export const OCR_INPUT_HEIGHT = 64;
export const OCR_MAX_SLOTS = 10;
export const OCR_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_';
export const OCR_PAD_CHAR = '_';

export interface LetterboxParams {
  scale: number;
  padX: number;
  padY: number;
  drawW: number;
  drawH: number;
  targetSize: number;
}

export interface CoverSourceRect {
  /** Source pixel origin X inside `<video>` */
  sx: number;
  /** Source pixel origin Y inside `<video>` */
  sy: number;
  /** Source pixel width inside `<video>` */
  sw: number;
  /** Source pixel height inside `<video>` */
  sh: number;
  /** Normalized region inside the visible `object-fit: cover` viewport (0..1) */
  viewBox: NormalizedBox;
}

export interface YoloPlateDetection {
  box: NormalizedBox;
  score: number;
}

export interface DecodedPlateOcr {
  text: string;
  confidence: number;
  slotProbabilities: number[];
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Computes the exact source rectangle inside `<video>` corresponding to what
 * CSS `object-fit: cover` displays inside `viewW x viewH`. When `digitalZoom > 1`,
 * shrinks around the center of the visible area so the AI detector gets sharper
 * pixels on distant plates without blurring the preview video.
 */
export function computeCoverSourceRect(
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  digitalZoom = 1
): CoverSourceRect {
  if (videoW <= 0 || videoH <= 0 || viewW <= 0 || viewH <= 0) {
    return {
      sx: 0,
      sy: 0,
      sw: Math.max(1, videoW),
      sh: Math.max(1, videoH),
      viewBox: { x: 0, y: 0, width: 1, height: 1 },
    };
  }

  const videoAspect = videoW / videoH;
  const viewAspect = viewW / viewH;

  let visW: number;
  let visH: number;
  let visX: number;
  let visY: number;

  if (videoAspect > viewAspect) {
    // Video is wider than screen (e.g. 16:9 video on portrait iPhone) — crop left/right
    visH = videoH;
    visW = videoH * viewAspect;
    visX = (videoW - visW) / 2;
    visY = 0;
  } else {
    // Video is taller than screen — crop top/bottom
    visW = videoW;
    visH = videoW / viewAspect;
    visX = 0;
    visY = (videoH - visH) / 2;
  }

  const zoom = Math.max(1, Math.min(4, Number.isFinite(digitalZoom) ? digitalZoom : 1));
  const sw = visW / zoom;
  const sh = visH / zoom;
  const sx = visX + (visW - sw) / 2;
  const sy = visY + (visH - sh) / 2;

  const viewWidth = 1 / zoom;
  const viewHeight = 1 / zoom;
  const viewX = (1 - viewWidth) / 2;
  const viewY = (1 - viewHeight) / 2;

  return {
    sx,
    sy,
    sw,
    sh,
    viewBox: { x: viewX, y: viewY, width: viewWidth, height: viewHeight },
  };
}

/**
 * Maps a normalized box (0..1 relative to the cropped `CoverSourceRect`)
 * back into visible screen coordinates (0..1 of the viewport).
 */
export function mapCropBoxToViewBox(
  cropBox: NormalizedBox,
  viewBox: NormalizedBox
): NormalizedBox {
  const x = clamp01(viewBox.x + cropBox.x * viewBox.width);
  const y = clamp01(viewBox.y + cropBox.y * viewBox.height);
  const right = clamp01(viewBox.x + (cropBox.x + cropBox.width) * viewBox.width);
  const bottom = clamp01(viewBox.y + (cropBox.y + cropBox.height) * viewBox.height);
  return {
    x,
    y,
    width: Math.max(0.01, right - x),
    height: Math.max(0.01, bottom - y),
  };
}

/**
 * Computes aspect-ratio-preserving letterbox transform from `srcW x srcH` into
 * a square `targetSize x targetSize` canvas (matching YOLOv9-t training).
 */
export function computeLetterbox(
  srcW: number,
  srcH: number,
  targetSize = YOLO_INPUT_SIZE
): LetterboxParams {
  if (srcW <= 0 || srcH <= 0) {
    return { scale: 1, padX: 0, padY: 0, drawW: targetSize, drawH: targetSize, targetSize };
  }
  const scale = Math.min(targetSize / srcW, targetSize / srcH);
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const padX = Math.floor((targetSize - drawW) / 2);
  const padY = Math.floor((targetSize - drawH) / 2);
  return { scale, padX, padY, drawW, drawH, targetSize };
}

/**
 * Parses `yolo-v9-t-*-license-plates-end2end.onnx` output tensor:
 *   shape: [N, 7]
 *   columns: [batch_id, x0, y0, x1, y1, class_id, score]
 * Maps letterboxed pixel coordinates back to normalized `0..1` coordinates of `srcW x srcH`.
 */
export function parseYoloEnd2EndDetections(
  outputData: ArrayLike<number>,
  dims: readonly number[],
  letterbox: LetterboxParams,
  srcW: number,
  srcH: number,
  minScore = 0.4,
  maxDetections = 3
): YoloPlateDetection[] {
  if (srcW <= 0 || srcH <= 0 || !outputData || outputData.length === 0) return [];

  const rowLen = dims.length >= 2 ? dims[dims.length - 1] : 7;
  if (rowLen < 7) return [];

  const count = Math.floor(outputData.length / rowLen);
  const detections: YoloPlateDetection[] = [];

  for (let i = 0; i < count; i++) {
    const offset = i * rowLen;
    const x0 = outputData[offset + 1];
    const y0 = outputData[offset + 2];
    const x1 = outputData[offset + 3];
    const y1 = outputData[offset + 4];
    const score = outputData[offset + 6];

    if (!Number.isFinite(score) || score < minScore) continue;
    if (
      !Number.isFinite(x0) ||
      !Number.isFinite(y0) ||
      !Number.isFinite(x1) ||
      !Number.isFinite(y1)
    ) {
      continue;
    }

    const rawX0 = (x0 - letterbox.padX) / letterbox.scale;
    const rawY0 = (y0 - letterbox.padY) / letterbox.scale;
    const rawX1 = (x1 - letterbox.padX) / letterbox.scale;
    const rawY1 = (y1 - letterbox.padY) / letterbox.scale;

    const nx0 = clamp01(rawX0 / srcW);
    const ny0 = clamp01(rawY0 / srcH);
    const nx1 = clamp01(rawX1 / srcW);
    const ny1 = clamp01(rawY1 / srcH);

    const width = nx1 - nx0;
    const height = ny1 - ny0;
    if (width < 0.03 || height < 0.015) continue;

    detections.push({
      box: { x: nx0, y: ny0, width, height },
      score: clamp01(score),
    });
  }

  detections.sort((a, b) => b.score - a.score);
  return detections.slice(0, maxDetections);
}

/**
 * Decodes `cct_xs_v2_global.onnx` `plate` output tensor:
 *   shape: [1, 10, 37] (softmax probabilities per slot)
 *   alphabet: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_'
 *
 * Also handles raw logits gracefully if a slot's values do not sum near 1.0.
 */
export function decodePlateOcrOutput(
  outputData: ArrayLike<number>,
  dims: readonly number[],
  alphabet = OCR_ALPHABET,
  padChar = OCR_PAD_CHAR
): DecodedPlateOcr {
  const numClasses = alphabet.length;
  const maxSlots =
    dims.length === 3
      ? dims[1]
      : dims.length === 2
        ? dims[0]
        : Math.floor(outputData.length / numClasses);

  if (maxSlots <= 0 || outputData.length < maxSlots * numClasses) {
    return { text: '', confidence: 0, slotProbabilities: [] };
  }

  let text = '';
  const slotProbabilities: number[] = [];

  for (let slot = 0; slot < maxSlots; slot++) {
    const start = slot * numClasses;
    let sum = 0;
    let maxVal = -Infinity;
    let maxIdx = 0;

    for (let c = 0; c < numClasses; c++) {
      const v = outputData[start + c];
      sum += v;
      if (v > maxVal) {
        maxVal = v;
        maxIdx = c;
      }
    }

    let prob = maxVal;
    if (maxVal < 0 || maxVal > 1.01 || Math.abs(sum - 1) > 0.05) {
      let expSum = 0;
      for (let c = 0; c < numClasses; c++) {
        expSum += Math.exp(outputData[start + c] - maxVal);
      }
      prob = expSum > 0 ? 1 / expSum : 0;
    }

    const ch = alphabet[maxIdx] ?? padChar;
    if (ch !== padChar) {
      text += ch;
      slotProbabilities.push(clamp01(prob));
    }
  }

  const confidence =
    slotProbabilities.length > 0
      ? slotProbabilities.reduce((a, b) => a + b, 0) / slotProbabilities.length
      : 0;

  return { text, confidence, slotProbabilities };
}

/**
 * Converts RGBA ImageData into NCHW float32 [1, 3, H, W] (0..1) expected by YOLOv9-t.
 */
export function rgbaToYoloNchw(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const planeSize = width * height;
  const out = new Float32Array(3 * planeSize);
  const inv255 = 1 / 255;

  for (let i = 0; i < planeSize; i++) {
    const srcIdx = i * 4;
    out[i] = rgba[srcIdx] * inv255;
    out[planeSize + i] = rgba[srcIdx + 1] * inv255;
    out[2 * planeSize + i] = rgba[srcIdx + 2] * inv255;
  }

  return out;
}

/**
 * Converts RGBA ImageData into NHWC uint8 [1, H, W, 3] (0..255) expected by `cct_xs_v2_global.onnx`.
 */
export function rgbaToOcrNhwcUint8(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const pixelCount = width * height;
  const out = new Uint8Array(pixelCount * 3);

  for (let i = 0; i < pixelCount; i++) {
    const srcIdx = i * 4;
    const dstIdx = i * 3;
    out[dstIdx] = rgba[srcIdx];
    out[dstIdx + 1] = rgba[srcIdx + 1];
    out[dstIdx + 2] = rgba[srcIdx + 2];
  }

  return out;
}

/**
 * Computes a fast discrete Laplacian sharpness score on the inner 80% of an RGBA crop.
 * Low values (< ~14) indicate motion blur or out-of-focus frames; crisp plates score much higher.
 */
export function computeCropSharpness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  if (width < 6 || height < 6 || rgba.length < width * height * 4) return 0;

  const xStart = Math.max(1, Math.floor(width * 0.1));
  const xEnd = Math.min(width - 2, Math.floor(width * 0.9));
  const yStart = Math.max(1, Math.floor(height * 0.1));
  const yEnd = Math.min(height - 2, Math.floor(height * 0.9));

  const luma = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  };

  let sum = 0;
  let count = 0;
  for (let y = yStart; y <= yEnd; y += 2) {
    for (let x = xStart; x <= xEnd; x += 2) {
      const c = luma(x, y);
      const lap = Math.abs(
        4 * c - luma(x - 1, y) - luma(x + 1, y) - luma(x, y - 1) - luma(x, y + 1)
      );
      sum += lap;
      count++;
    }
  }

  return count > 0 ? sum / count : 0;
}

/**
 * Percentile-based local contrast stretch (2nd..98th luminance percentile) for plate crops.
 * Returns the original buffer untouched for blank/flat crops (range < 18) or already crisp
 * daylight crops (range >= 160).
 */
export function enhancePlateCropContrast(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) return rgba;

  const xStart = Math.floor(width * 0.075);
  const xEnd = Math.ceil(width * 0.925);
  const yStart = Math.floor(height * 0.075);
  const yEnd = Math.ceil(height * 0.925);

  const hist = new Int32Array(256);
  let samples = 0;
  for (let y = yStart; y < yEnd; y += 2) {
    for (let x = xStart; x < xEnd; x += 2) {
      const i = (y * width + x) * 4;
      const lum = Math.min(
        255,
        Math.max(0, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]))
      );
      hist[lum]++;
      samples++;
    }
  }

  if (samples === 0) return rgba;

  const lowTarget = samples * 0.02;
  const highTarget = samples * 0.98;
  let acc = 0;
  let p2 = 0;
  let p98 = 255;
  let foundLow = false;
  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (!foundLow && acc >= lowTarget) {
      p2 = b;
      foundLow = true;
    }
    if (acc >= highTarget) {
      p98 = b;
      break;
    }
  }

  const range = p98 - p2;
  if (range < 18 || range >= 160) return rgba;

  const gain = Math.min(2.4, 230 / range);
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = Math.min(255, Math.max(0, Math.round((rgba[i] - p2) * gain + 12)));
    out[i + 1] = Math.min(255, Math.max(0, Math.round((rgba[i + 1] - p2) * gain + 12)));
    out[i + 2] = Math.min(255, Math.max(0, Math.round((rgba[i + 2] - p2) * gain + 12)));
    out[i + 3] = 255;
  }

  return out;
}
