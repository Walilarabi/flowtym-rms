import type { DateAlternative, GroupAnalysis, ScenarioRow } from '../../../supabase/functions/revenue-api/_shared/groupDisplacement';
import { shiftDate } from '../../../supabase/functions/revenue-api/_shared/demandForecast';
import type { Tone } from '../../components/ui/primitives';
import { toNumber } from '../commercial/ui';

export type Status = 'inquiry' | 'offered' | 'option' | 'confirmed' | 'declined' | 'lost' | 'cancelled';
export type RoomType = { id: string; code: string; name: string; rooms_count: number | null };
export type RequestRow = {
  id: string; name: string; reference: string | null; arrival: string; departure: string; room_nights: number; peak_rooms: number; currency: string; proposed_rate: number | null;
  option_date: string | null; release_date: string | null; cutoff_date: string | null; status: Status; decision: Decision | null; decided_rate: number | null; decided_at: string | null; in_pms: boolean; version: number; inputs_version: number;
};
export type Decision = 'accept' | 'negotiate' | 'decline';
export type ListRow = RequestRow & { deadlines: Array<{ kind: 'option' | 'cutoff' | 'release'; date: string; days: number }>; analysis: { proposal: GroupAnalysis['proposal']; targetRate: number | null; createdAt: string; current: boolean } | null };
export type ListResponse = { today: string; currency: string; roomCount: number | null; canManage: boolean; roomTypes: RoomType[]; hotelDistributionPct: number | null; requests: ListRow[] };
export type AnalysisResult = {
  analysis: GroupAnalysis; scenarios: ScenarioRow[]; alternatives: DateAlternative[]; typeWarnings: string[];
  context: { computedAt: string; currency: string; transientAdr: number | null; rateVsTransientPct: number | null; distributionPct: number | null; distributionSource: string; forecastModel: string; reservationsSource: string | null; reservationsAsOf: string | null };
};
export type GroupEvent = { id: string; action: 'created' | 'updated' | 'status_changed' | 'decided'; version: number; reason: string | null; at: string; actor: string | null; status: Status; decision: Decision | null; rate: number | null; changed: string[] };
export type FullRequest = RequestRow & Record<string, unknown> & { blocks: Array<{ date: string; room_type_id: string | null; rooms: number }> };
export type DetailResponse = { request: FullRequest; analysis: { id: string; inputs_version: number; created_at: string; result: AnalysisResult } | null; events: GroupEvent[] };

export const STATUS: Record<Status, { label: string; tone: Tone }> = {
  inquiry: { label: 'Demande', tone: 'neutral' }, offered: { label: 'Proposition faite', tone: 'accent' }, option: { label: 'Option', tone: 'warning' },
  confirmed: { label: 'Confirmé', tone: 'positive' }, declined: { label: 'Refusé', tone: 'negative' }, lost: { label: 'Perdu', tone: 'neutral' }, cancelled: { label: 'Annulé', tone: 'neutral' },
};
export const PROPOSAL: Record<GroupAnalysis['proposal'], { label: string; tone: Tone }> = {
  accept: { label: 'Accepter', tone: 'positive' }, negotiate: { label: 'Renégocier', tone: 'warning' }, decline: { label: 'Refuser', tone: 'negative' }, insufficient: { label: 'Données insuffisantes', tone: 'neutral' },
};
export const DECISION: Record<Decision, string> = { accept: 'Accepter', negotiate: 'Renégocier', decline: 'Refuser' };
/** Mêmes transitions que la fonction SQL change_group_status, qui fait foi. */
export const NEXT: Record<Status, Status[]> = {
  inquiry: ['offered', 'option', 'confirmed', 'lost'], offered: ['option', 'confirmed', 'lost'], option: ['offered', 'confirmed', 'lost'],
  confirmed: ['cancelled'], declined: ['inquiry'], lost: ['inquiry'], cancelled: ['inquiry'],
};
export const OPEN: Status[] = ['inquiry', 'offered', 'option'];

export const TEXT_FIELDS = ['name', 'reference', 'arrival', 'departure', 'option_date', 'release_date', 'cutoff_date', 'deposit_terms', 'notes'] as const;
export const NUMBER_FIELDS = ['proposed_rate', 'free_room_nights', 'commission_pct', 'variable_cost_per_room', 'meals_revenue', 'meals_margin_pct', 'meeting_revenue', 'meeting_margin_pct', 'transient_distribution_pct', 'transient_ancillary_margin', 'max_negotiation_gap_pct'] as const;
export type FieldKey = (typeof TEXT_FIELDS)[number] | (typeof NUMBER_FIELDS)[number];
export const FIELD_LABELS: Record<string, string> = {
  name: 'Nom', reference: 'Référence', arrival: 'Arrivée', departure: 'Départ', option_date: "Date d'option", release_date: 'Rétrocession', cutoff_date: 'Liste des chambres', deposit_terms: 'Acompte', notes: 'Notes',
  proposed_rate: 'Tarif proposé', free_room_nights: 'Nuitées gratuites', commission_pct: 'Commission', variable_cost_per_room: 'Coût variable', meals_revenue: 'CA restauration', meals_margin_pct: 'Marge restauration',
  meeting_revenue: 'CA séminaire', meeting_margin_pct: 'Marge séminaire', transient_distribution_pct: 'Distribution des individuels', transient_ancillary_margin: 'Marge annexe', max_negotiation_gap_pct: 'Écart négociable',
  blocks: 'Chambres', in_pms: 'Présence au PMS', status: 'Statut', decision: 'Décision', decided_rate: 'Tarif retenu',
};
/** Saisie en cours : tout en texte, converti à l'envoi. Clé d'une cellule : « date|typologie » (vide = toutes). */
export type Draft = { fields: Record<FieldKey, string>; byType: boolean; cells: Record<string, string>; inPms: boolean };
export const cellKey = (date: string, type: string | null) => `${date}|${type ?? ''}`;

export const emptyDraft = (): Draft => ({ fields: { ...Object.fromEntries([...TEXT_FIELDS, ...NUMBER_FIELDS].map((k) => [k, ''])), max_negotiation_gap_pct: '25' } as Draft['fields'], byType: false, cells: {}, inPms: false });
export function draftFrom(r: FullRequest): Draft {
  const d = emptyDraft();
  for (const k of [...TEXT_FIELDS, ...NUMBER_FIELDS]) { const v = r[k]; d.fields[k] = v === null || v === undefined ? '' : String(v).replace('.', NUMBER_FIELDS.includes(k as never) ? ',' : '.'); }
  if (d.fields.free_room_nights === '0') d.fields.free_room_nights = '';
  d.byType = r.blocks.some((b) => b.room_type_id !== null);
  for (const b of r.blocks) d.cells[cellKey(b.date, b.room_type_id)] = String(b.rooms);
  d.inPms = r.in_pms;
  return d;
}
export function nightsOf(d: Draft): string[] {
  const { arrival, departure } = d.fields, out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arrival) || !/^\d{4}-\d{2}-\d{2}$/.test(departure)) return out;
  for (let x = arrival; x < departure && out.length < 62; x = shiftDate(x, 1)) out.push(x);
  return out;
}
export function toPayload(d: Draft): { payload: Record<string, unknown> } | { error: string } {
  const payload: Record<string, unknown> = { in_pms: d.inPms };
  for (const k of TEXT_FIELDS) payload[k] = d.fields[k].trim() || null;
  for (const k of NUMBER_FIELDS) {
    const v = toNumber(d.fields[k]);
    if (Number.isNaN(v)) return { error: `${FIELD_LABELS[k]} : nombre illisible` };
    payload[k] = v;
  }
  const blocks: Array<{ date: string; room_type_id: string | null; rooms: number }> = [];
  const nights = new Set(nightsOf(d));
  for (const [key, raw] of Object.entries(d.cells)) {
    const [date, type] = key.split('|'), rooms = toNumber(raw);
    if (!nights.has(date) || rooms === null || rooms === 0 || (type !== '') !== d.byType) continue;
    if (!Number.isInteger(rooms) || rooms < 0) return { error: `Nombre de chambres illisible le ${date.split('-').reverse().join('/')}` };
    blocks.push({ date, room_type_id: type || null, rooms });
  }
  payload.blocks = blocks;
  return { payload };
}
/** Décale tout le séjour : nuits du bloc comprises. Les échéances restent à revoir par l'utilisateur. */
export function shiftDraft(d: Draft, days: number): Draft {
  return { ...d, fields: { ...d.fields, arrival: shiftDate(d.fields.arrival, days), departure: shiftDate(d.fields.departure, days) },
    cells: Object.fromEntries(Object.entries(d.cells).map(([k, v]) => { const [date, type] = k.split('|'); return [`${shiftDate(date, days)}|${type}`, v]; })) };
}
