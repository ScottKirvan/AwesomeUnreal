import { describe, expect, it } from 'vitest';
import { serializeJsonForScript } from '../src/lib/jsonScript.js';

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

describe('serializeJsonForScript', () => {
  const hostile = {
    bio: '</script><script>alert(1)</script>',
    comment: '<!-- <script> -->',
    upper: '</SCRIPT >',
    amp: 'a & b > c',
    separators: `line${LS}para${PS}end`,
    nested: [{ name: '</ScRiPt>' }, 42, null, true],
  };

  it('given hostile strings, when serialized, then the output cannot close or comment out a script element', () => {
    const out = serializeJsonForScript(hostile);
    expect(out.toLowerCase()).not.toContain('</script');
    expect(out).not.toContain('<!--');
    expect(out).not.toContain('<');
    expect(out).not.toContain(LS);
    expect(out).not.toContain(PS);
  });

  it('given hostile strings, when parsed back with JSON.parse, then the data is identical', () => {
    expect(JSON.parse(serializeJsonForScript(hostile))).toEqual(hostile);
  });

  it('given plain data, when serialized, then it matches JSON.stringify', () => {
    const plain = { a: 1, b: ['x', 'y'], c: { d: false } };
    expect(serializeJsonForScript(plain)).toBe(JSON.stringify(plain));
  });
});
