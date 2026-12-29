import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { EXPORT_DATASETS, csvCell, neutralizeFormula, toCsv, toXlsx } from './ingestion/exportData';
import { issuesToCsv } from './ingestion/importPreview';
import { declaredUnzippedSize, readJson, readTabularFile, readWorkbook } from './ingestion/tabularReader';

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

test('CSV : formules neutralisées, nombres négatifs intacts, séparateur et guillemets échappés', () => {
  for (const x of ['=1+1', '+cmd|x', '-2+3', '@SUM(A1)', '\t=1', ' =1']) assert.equal(neutralizeFormula(x), `'${x}`);
  for (const x of ['-12,5', '+3', 'Chambre - vue', 'a=b', '']) assert.equal(neutralizeFormula(x), x);
  assert.equal(csvCell('=HYPERLINK("x";"y")'), `"'=HYPERLINK(""x"";""y"")"`);
  assert.equal(csvCell(-12.5), '-12,5');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(NaN), '');
});

test('rapport d’anomalies : la valeur lue dans le fichier ne peut pas devenir une formule', () => {
  const csv = issuesToCsv([{ rowNumber: 2, severity: 'error', code: 'x', message: 'm', rawValue: '=cmd()' } as never]);
  assert.ok(csv.includes(";'=cmd()"));
});

test('XLSX : texte jamais typé formule, relecture à l’identique, provenance dans une feuille à part', () => {
  const cols = [{ header: 'A', value: (r: { a: string; n: number }) => r.a }, { header: 'N', value: (r: { a: string; n: number }) => r.n }];
  const out = toXlsx([{ a: '=1+1', n: -3.5 }], cols, 'Test: [1]', ['Source']);
  const book = XLSX.read(out, { type: 'array' }), s = book.Sheets[book.SheetNames[0]];
  assert.deepEqual([s.A2.t, s.A2.v, s.A2.f, s.B2.v], ['s', '=1+1', undefined, -3.5]);
  assert.equal(readWorkbook(out).sheets.length, 1);
});

test('CSV exporté : relu par l’import avec les mêmes colonnes', () => {
  const d = EXPORT_DATASETS.find((x) => x.id === 'compset')!;
  const csv = toCsv([{ stay_date: '2027-01-02', competitor_name: 'Hôtel; Été', rate_amount: '129.50', currency: 'EUR', refundable: true }], d.columns);
  const t = readTabularFile(new TextEncoder().encode(csv), 'x.csv').sheets[0];
  assert.deepEqual(t.headers, d.columns.map((c) => c.header));
  assert.deepEqual(t.rows[0].slice(0, 3), ['2027-01-02', 'Hôtel; Été', '129,5']);
});

test('exports : ni contenu brut ni identité de client', () => {
  for (const d of EXPORT_DATASETS) assert.doesNotMatch(d.select, /raw_|guest_name|email|phone/);
});

test('JSON : un champ présent seulement après 500 lignes est lu ; entrée non objet refusée', () => {
  const rows = Array.from({ length: 700 }, (_, i) => (i === 650 ? { a: i, tardif: 'oui' } : { a: i }));
  const s = readJson(bytes(rows)).sheets[0];
  assert.deepEqual(s.headers, ['a', 'tardif']);
  assert.equal(s.rows[650][1], 'oui');
  assert.throws(() => readJson(bytes([{ a: 1 }, null])), /Entrée 2/);
});

test('XLSX : taille décompressée annoncée lue, classeur démesuré refusé avant décompression', () => {
  const out = toXlsx([{ a: 1 }], [{ header: 'A', value: (r: { a: number }) => r.a }], 'S');
  assert.ok(declaredUnzippedSize(out)! > 500);
  assert.equal(declaredUnzippedSize(new Uint8Array([1, 2, 3])), null);
  const v = new DataView(out.buffer, out.byteOffset);
  for (let i = 0; i < out.length - 4; i++) if (v.getUint32(i, true) === 0x02014b50) { v.setUint32(i + 24, 300 * 1024 * 1024, true); break; }
  assert.throws(() => readWorkbook(out), /250 Mo/);
});
