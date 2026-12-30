import type { NormalizedBox, OcrCandidate } from './types';

export interface TesseractBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface TesseractLineInput {
  text: string;
  confidence: number;
  bbox: TesseractBbox;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export interface WebOcrFilterOptions {
  /** Minimum Tesseract confidence (0..100). Default: 65 */
  minConfidence?: number;
  /** Minimum line width in canvas pixels. Default: 48 */
  minWidthPx?: number;
  /** Minimum line height in canvas pixels. Default: 14 */
  minHeightPx?: number;
  /** Minimum width/height aspect ratio. Default: 1.2 */
  minAspectRatio?: number;
  /** Maximum width/height aspect ratio. Default: 10.0 */
  maxAspectRatio?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function countAlnum(text: string): number {
  return text.toUpperCase().replace(/[^A-Z0-9ÅÄÖ]/g, '').length;
}

/**
 * Maps a single-line OCR result from a Stage-2 cropped plate canvas into an
 * `OcrCandidate` anchored to `fullFrameBox`, applying confidence and min-length
 * noise filtering.
 */
export function mapSingleLineCropToCandidate(
  rawText: string,
  tesseractConfidence: number,
  fullFrameBox: NormalizedBox,
  minConfidence = 65
): OcrCandidate | null {
  const text = rawText?.trim();
  if (!text) return null;
  if (!Number.isFinite(tesseractConfidence) || tesseractConfidence < minConfidence) {
    return null;
  }
  if (countAlnum(text) < 3) return null;

  return {
    text,
    confidence: clamp01(tesseractConfidence / 100),
    box: fullFrameBox,
  };
}

/**
 * Maps Tesseract line bounding boxes (pixels inside the cropped ROI canvas)
 * back into full-frame normalized coordinates (0..1), filtering out low-confidence
 * floor-dirt hallucinations, short noise tokens ("SS", "EE", "TT"), tiny specks,
 * and non-plate aspect ratios.
 */
export function mapTesseractLinesToCandidates(
  lines: TesseractLineInput[],
  canvasSize: CanvasSize,
  roi: NormalizedBox,
  options?: WebOcrFilterOptions
): OcrCandidate[] {
  if (canvasSize.width <= 0 || canvasSize.height <= 0) return [];

  const minConfidence = options?.minConfidence ?? 65;
  const minWidthPx = options?.minWidthPx ?? 48;
  const minHeightPx = options?.minHeightPx ?? 14;
  const minAspectRatio = options?.minAspectRatio ?? 1.2;
  const maxAspectRatio = options?.maxAspectRatio ?? 10.0;

  const results: OcrCandidate[] = [];

  for (const line of lines) {
    const text = line.text?.trim();
    if (!text) continue;
    if (countAlnum(text) < 3) continue;
    if (!Number.isFinite(line.confidence) || line.confidence < minConfidence) {
      continue;
    }

    const boxW = line.bbox.x1 - line.bbox.x0;
    const boxH = line.bbox.y1 - line.bbox.y0;
    if (boxW < minWidthPx || boxH < minHeightPx) continue;

    const aspect = boxW / boxH;
    if (aspect < minAspectRatio || aspect > maxAspectRatio) continue;

    const relX0 = clamp01(line.bbox.x0 / canvasSize.width);
    const relY0 = clamp01(line.bbox.y0 / canvasSize.height);
    const relX1 = clamp01(line.bbox.x1 / canvasSize.width);
    const relY1 = clamp01(line.bbox.y1 / canvasSize.height);

    const x = clamp01(roi.x + relX0 * roi.width);
    const y = clamp01(roi.y + relY0 * roi.height);
    const width = Math.max(0.01, Math.min(1 - x, (relX1 - relX0) * roi.width));
    const height = Math.max(0.01, Math.min(1 - y, (relY1 - relY0) * roi.height));

    results.push({
      text,
      confidence: clamp01(line.confidence / 100),
      box: { x, y, width, height },
    });
  }

  return results;
}
