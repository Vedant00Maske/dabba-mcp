import { describe, expect, it } from 'vitest';
import { parseDishName, parseOpenHours, slugify } from '@twiggy/shared';

describe('parseDishName', () => {
  it.each([
    ['Mysore Masala Dosa', { family: 'Mysore Masala Dosa', size: 'standard', style: null }],
    ['Rava Upma (Regular)', { family: 'Rava Upma', size: 'regular', style: null }],
    ['Gulab Jamun (Large)', { family: 'Gulab Jamun', size: 'large', style: null }],
    ['Veg Thali (Combo)', { family: 'Veg Thali', size: 'combo', style: null }],
    ['Dal Makhani (Special)', { family: 'Dal Makhani', size: 'special', style: null }],
    ['Fish Fry (Coastal)', { family: 'Fish Fry', size: 'standard', style: 'coastal' }],
    ['Crab Masala (Coastal) (Large)', { family: 'Crab Masala', size: 'large', style: 'coastal' }],
  ])('%s', (name, want) => expect(parseDishName(name)).toEqual(want));

  it('throws on an unknown suffix', () => {
    expect(() => parseDishName('Dosa (Mini)')).toThrow(/Unknown/);
  });
  it('throws on a repeated size', () => {
    expect(() => parseDishName('Dosa (Large) (Regular)')).toThrow(/repeated/);
  });
});

describe('slugify', () => {
  it('makes stable family ids', () => {
    expect(slugify('Paneer Butter Masala')).toBe('paneer-butter-masala');
    expect(slugify('  Pav  Bhaji! ')).toBe('pav-bhaji');
  });
});

describe('parseOpenHours', () => {
  it('parses daytime hours', () => {
    expect(parseOpenHours('10:00-23:00')).toEqual({
      opensAt: '10:00',
      closesAt: '23:00',
      overnight: false,
    });
  });
  it('detects overnight hours', () => {
    expect(parseOpenHours('18:00-02:00')).toEqual({
      opensAt: '18:00',
      closesAt: '02:00',
      overnight: true,
    });
  });
  it.each(['10:00', '25:00-23:00', '10:61-23:00', '10-23'])('rejects %s', (raw) => {
    expect(() => parseOpenHours(raw)).toThrow();
  });
});
