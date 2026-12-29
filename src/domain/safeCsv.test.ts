import assert from 'node:assert/strict';
import test from 'node:test';
import { csvCell, toCsv } from './safeCsv.ts';

test('CSV : les textes ne deviennent jamais des formules', () => {
  for (const s of ['=1+1', '+33', '-2', '@SUM(A1)', '\t=1', '\r=1', '  =cmd|x']) assert.ok(csvCell(s).replace(/^"/, '').startsWith("'"), JSON.stringify(s));
  assert.equal(csvCell('=HYPERLINK("a";"b")'), `"'=HYPERLINK(""a"";""b"")"`);
});
test('CSV : nombres, vides et échappement', () => {
  assert.equal(csvCell(-12.346), '-12,35'); assert.equal(csvCell(null), ''); assert.equal(csvCell(NaN), ''); assert.equal(csvCell(0), '0');
  assert.equal(toCsv([['a;b', 1], ['c', null]]), '\uFEFF"a;b";1\r\nc;\r\n');
});
