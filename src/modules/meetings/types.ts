import type { MeetingSnapshot } from '../../../supabase/functions/revenue-api/_shared/meetingSnapshot';
import type { TeamMember } from '../alerts/types';
import type { Tone } from '../../components/ui/primitives';

export type { MeetingSnapshot };
export type Cadence = 'daily' | 'weekly' | 'monthly';
export type MeetingRow = { id: string; cadence: Cadence; meeting_date: string; title: string; status: 'draft' | 'prepared' | 'closed'; closed_at: string | null };
export type MeetingsResponse = { meetings: MeetingRow[]; openActions: number | null; today: string; canManage: boolean };
export type ActionStatus = 'todo' | 'in_progress' | 'done' | 'cancelled';
export type MeetingAction = { id: string; title: string; owner_user_id: string | null; ownerName: string | null; due_date: string | null; status: ActionStatus; progress_note: string | null; version: number; meetingTitle?: string; late?: boolean };
export type Decision = { id: string; title: string; detail: string | null; owner_user_id: string | null; ownerName: string | null; due_date: string | null; expected_impact: string | null };
export type Addendum = { id: string; body: string; authorName: string | null; created_at: string };
export type MeetingDetail = {
  meeting: MeetingRow & { participants: string | null; notes: string | null; version: number; closedByName: string | null };
  snapshot: MeetingSnapshot | null; snapshotAt: string | null; decisions: Decision[]; actions: MeetingAction[]; addenda: Addendum[]; followUp: MeetingAction[];
  closing: { actions: MeetingAction[]; decisions: Decision[] } | null; team: TeamMember[]; canManage: boolean;
};
export const CADENCE: Record<Cadence, string> = { daily: 'Quotidien', weekly: 'Hebdomadaire', monthly: 'Mensuel' };
export const ACTION_STATUS: Record<ActionStatus, { label: string; tone: Tone }> = { todo: { label: 'À faire', tone: 'neutral' }, in_progress: { label: 'En cours', tone: 'accent' }, done: { label: 'Terminée', tone: 'positive' }, cancelled: { label: 'Abandonnée', tone: 'neutral' } };
export const PERIOD_NATURE: Record<string, string> = { observed: 'Réalisé', on_the_books: 'Carnet à date', mixed: 'Réalisé et carnet' };
