import { describe, expect, it } from 'vitest';
import {
  mapSingleLineCropToCandidate,
  mapTesseractLinesToCandidates,
} from '../webOcrMapper';

describe('webOcrMapper', () => {
  it('maps valid plate-shaped ROI bboxes back to full-frame normalized coords', () => {
    const candidates = mapTesseractLinesToCandidates(
      [
        {
          text: '  S ABC 123  ',
          confidence: 88,
          bbox: { x0: 160, y0: 80, x1: 480, y1: 160 },
        },
        // Should be filtered: whitespace
        {
          text: '   ',
          confidence: 90,
          bbox: { x0: 0, y0: 0, x1: 200, y1: 60 },
        },
        // Should be filtered: low confidence floor noise
        {
          text: 'ABC 123',
          confidence: 40,
          bbox: { x0: 100, y0: 80, x1: 300, y1: 140 },
        },
        // Should be filtered: short 2-char noise like SS / EE / TT
        {
          text: 'SS',
          confidence: 92,
          bbox: { x0: 100, y0: 80, x1: 220, y1: 120 },
        },
        // Should be filtered: tiny speck box
        {
          text: 'ABC123',
          confidence: 90,
          bbox: { x0: 10, y0: 10, x1: 25, y1: 20 },
        },
        // Should be filtered: tall vertical blob
        {
          text: 'ABC123',
          confidence: 90,
          bbox: { x0: 50, y0: 10, x1: 70, y1: 110 },
        },
      ],
      { width: 640, height: 320 },
      { x: 0.1, y: 0.3, width: 0.8, height: 0.4 }
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0].text).toBe('S ABC 123');
    expect(candidates[0].confidence).toBeCloseTo(0.88);
    expect(candidates[0].box?.x).toBeCloseTo(0.3);
    expect(candidates[0].box?.y).toBeCloseTo(0.4);
    expect(candidates[0].box?.width).toBeCloseTo(0.4);
    expect(candidates[0].box?.height).toBeCloseTo(0.1);
  });

  it('filters single-line cropped OCR noise and keeps valid plates', () => {
    const box = { x: 0.2, y: 0.4, width: 0.5, height: 0.12 };
    expect(mapSingleLineCropToCandidate('SS', 92, box)).toBeNull();
    expect(mapSingleLineCropToCandidate('ABC 123', 45, box)).toBeNull();
    expect(mapSingleLineCropToCandidate('ABC 123', 84, box)).toEqual({
      text: 'ABC 123',
      confidence: 0.84,
      box,
    });
  });

  it('returns empty array when canvas size is invalid', () => {
    expect(
      mapTesseractLinesToCandidates(
        [{ text: 'ABC 123', confidence: 90, bbox: { x0: 0, y0: 0, x1: 200, y1: 50 } }],
        { width: 0, height: 100 },
        { x: 0, y: 0, width: 1, height: 1 }
      )
    ).toEqual([]);
  });
});
