import type { NormalizedBox, OcrCandidate } from './types';

export interface MlKitCorner {
  x: number;
  y: number;
}

export interface MlKitBoundingBox {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

export interface MlKitLine {
  text: string;
  bounds?: MlKitBoundingBox;
  corners?: MlKitCorner[];
  confidence?: number | null;
}

export interface MlKitBlock {
  text: string;
  bounds?: MlKitBoundingBox;
  corners?: MlKitCorner[];
  lines?: MlKitLine[];
}

export interface MlKitTextResult {
  text?: string;
  blocks?: MlKitBlock[];
}

export interface FrameSize {
  width: number;
  height: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Converts ML Kit corner points or bounding box (in pixel coordinates relative
 * to `frameSize`) into a normalized top-left `NormalizedBox` (0..1).
 *
 * Prefers `corners` because react-native-vision-camera-mlkit's iOS adapter
 * swaps the `top`/`bottom` property labels on `bounds`, whereas `corners` come
 * directly from MLKit's CGRect cornerPoints.
 */
export function normalizeMlKitBox(
  bounds: MlKitBoundingBox | undefined,
  corners: MlKitCorner[] | undefined,
  frameSize: FrameSize
): NormalizedBox | undefined {
  if (frameSize.width <= 0 || frameSize.height <= 0) return undefined;

  let minX: number;
  let minY: number;
  let maxX: number;
  let maxY: number;

  if (corners && corners.length >= 2) {
    const xs = corners.map((c) => c.x).filter(Number.isFinite);
    const ys = corners.map((c) => c.y).filter(Number.isFinite);
    if (xs.length >= 2 && ys.length >= 2) {
      minX = Math.min(...xs);
      maxX = Math.max(...xs);
      minY = Math.min(...ys);
      maxY = Math.max(...ys);
    } else {
      return undefined;
    }
  } else if (bounds) {
    const hasLeftRight =
      typeof bounds.left === 'number' && typeof bounds.right === 'number';
    const hasTopBottom =
      typeof bounds.top === 'number' && typeof bounds.bottom === 'number';

    if (hasLeftRight && hasTopBottom) {
      minX = Math.min(bounds.left!, bounds.right!);
      maxX = Math.max(bounds.left!, bounds.right!);
      minY = Math.min(bounds.top!, bounds.bottom!);
      maxY = Math.max(bounds.top!, bounds.bottom!);
    } else if (
      typeof bounds.x === 'number' &&
      typeof bounds.y === 'number' &&
      typeof bounds.width === 'number' &&
      typeof bounds.height === 'number'
    ) {
      minX = bounds.x;
      minY = bounds.y;
      maxX = bounds.x + bounds.width;
      maxY = bounds.y + bounds.height;
    } else {
      return undefined;
    }
  } else {
    return undefined;
  }

  // If coordinates are already normalized (0..1.01) pass them through directly
  const alreadyNormalized =
    maxX <= 1.01 && maxY <= 1.01 && minX >= -0.01 && minY >= -0.01;
  const x = clamp01(alreadyNormalized ? minX : minX / frameSize.width);
  const y = clamp01(alreadyNormalized ? minY : minY / frameSize.height);
  const right = clamp01(alreadyNormalized ? maxX : maxX / frameSize.width);
  const bottom = clamp01(alreadyNormalized ? maxY : maxY / frameSize.height);

  const width = Math.max(0.01, right - x);
  const height = Math.max(0.01, bottom - y);
  return { x, y, width, height };
}

/**
 * Flattens ML Kit OCR output into `OcrCandidate[]` with normalized boxes.
 * Emits both individual lines and multi-line blocks (so a two-row or slightly
 * split plate like "ABC\n123" is still captured).
 */
export function mapMlKitResultToCandidates(
  result: MlKitTextResult | null | undefined,
  frameSize: FrameSize
): OcrCandidate[] {
  if (!result?.blocks || result.blocks.length === 0) return [];

  const candidates: OcrCandidate[] = [];

  for (const block of result.blocks) {
    if (block.lines && block.lines.length > 0) {
      for (const line of block.lines) {
        if (!line.text?.trim()) continue;
        candidates.push({
          text: line.text.trim(),
          box: normalizeMlKitBox(line.bounds, line.corners, frameSize),
          confidence:
            typeof line.confidence === 'number' && Number.isFinite(line.confidence)
              ? line.confidence
              : 0.85,
        });
      }
    }

    if (block.text?.trim()) {
      candidates.push({
        text: block.text.trim(),
        box: normalizeMlKitBox(block.bounds, block.corners, frameSize),
        confidence: 0.8,
      });
    }
  }

  return candidates;
}
