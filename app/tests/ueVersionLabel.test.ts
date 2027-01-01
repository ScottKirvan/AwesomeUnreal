import { describe, expect, it } from 'vitest';
import { ueVersionLabel, ueVersionsLabel } from '../src/lib/ueVersionLabel.js';

describe('ueVersionLabel', () => {
  it('given a bare engine version, then it is prefixed with UE', () => {
    expect(ueVersionLabel('5.4')).toBe('UE 5.4');
    expect(ueVersionLabel('4.27')).toBe('UE 4.27');
  });

  it('given a catalog label that already names UE, then it is shown as it is', () => {
    expect(ueVersionLabel('UE5')).toBe('UE5');
    expect(ueVersionLabel('UE4')).toBe('UE4');
  });

  it('given a label naming UE in another case or with a space, then UE is not repeated', () => {
    expect(ueVersionLabel('ue5')).toBe('ue5');
    expect(ueVersionLabel('UE 5.3')).toBe('UE 5.3');
  });

  it('given surrounding whitespace, then it is trimmed', () => {
    expect(ueVersionLabel('  5.5 ')).toBe('UE 5.5');
  });
});

describe('ueVersionsLabel', () => {
  it('given several versions, then each is labelled and they are joined with commas', () => {
    expect(ueVersionsLabel(['5.5', '5.4'])).toBe('UE 5.5, UE 5.4');
  });

  it('given a list mixing catalog labels and bare versions, then UE is never repeated', () => {
    expect(ueVersionsLabel(['UE5', '5.4'])).toBe('UE5, UE 5.4');
  });

  it('given no versions, then the label is empty', () => {
    expect(ueVersionsLabel([])).toBe('');
  });
});
