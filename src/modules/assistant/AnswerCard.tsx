import React, { useState } from 'react';
import { ArrowUpRight, Check, Copy, ThumbsDown, ThumbsUp } from 'lucide-react';
import { Badge, buttonClass, cx, type Tone } from '../../components/ui/primitives';
import { dateFr, dateTimeFr, ScrollTable, table } from '../commercial/ui';
import type { NavTab } from '../../components/layout/Sidebar';
import type { Answer, Exchange, Feedback, SectionKey } from './types';

const NATURE: Record<Answer['facts'][number]['nature'], string> = { observed: 'Observé', computed: 'Calculé', forecast: 'Prévision', hypothesis: 'Hypothèse', recommendation: 'Recommandation', decision: 'Réglage de l’hôtel' };
const CONFIDENCE: Record<'élevé' | 'moyen' | 'faible', Tone> = { élevé: 'positive', moyen: 'warning', faible: 'negative' };
const CONFIDENCE_LABEL = { élevé: 'élevée', moyen: 'moyenne', faible: 'faible' } as const;
const MARKER: Record<SectionKey, string> = { facts: 'border-slate-400', calculations: 'border-slate-400', forecasts: 'border-violet-400', hypotheses: 'border-amber-400', recommendations: 'border-violet-600' };
const periodOf = (f: Answer['facts'][number]) => !f.from ? '–' : !f.to || f.from === f.to ? dateFr(f.from) : `${dateFr(f.from)} au ${dateFr(f.to)}`;
const heading = 'text-xs font-semibold text-slate-600 dark:text-slate-300';

function Sources({ answer }: { answer: Answer }) {
  if (!answer.facts.length) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer rounded text-xs font-semibold text-violet-700 hover:underline focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">Chiffres et sources ({answer.facts.length})</summary>
      <div className="mt-2">
        <ScrollTable label="Chiffres cités et leurs sources">
          <thead><tr>{['Chiffre', 'Valeur', 'Nature', 'Période', 'Source'].map((h, i) => <th key={h} scope="col" className={i === 1 ? table.th : table.thLeft}>{h}</th>)}</tr></thead>
          <tbody>{answer.facts.map((f) => (
            <tr key={f.id}>
              <th scope="row" className={cx(table.rowHead, '!whitespace-normal min-w-44')}>{f.label}</th>
              <td className={table.td}>{f.text ?? 'Inconnu'}</td>
              <td className={cx(table.td, '!text-left')}>{NATURE[f.nature]}</td>
              <td className={cx(table.td, '!text-left')}>{periodOf(f)}</td>
              <td className={cx(table.td, '!text-left !whitespace-normal min-w-48 [overflow-wrap:anywhere]')}>{f.source ?? 'Non précisée'}{f.as_of && <span className="block text-xs text-slate-500 dark:text-slate-400">Données du {dateTimeFr(f.as_of)}</span>}</td>
            </tr>
          ))}</tbody>
        </ScrollTable>
      </div>
    </details>
  );
}

function FeedbackBar({ exchange, onFeedback }: { exchange: Exchange; onFeedback: (value: Feedback, note: string) => Promise<void> }) {
  const [note, setNote] = useState(exchange.feedbackNote ?? ''), [busy, setBusy] = useState(false);
  const send = async (v: Feedback) => { setBusy(true); try { await onFeedback(v, v === 'not_useful' ? note : ''); } finally { setBusy(false); } };
  const button = (v: 'useful' | 'not_useful', label: string, Icon: typeof ThumbsUp) => (
    <button type="button" disabled={busy} aria-pressed={exchange.feedback === v} onClick={() => void send(exchange.feedback === v ? null : v)}
      className={cx('inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50',
        exchange.feedback === v ? 'border-violet-500 bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200' : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800')}><Icon size={14} aria-hidden />{label}</button>
  );
  return (
    <>
      <div role="group" aria-label="Votre avis sur cette réponse" className="flex gap-2">{button('useful', 'Utile', ThumbsUp)}{button('not_useful', 'Pas utile', ThumbsDown)}</div>
      {exchange.feedback === 'not_useful' && (
        <form className="flex w-full flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void send('not_useful'); }}>
          <label className="sr-only" htmlFor={`note-${exchange.id}`}>Ce qui n’allait pas</label>
          <input id={`note-${exchange.id}`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ce qui n’allait pas (facultatif)" className="h-8 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400" />
          <button type="submit" disabled={busy || note.trim() === (exchange.feedbackNote ?? '')} className={cx(buttonClass.secondary, '!py-1 !text-xs')}>Enregistrer</button>
        </form>
      )}
    </>
  );
}

export default function AnswerCard({ exchange, latest, onNavigate, onAsk, onFeedback, onCopied }: {
  exchange: Exchange; latest: boolean; onNavigate: (tab: NavTab) => void; onAsk: (question: string) => void; onFeedback: (value: Feedback, note: string) => Promise<void>; onCopied: (ok: boolean) => void;
}) {
  const a = exchange.answer, [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(exchange.copyText); setCopied(true); setTimeout(() => setCopied(false), 2000); onCopied(true); } catch { onCopied(false); } };
  const proposed = new Set(a.proposals.map((p) => p.tab));
  return (
    <article aria-label={`Réponse à : ${exchange.question}`} className="space-y-4">
      <div className="flex justify-end"><p className="max-w-[85%] break-words rounded-2xl bg-slate-100 px-4 py-2 text-sm text-slate-900 dark:bg-slate-800 dark:text-slate-100"><span className="sr-only">Question : </span>{exchange.question}</p></div>
      <div className="space-y-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={heading}>{a.title}</h3>
            {a.confidence && <Badge tone={CONFIDENCE[a.confidence.level]}>Confiance {CONFIDENCE_LABEL[a.confidence.level]}</Badge>}
            {a.synthetic && <Badge>Données de démonstration</Badge>}
          </div>
          <p className="mt-1.5 max-w-[70ch] break-words text-base font-semibold leading-snug tabular-nums text-slate-900 dark:text-white">{a.headline.text}</p>
          {a.period && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Période : {a.period.label}{a.period.from !== a.period.to && ` (${dateFr(a.period.from)} au ${dateFr(a.period.to)})`}</p>}
        </div>
        {a.sections.map((s) => (
          <section key={s.key}>
            <h4 className={heading}>{s.title}</h4>
            <ul className={cx('mt-1.5 space-y-1 border-l-2 pl-3', MARKER[s.key])}>{s.statements.map((x, i) => <li key={i} className="max-w-[75ch] break-words text-sm leading-relaxed tabular-nums text-slate-700 dark:text-slate-200">{x.text}</li>)}</ul>
          </section>
        ))}
        {a.missing.length > 0 && (
          <section>
            <h4 className={heading}>Données manquantes</h4>
            <ul className="mt-1.5 space-y-1 border-l-2 border-rose-400 pl-3">{a.missing.map((m) => <li key={`${m.field}${m.reason}`} className="max-w-[75ch] break-words text-sm leading-relaxed text-slate-700 dark:text-slate-200"><span className="font-medium">{m.field}</span> : {m.reason}</li>)}</ul>
          </section>
        )}
        {(a.confidence || a.notes.length > 0) && (
          <ul className="max-w-[75ch] space-y-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {a.confidence && <li>Niveau de confiance : {a.confidence.reasons.join(' ')}</li>}
            {a.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
        <Sources answer={a} />
        {(a.proposals.length > 0 || a.links.length > 0) && (
          <div className="flex flex-wrap gap-2">
            {a.proposals.map((p) => <button key={p.label} type="button" onClick={() => onNavigate(p.tab as NavTab)} className={cx(buttonClass.primary, '!text-left !text-xs')}>{p.label}<ArrowUpRight size={14} className="shrink-0" aria-hidden /></button>)}
            {a.links.filter((l) => !proposed.has(l.tab)).map((l) => <button key={l.tab} type="button" onClick={() => onNavigate(l.tab as NavTab)} className={cx(buttonClass.secondary, '!text-left !text-xs')}>{l.label}<ArrowUpRight size={14} className="shrink-0" aria-hidden /></button>)}
          </div>
        )}
        {latest && a.suggestions.length > 0 && (
          <div>
            <h4 className={heading}>{a.kind === 'answer' ? 'Pour continuer' : 'Questions proposées'}</h4>
            <ul className="mt-1 flex flex-col items-start gap-1">{a.suggestions.map((q) => <li key={q}><button type="button" onClick={() => onAsk(q)} className={cx(buttonClass.link, 'min-h-6 text-left !text-sm !font-medium')}>{q}</button></li>)}</ul>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <button type="button" onClick={() => void copy()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{copied ? 'Copié' : 'Copier'}</button>
          {exchange.saved ? <FeedbackBar exchange={exchange} onFeedback={onFeedback} /> : <p className="text-xs text-amber-800 dark:text-amber-300">Réponse non enregistrée dans votre historique.</p>}
          {exchange.createdAt && <p className="ml-auto text-xs text-slate-500 dark:text-slate-400">{dateTimeFr(exchange.createdAt)}</p>}
        </div>
      </div>
    </article>
  );
}
