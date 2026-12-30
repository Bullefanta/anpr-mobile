/**
 * Stage-1 license plate region localizer and Otsu binarizer.
 *
 * Pure TypeScript (zero DOM / React Native dependencies) so it can be unit-tested
 * directly with Vitest and reused across platforms.
 *
 * Strategy:
 * Real license plates contain dense vertical character strokes packed inside a
 * high-contrast horizontal rectangle, surrounded by relatively calmer borders
 * above and below. Blank walls, floors, carpets and random dust specks fail the
 * stroke-density, contrast, or interior-vs-border ratio gates — skipping OCR
 * completely and eliminating false positives like "SS", "EE", "TT".
 */

export interface PlateRegionCandidate {
  /** Normalized top-left X (0..1) relative to the analyzed grayscale buffer */
  x: number;
  /** Normalized top-left Y (0..1) relative to the analyzed grayscale buffer */
  y: number;
  /** Normalized width (0..1) */
  width: number;
  /** Normalized height (0..1) */
  height: number;
  /** Combined plate-likelihood score */
  score: number;
}

export interface DetectPlateOptions {
  maxCandidates?: number;
  minMeanEdge?: number;
  minStdDev?: number;
  minBorderRatio?: number;
  iouThreshold?: number;
}

const ASPECT_RATIOS = [2.6, 3.6, 4.7] as const;
const WIDTH_FRACTIONS = [0.22, 0.3, 0.4, 0.52, 0.64, 0.76] as const;

function computeRectSum(
  integral: Float64Array,
  stride: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  return (
    integral[y1 * stride + x1] -
    integral[y0 * stride + x1] -
    integral[y1 * stride + x0] +
    integral[y0 * stride + x0]
  );
}

function computeIoU(a: PlateRegionCandidate, b: PlateRegionCandidate): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) return 0;

  const intersection = (x1 - x0) * (y1 - y0);
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  const union = areaA + areaB - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Computes mean horizontal gradient energy |I(x+1,y) - I(x-1,y)| inside a
 * grayscale buffer. Used to decide whether a strip (e.g. above a plate) has
 * enough text/marking energy to justify a secondary OCR pass.
 */
export function computeMeanVerticalEdge(
  gray: Uint8Array,
  width: number,
  height: number
): number {
  if (width < 3 || height < 2) return 0;
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 1; x < width - 1; x++) {
      sum += Math.abs(gray[rowOffset + x + 1] - gray[rowOffset + x - 1]);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Locates up to `maxCandidates` rectangular license-plate-like regions inside a
 * grayscale buffer using O(W*H) integral images over vertical-edge energy and
 * luminance variance.
 */
export function detectPlateCandidates(
  gray: Uint8Array,
  width: number,
  height: number,
  options?: DetectPlateOptions
): PlateRegionCandidate[] {
  if (width < 32 || height < 20 || gray.length < width * height) return [];

  const maxCandidates = options?.maxCandidates ?? 2;
  const minMeanEdge = options?.minMeanEdge ?? 22;
  const minStdDev = options?.minStdDev ?? 34;
  const minBorderRatio = options?.minBorderRatio ?? 1.25;
  const iouThreshold = options?.iouThreshold ?? 0.35;

  const stride = width + 1;
  const size = (width + 1) * (height + 1);
  const edgeSum = new Float64Array(size);
  const lumaSum = new Float64Array(size);
  const lumaSqSum = new Float64Array(size);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const iRow = (y + 1) * stride;
    const prevRow = y * stride;

    let rowEdge = 0;
    let rowLuma = 0;
    let rowLumaSq = 0;

    for (let x = 0; x < width; x++) {
      const luma = gray[row + x];
      const left = x > 0 ? gray[row + x - 1] : luma;
      const right = x < width - 1 ? gray[row + x + 1] : luma;
      const edge = Math.abs(right - left);

      rowEdge += edge;
      rowLuma += luma;
      rowLumaSq += luma * luma;

      edgeSum[iRow + x + 1] = edgeSum[prevRow + x + 1] + rowEdge;
      lumaSum[iRow + x + 1] = lumaSum[prevRow + x + 1] + rowLuma;
      lumaSqSum[iRow + x + 1] = lumaSqSum[prevRow + x + 1] + rowLumaSq;
    }
  }

  const raw: PlateRegionCandidate[] = [];
  const stepX = Math.max(4, Math.floor(width * 0.05));
  const stepY = Math.max(3, Math.floor(height * 0.05));

  for (const wf of WIDTH_FRACTIONS) {
    const winW = Math.floor(width * wf);
    if (winW < 28 || winW > width) continue;

    for (const ar of ASPECT_RATIOS) {
      const winH = Math.floor(winW / ar);
      if (winH < 10 || winH > Math.floor(height * 0.72)) continue;

      const area = winW * winH;
      const bandH = Math.max(4, Math.floor(winH * 0.45));

      for (let y0 = 0; y0 + winH <= height; y0 += stepY) {
        const y1 = y0 + winH;
        const topY0 = Math.max(0, y0 - bandH);
        const botY1 = Math.min(height, y1 + bandH);

        for (let x0 = 0; x0 + winW <= width; x0 += stepX) {
          const x1 = x0 + winW;

          const meanEdge =
            computeRectSum(edgeSum, stride, x0, y0, x1, y1) / area;
          if (meanEdge < minMeanEdge) continue;

          const meanLuma =
            computeRectSum(lumaSum, stride, x0, y0, x1, y1) / area;
          const meanLumaSq =
            computeRectSum(lumaSqSum, stride, x0, y0, x1, y1) / area;
          const variance = Math.max(0, meanLumaSq - meanLuma * meanLuma);
          const stdDev = Math.sqrt(variance);
          if (stdDev < minStdDev) continue;

          // Compare vertical edge density inside plate against calm strips above & below
          let borderEdgeSum = 0;
          let borderArea = 0;
          if (y0 > topY0) {
            borderEdgeSum += computeRectSum(edgeSum, stride, x0, topY0, x1, y0);
            borderArea += winW * (y0 - topY0);
          }
          if (botY1 > y1) {
            borderEdgeSum += computeRectSum(edgeSum, stride, x0, y1, x1, botY1);
            borderArea += winW * (botY1 - y1);
          }
          const borderEdge = borderArea > 0 ? borderEdgeSum / borderArea : 0;
          const borderRatio = meanEdge / (borderEdge + 6);
          if (borderRatio < minBorderRatio) continue;

          const score =
            meanEdge * Math.min(2.2, stdDev / 40) * Math.min(3.0, borderRatio);

          raw.push({
            x: x0 / width,
            y: y0 / height,
            width: winW / width,
            height: winH / height,
            score,
          });
        }
      }
    }
  }

  raw.sort((a, b) => b.score - a.score);

  const selected: PlateRegionCandidate[] = [];
  for (const cand of raw) {
    if (selected.length >= maxCandidates) break;
    let overlaps = false;
    for (const kept of selected) {
      if (computeIoU(cand, kept) > iouThreshold) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) {
      selected.push(cand);
    }
  }

  return selected;
}

/**
 * Converts RGBA pixel data in-place into crisp black-on-white binary using
 * Otsu's optimal global threshold.
 *
 * Automatically detects dark-background plates (e.g. Swedish black military
 * plates with yellow digits) and inverts polarity so Tesseract always sees
 * dark characters on a clean white background with a 4px white quiet border.
 */
export function binarizePlateImageData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): { threshold: number; inverted: boolean } {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) {
    return { threshold: 128, inverted: false };
  }

  const gray = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const luma = Math.round(
      0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]
    );
    gray[i] = luma;
    hist[luma]++;
  }

  // Otsu's threshold maximization of between-class variance
  let totalSum = 0;
  for (let t = 0; t < 256; t++) totalSum += t * hist[t];

  let sumB = 0;
  let weightB = 0;
  let maxBetweenVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    weightB += hist[t];
    if (weightB === 0) continue;
    const weightF = pixelCount - weightB;
    if (weightF === 0) break;

    sumB += t * hist[t];
    const meanB = sumB / weightB;
    const meanF = (totalSum - sumB) / weightF;
    const betweenVar = weightB * weightF * (meanB - meanF) * (meanB - meanF);

    if (betweenVar > maxBetweenVar) {
      maxBetweenVar = betweenVar;
      threshold = t;
    }
  }

  let darkCount = 0;
  for (let i = 0; i < pixelCount; i++) {
    if (gray[i] <= threshold) darkCount++;
  }
  const inverted = darkCount / pixelCount > 0.55;

  const border = Math.min(4, Math.floor(Math.min(width, height) * 0.08));

  for (let y = 0; y < height; y++) {
    const inBorderY = y < border || y >= height - border;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const inBorder = inBorderY || x < border || x >= width - border;

      let outVal: number;
      if (inBorder) {
        outVal = 255;
      } else {
        const isDark = gray[i] <= threshold;
        outVal = inverted ? (isDark ? 255 : 0) : isDark ? 0 : 255;
      }

      rgba[idx] = outVal;
      rgba[idx + 1] = outVal;
      rgba[idx + 2] = outVal;
      rgba[idx + 3] = 255;
    }
  }

  return { threshold, inverted };
}
