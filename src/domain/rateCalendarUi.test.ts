import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationRows, safeText, toCsv } from '../modules/rateCalendar/publicationExport';
import { lockRanges } from '../modules/rateCalendar/LockDrawer';
import { heatScale, heatValue, periodOf, shiftAnchor } from '../modules/rateCalendar/calendarUi';
import { checkRatePlans, DEFAULT_SETTINGS } from '../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts';
import type { Cell } from '../modules/rateCalendar/types';

test("export : aucune cellule texte n'est interprétée comme une formule, nombres à la française", () => {
  assert.equal(safeText('=1+1'), "'=1+1"); assert.equal(safeText('@x'), "'@x"); assert.equal(safeText('CLA'), 'CLA');
  const line = { roomTypeCode: '=CMD()', ratePlanCode: 'BAR', stayDate: '2027-03-28', roomTypeId: 'r', ratePlanId: 'p', version: 1, currency: 'EUR', rate: 119.5, minStay: null, maxStay: null, cta: false, ctd: false, stop: true, pmsRate: null, pmsObservedAt: null, delta: null, errors: [], warnings: ['a "b"'], info: [] };
  const csv = toCsv(publicationRows([line])).split('\r\n')[1];
  assert.equal(csv, '"2027-03-28";"\'=CMD()";"BAR";"EUR";119,5;;;"non";"non";"oui";;;;"prêt à publier (simulation)";"a ""b"""');
});

test('verrous : nuits consécutives regroupées par typologie, changement d\'heure et 29 février compris', () => {
  const t = (roomTypeId: string, stayDate: string) => ({ roomTypeId, stayDate });
  assert.deepEqual(lockRanges([t('b', '2027-03-28'), t('a', '2028-03-01'), t('a', '2028-02-28'), t('a', '2028-02-29'), t('b', '2027-03-29'), t('b', '2027-03-31')]), [
    { roomTypeId: 'a', stayFrom: '2028-02-28', stayTo: '2028-03-01' }, { roomTypeId: 'b', stayFrom: '2027-03-28', stayTo: '2027-03-29' }, { roomTypeId: 'b', stayFrom: '2027-03-31', stayTo: '2027-03-31' }]);
});

test('périodes : semaine du lundi, année bissextile limitée à 366 nuits, mois suivant en décembre', () => {
  assert.deepEqual([periodOf('week', '2027-01-03').from, periodOf('week', '2027-01-03').to], ['2026-12-28', '2027-01-03']);
  assert.equal(periodOf('month', '2028-02-10').to, '2028-02-29');
  assert.deepEqual([periodOf('year', '2028-01-15').from, periodOf('year', '2028-01-15').to], ['2028-01-01', '2028-12-31']);
  assert.equal(shiftAnchor('month', '2026-12-31', 1), '2027-01-01'); assert.equal(shiftAnchor('month', '2027-01-31', -1), '2026-12-01');
});

test("couleurs : une donnée absente n'est jamais colorée comme un zéro", () => {
  const c = { rate: 100, recommendation: { id: 'x', rate: 125, confidence: 80, quality: 'valid' } } as Cell;
  assert.equal(heatValue('gapReco', c, undefined, undefined), -20); assert.equal(heatValue('gapCompset', c, undefined, undefined), null); assert.equal(heatValue('occupancy', c, undefined, undefined), null);
  const s = heatScale('occupancy', [0, null]);
  assert.notEqual(s.color(null), s.color(0));
  assert.equal(heatScale('rate', [170, 170]).legend.length, 2);
});

test('contrôles : un plan sans type précisé est signalé, pas ignoré', () => {
  const rule = { ratePlanId: 'n', code: 'NRF', name: 'n', isActive: true, planNature: 'independent' as const, referenceRatePlanId: null, calculationMode: null, variationValue: null, roundingRule: 'none' as const, floorAmount: null, ceilingAmount: null, relationActive: true };
  const base = { today: '2027-01-01', decimals: 2, rules: [rule], commissions: [], taxes: null, roomRanks: [], rates: [], referencePlanId: null };
  const flagged = (planType: 'other' | 'nrf') => checkRatePlans({ ...base, settings: new Map([['n', { ...DEFAULT_SETTINGS, planType }]]) }).some((i) => i.message.startsWith('Type non précisé pour NRF'));
  assert.equal(flagged('other'), true); assert.equal(flagged('nrf'), false);
});
