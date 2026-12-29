import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOnboardingChecklist, type OnboardingFacts } from '../../supabase/functions/revenue-api/_shared/onboarding.ts';

const empty = (): OnboardingFacts => ({
  hotel: { id: 'h', organizationId: 'o', name: 'Hôtel', city: 'Lyon', country: 'France', address: null, groupName: null, stars: null, segment: null, timezone: 'Europe/Paris', currency: 'EUR', roomCount: null, rateFloor: null, rateCeiling: null, maxRateChangePct: null, updatedAt: '2026-01-01T00:00:00Z' },
  parameters: null, roomTypes: [], ratePlans: [], competitors: [], connections: [],
  imports: { jobs: 0, historical: 0, lastAt: null, reservations: 0, historyDays: 0 }, progress: null, canManage: true, asOf: '2026-01-01T00:00:00Z',
});
const status = (f: OnboardingFacts, id: string) => buildOnboardingChecklist(f).steps.find((s) => s.id === id)!.status;
const complete = (): OnboardingFacts => {
  const f = empty();
  f.hotel = { ...f.hotel, address: '1 rue du Test', roomCount: 30, rateFloor: 80, rateCeiling: 300 };
  f.roomTypes = [{ code: 'STD', name: 'Standard', capacity: 2, roomsCount: 30 }];
  f.ratePlans = [{ code: 'BAR', name: 'Flexible', refundable: true, mealPlan: null }];
  return f;
};
const progress = (patch: Partial<NonNullable<OnboardingFacts['progress']>>) => ({ currentStep: 'compset' as const, notApplicable: {}, declaredSources: [], version: 1, updatedAt: '', ...patch });

test('hôtel vide : rien n’est prêt, la première étape incomplète est la capacité', () => {
  const c = buildOnboardingChecklist(empty());
  assert.equal(c.ready, false);
  assert.equal(c.doneCount, 0);
  assert.equal(c.nextStep, 'capacity'); // identité « à vérifier » : l'adresse manque, sans bloquer
  assert.equal(status(empty(), 'identity'), 'attention');
});

test('les étapes facultatives ne bloquent pas l’état prêt', () => {
  const c = buildOnboardingChecklist(complete());
  assert.equal(c.ready, true);
  assert.equal(c.doneCount, 5);
  assert.equal(c.nextStep, 'compset');
});

test('une typologie incohérente avec la capacité est signalée, pas validée', () => {
  const f = complete();
  f.roomTypes[0].roomsCount = 20;
  assert.equal(status(f, 'room_types'), 'attention');
  f.roomTypes[0].roomsCount = null;
  assert.equal(status(f, 'room_types'), 'attention');
});

test('le profil de paramètres prime sur la fiche pour les bornes', () => {
  const f = complete();
  f.parameters = { floor: 90, ceiling: 250, maxChangePct: null };
  assert.match(buildOnboardingChecklist(f).steps.find((s) => s.id === 'bounds')!.detail, /90 à 250 EUR/);
  f.parameters = null; f.hotel.rateCeiling = null;
  assert.equal(status(f, 'bounds'), 'todo');
});

test('seules les étapes facultatives peuvent être écartées', () => {
  const f = empty();
  f.progress = progress({ notApplicable: { compset: 'Aucun comparable', capacity: 'non' } });
  assert.equal(status(f, 'compset'), 'not_applicable');
  assert.equal(status(f, 'capacity'), 'todo');
  f.competitors = ['A', 'B', 'C'].map((name) => ({ name, stars: null }));
  assert.equal(status(f, 'compset'), 'done'); // les données priment sur la mise à l'écart
});

test('un import sans réservation ni historique ne vaut pas un premier import', () => {
  const f = empty();
  f.imports.jobs = 2;
  assert.equal(status(f, 'first_import'), 'attention');
  f.imports.historyDays = 12;
  assert.equal(status(f, 'first_import'), 'done');
});

test('une source déclarée n’est jamais présentée comme connectée', () => {
  const f = empty();
  f.progress = progress({ declaredSources: [{ kind: 'pms', name: 'PMS Essai', mode: 'api_planned' }] });
  assert.match(buildOnboardingChecklist(f).steps.find((s) => s.id === 'sources')!.detail, /Aucune connexion automatique active/);
});
