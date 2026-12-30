import { describe, expect, it } from 'vitest';
import {
  detectEmergencyInCandidates,
  getEmergencyLabel,
  isEmergencyCategory,
} from '../emergencyVehicle';

describe('emergencyVehicle', () => {
  it('detects police markings including OCR misread P0L1S', () => {
    const res1 = detectEmergencyInCandidates([
      { text: 'POLIS', confidence: 0.92, box: { x: 0.2, y: 0.3, width: 0.4, height: 0.1 } },
    ]);
    expect(res1?.isEmergency).toBe(true);
    expect(res1?.type).toBe('police');
    expect(res1?.label).toBe('Polis');
    expect(res1?.box?.x).toBe(0.2);

    expect(detectEmergencyInCandidates([{ text: 'POLISEN' }])?.type).toBe('police');
    expect(detectEmergencyInCandidates([{ text: 'P0L1S' }])?.type).toBe('police');
  });

  it('detects ambulance, fire, customs, coastguard, guard, and military markings', () => {
    expect(detectEmergencyInCandidates([{ text: 'AMBULANS' }])?.type).toBe('ambulance');
    expect(detectEmergencyInCandidates([{ text: 'RÄDDNINGSTJÄNST' }])?.type).toBe('fire');
    expect(detectEmergencyInCandidates([{ text: 'BRANDKÅR' }])?.type).toBe('fire');
    expect(detectEmergencyInCandidates([{ text: 'TULLVERKET' }])?.type).toBe('customs');
    expect(detectEmergencyInCandidates([{ text: 'TULLEN' }])?.type).toBe('customs');
    expect(detectEmergencyInCandidates([{ text: 'KUSTBEVAKNINGEN' }])?.type).toBe('coastguard');
    expect(detectEmergencyInCandidates([{ text: 'ORDNINGSVAKT' }])?.type).toBe('guard');
    expect(detectEmergencyInCandidates([{ text: 'SKYDDSVAKT' }])?.type).toBe('guard');
    expect(detectEmergencyInCandidates([{ text: 'FÖRSVARSMAKTEN' }])?.type).toBe('military');
    expect(detectEmergencyInCandidates([{ text: 'MILITÄRPOLIS' }])?.type).toBe('military');
    expect(detectEmergencyInCandidates([{ text: 'HEMVÄRNET' }])?.type).toBe('military');
    expect(detectEmergencyInCandidates([{ text: 'UTRYCKNING' }])?.type).toBe('emergency');
  });

  it('ignores low-confidence detections and ordinary vehicle text', () => {
    expect(detectEmergencyInCandidates([{ text: 'POLIS', confidence: 0.35 }])).toBeNull();
    expect(
      detectEmergencyInCandidates([
        { text: 'VOLVO' },
        { text: 'ABC 123' },
        { text: 'PARKERING' },
        { text: 'TAXI' },
      ])
    ).toBeNull();
  });

  it('classifies emergency categories and Swedish labels correctly', () => {
    expect(isEmergencyCategory('general')).toBe(false);
    expect(isEmergencyCategory('customs')).toBe(true);
    expect(isEmergencyCategory('coastguard')).toBe(true);
    expect(isEmergencyCategory('guard')).toBe(true);
    expect(isEmergencyCategory('military')).toBe(true);
    expect(getEmergencyLabel('customs')).toBe('Tullverket');
    expect(getEmergencyLabel('coastguard')).toBe('Kustbevakningen');
    expect(getEmergencyLabel('guard')).toBe('Ordningsvakt');
    expect(getEmergencyLabel('military')).toBe('Försvarsmakten');
  });
});
