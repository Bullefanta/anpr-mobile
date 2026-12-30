import { describe, expect, it } from 'vitest';
import {
  mapMlKitResultToCandidates,
  normalizeMlKitBox,
} from '../ocrMapper';

describe('ocrMapper', () => {
  it('normalizes pixel corners to top-left 0..1 box', () => {
    const box = normalizeMlKitBox(
      undefined,
      [
        { x: 320, y: 180 },
        { x: 640, y: 180 },
        { x: 640, y: 252 },
        { x: 320, y: 252 },
      ],
      { width: 1280, height: 720 }
    );
    expect(box?.x).toBeCloseTo(0.25);
    expect(box?.y).toBeCloseTo(0.25);
    expect(box?.width).toBeCloseTo(0.25);
    expect(box?.height).toBeCloseTo(0.1);
  });

  it('handles swapped top/bottom labels from MLKit iOS adapter bounds', () => {
    const box = normalizeMlKitBox(
      {
        left: 256,
        right: 768,
        // Intentionally swapped as seen in MLKitTextAdapter.swift
        top: 504,
        bottom: 360,
        width: 512,
        height: 144,
      },
      undefined,
      { width: 1280, height: 720 }
    );
    expect(box?.x).toBeCloseTo(0.2);
    expect(box?.y).toBeCloseTo(0.5);
    expect(box?.width).toBeCloseTo(0.4);
    expect(box?.height).toBeCloseTo(0.2);
  });

  it('passes through already-normalized coordinates', () => {
    const box = normalizeMlKitBox(
      { x: 0.2, y: 0.4, width: 0.5, height: 0.1 },
      undefined,
      { width: 1280, height: 720 }
    );
    expect(box?.x).toBeCloseTo(0.2);
    expect(box?.y).toBeCloseTo(0.4);
    expect(box?.width).toBeCloseTo(0.5);
    expect(box?.height).toBeCloseTo(0.1);
  });

  it('flattens ML Kit lines and blocks into OCR candidates', () => {
    const candidates = mapMlKitResultToCandidates(
      {
        text: 'S ABC\n123',
        blocks: [
          {
            text: 'ABC\n123',
            corners: [
              { x: 100, y: 200 },
              { x: 300, y: 200 },
              { x: 300, y: 280 },
              { x: 100, y: 280 },
            ],
            lines: [
              {
                text: 'ABC',
                confidence: 0.91,
                corners: [
                  { x: 100, y: 200 },
                  { x: 300, y: 200 },
                  { x: 300, y: 240 },
                  { x: 100, y: 240 },
                ],
              },
              {
                text: '123',
                confidence: null,
                corners: [
                  { x: 100, y: 240 },
                  { x: 300, y: 240 },
                  { x: 300, y: 280 },
                  { x: 100, y: 280 },
                ],
              },
            ],
          },
        ],
      },
      { width: 1000, height: 1000 }
    );

    expect(candidates).toHaveLength(3);
    expect(candidates[0].text).toBe('ABC');
    expect(candidates[0].confidence).toBe(0.91);
    expect(candidates[1].text).toBe('123');
    expect(candidates[1].confidence).toBe(0.85);
    expect(candidates[2].text).toBe('ABC\n123');
    expect(candidates[2].box?.y).toBeCloseTo(0.2);
  });
});
