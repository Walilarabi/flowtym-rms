import React, { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, SendHorizontal } from 'lucide-react';
import { buttonClass, cx, PageHeader, Panel, Skeleton } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import { errorText, Notice } from '../commercial/ui';
import type { ModuleViewProps } from '../types';
import AnswerCard from './AnswerCard';
import HistoryPanel from './HistoryPanel';
import type { Answer, Conversation, Exchange, Feedback, Suggestion } from './types';

const MAX = 500;
type Asked = { question: string; answer: Answer; copyText: string; conversationId: string | null; messageId: string | null; saved: boolean };

/** Remonté à chaque changement d'hôtel : aucune réponse d'un hôtel ne reste affichée sous un autre. */
export default function AssistantView(props: ModuleViewProps) { return <Assistant key={props.hotel.id} {...props} />; }

function Assistant({ supabase, hotel, onNavigate, showToast }: ModuleViewProps) {
  const history = useLoad(() => hotelGet<{ conversations: Conversation[] }>(supabase, hotel.id, 'assistant/conversations'), [supabase, hotel.id]);
  const start = useLoad(() => hotelGet<{ suggestions: Suggestion[] }>(supabase, hotel.id, 'assistant/suggestions'), [supabase, hotel.id]);
  const [conversationId, setConversationId] = useState<string | null>(null), [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [question, setQuestion] = useState(''), [pending, setPending] = useState<string | null>(null), [opening, setOpening] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null), last = useRef<HTMLDivElement>(null), run = useRef(0);
  const working = pending !== null || opening;

  // La question posée, puis le haut de sa réponse, restent visibles.
  useEffect(() => { if (pending !== null || exchanges.length) last.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [pending, exchanges.length]);
  useEffect(() => () => { run.current++; }, []);

  const ask = async (text: string) => {
    const q = text.trim();
    if (q.length < 2 || working) return;
    const id = ++run.current;
    setProblem(null); setPending(q); setQuestion('');
    try {
      const r = await hotelPost<Asked>(supabase, hotel.id, 'assistant/ask', { question: q, conversationId });
      if (id !== run.current) return;
      setExchanges((l) => [...l, { id: r.messageId ?? `local-${id}`, question: r.question, answer: r.answer, copyText: r.copyText, feedback: null, feedbackNote: null, createdAt: new Date().toISOString(), saved: r.saved }]);
      if (r.conversationId !== conversationId) { setConversationId(r.conversationId); history.reload(); }
    } catch (e) { if (id === run.current) { setProblem(errorText(e)); setQuestion(q); } } finally { if (id === run.current) { setPending(null); input.current?.focus({ preventScroll: true }); } }
  };
  const reset = () => { run.current++; setConversationId(null); setExchanges([]); setProblem(null); setPending(null); setOpening(false); input.current?.focus(); };
  const open = async (cid: string) => {
    const id = ++run.current;
    setOpening(true); setPending(null); setProblem(null);
    try {
      const r = await hotelGet<{ messages: Array<Omit<Exchange, 'saved'>> }>(supabase, hotel.id, `assistant/conversations/${cid}`);
      if (id !== run.current) return;
      setConversationId(cid); setExchanges(r.messages.map((m) => ({ ...m, saved: true })));
    } catch (e) { if (id === run.current) setProblem(errorText(e)); } finally { if (id === run.current) setOpening(false); }
  };
  const erase = async (c: Conversation | null) => {
    if (!window.confirm(c ? `Effacer définitivement la conversation « ${c.title} » ?` : 'Effacer définitivement tout votre historique pour cet hôtel ?')) return;
    setBusy(true);
    try {
      await hotelPost(supabase, hotel.id, c ? `assistant/conversations/${c.id}/delete` : 'assistant/conversations/delete-all');
      if (!c || c.id === conversationId) reset();
      history.reload(); showToast(c ? 'Conversation effacée' : 'Historique effacé');
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  const feedback = async (m: Exchange, value: Feedback, note: string) => {
    try {
      await hotelPost(supabase, hotel.id, `assistant/messages/${m.id}/feedback`, { feedback: value, note });
      setExchanges((l) => l.map((x) => x.id === m.id ? { ...x, feedback: value, feedbackNote: value ? note.trim() || null : null } : x));
      if (value) showToast('Avis enregistré');
    } catch (e) { showToast(errorText(e)); }
  };

  return (
    <div className="space-y-5">
      <PageHeader eyebrow={hotel.name} title="Assistant RMS" description="Réponses tirées des chiffres de cet hôtel, avec leurs sources. L’assistant ne modifie rien."
        actions={exchanges.length > 0 && <button type="button" className={buttonClass.secondary} onClick={reset}><MessageSquarePlus size={16} aria-hidden />Nouvelle conversation</button>} />
      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <Panel bodyClassName="p-4 sm:p-5">
          <div className="space-y-8" aria-busy={working}>
            {opening ? <div role="status" className="space-y-3"><span className="sr-only">Ouverture de la conversation</span><Skeleton className="h-6 w-2/3" /><Skeleton className="h-32 w-full" /></div>
              : !exchanges.length && pending === null ? <Start state={start} onAsk={(q) => void ask(q)} />
              : exchanges.map((x, i) => <div key={x.id} ref={i === exchanges.length - 1 && pending === null ? last : undefined} className="scroll-mt-24"><AnswerCard exchange={x} latest={i === exchanges.length - 1 && pending === null} onNavigate={onNavigate} onAsk={(q) => void ask(q)} onFeedback={(v, n) => feedback(x, v, n)} onCopied={(ok) => { if (!ok) showToast('Copie refusée par le navigateur'); }} /></div>)}
            {pending !== null && (
              <div ref={last} className="scroll-mt-24 space-y-4">
                <div className="flex justify-end"><p className="max-w-[85%] break-words rounded-2xl bg-slate-100 px-4 py-2 text-sm text-slate-900 dark:bg-slate-800 dark:text-slate-100">{pending}</p></div>
                <div className="space-y-2"><p className="text-sm text-slate-500 dark:text-slate-400">Lecture des chiffres…</p><Skeleton className="h-5 w-3/4" /><Skeleton className="h-16 w-full" /></div>
              </div>
            )}
          </div>
          <p role="status" className="sr-only">{pending !== null ? 'Recherche de la réponse' : exchanges.length ? `Réponse : ${exchanges[exchanges.length - 1].answer.headline.text}` : ''}</p>
          <form className="mt-6 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800" onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
            {problem && <Notice tone="error">{problem}</Notice>}
            <label htmlFor="assistant-question" className="block text-xs font-medium text-slate-600 dark:text-slate-300">Votre question</label>
            <div className="flex items-end gap-2">
              <textarea id="assistant-question" ref={input} rows={2} maxLength={MAX} value={question} onChange={(e) => setQuestion(e.target.value)} aria-describedby="assistant-help" placeholder="Pourquoi l’occupation est faible ce week-end ?"
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(question); } }}
                className="min-h-16 w-full min-w-0 resize-y rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400" />
              <button type="submit" disabled={working || question.trim().length < 2} className={cx(buttonClass.primary, 'h-10')}><SendHorizontal size={16} aria-hidden /><span className="max-sm:sr-only">Demander</span></button>
            </div>
            <p id="assistant-help" className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">Entrée pour envoyer, Maj + Entrée pour aller à la ligne. La formulation par IA n’est pas activée (service payant non autorisé) : les réponses suivent des règles fixes. N’écrivez pas de donnée personnelle.</p>
          </form>
        </Panel>
        <div className="min-w-0"><HistoryPanel list={history} currentId={conversationId} busy={busy || working} onOpen={(id) => void open(id)} onDelete={(c) => void erase(c)} onDeleteAll={() => void erase(null)} /></div>
      </div>
    </div>
  );
}

function Start({ state, onAsk }: { state: ReturnType<typeof useLoad<{ suggestions: Suggestion[] }>>; onAsk: (q: string) => void }) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Questions utiles d’après vos données</h2>
      {state.error ? <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Suggestions indisponibles : {state.error} <button type="button" onClick={state.reload} className={buttonClass.link}>Réessayer</button></p>
        : state.loading ? <div role="status" className="mt-3 space-y-2"><span className="sr-only">Chargement des suggestions</span>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
        : <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{(state.data?.suggestions ?? []).map((s) => (
          <li key={s.question}><button type="button" onClick={() => onAsk(s.question)} className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-2.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 dark:hover:bg-slate-800">
            <span className="text-sm font-medium text-slate-800 dark:text-slate-100">{s.question}</span><span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{s.why}</span>
          </button></li>
        ))}</ul>}
    </div>
  );
}
