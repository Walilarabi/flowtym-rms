import type { Answer } from '../../../supabase/functions/revenue-api/_shared/assistantComposer.ts';
export type { Answer, SectionKey } from '../../../supabase/functions/revenue-api/_shared/assistantComposer.ts';
export type Feedback = 'useful' | 'not_useful' | null;
/** `id` : identifiant enregistré, ou clé locale quand l'enregistrement a échoué. */
export type Exchange = { id: string; question: string; answer: Answer; copyText: string; feedback: Feedback; feedbackNote: string | null; createdAt: string | null; saved: boolean };
export type Conversation = { id: string; title: string; createdAt: string };
export type Suggestion = { question: string; why: string };
