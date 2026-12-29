import React from 'react';
import { BookOpen } from 'lucide-react';
import { buttonClass, Panel } from '../../components/ui/primitives';

const QUESTIONS: Array<{ q: string; a: string; admin?: boolean }> = [
  { q: 'Un code m’est demandé avant une action.', a: 'Les actions sensibles exigent un second facteur. Activez-le dans « Ma sécurité », puis saisissez le code de votre application d’authentification.' },
  { q: 'Je ne vois pas un hôtel.', a: 'Les directeurs et analystes voient seulement les hôtels attribués. Demandez l’accès à un administrateur de votre organisation.' },
  { q: 'Je vois un hôtel mais je ne peux rien modifier.', a: 'Il vous faut l’accès « Revenue manager de l’hôtel » sur cet établissement.' },
  { q: 'J’ai perdu mon téléphone.', a: 'Utilisez votre second appareil s’il est enregistré. Sinon, l’équipe FLOWTYM doit réinitialiser votre second facteur.' },
  { q: 'Un collègue part.', a: 'Onglet Membres, « Gérer », puis « Désactiver ». Son accès est coupé immédiatement et son historique conservé.', admin: true },
  { q: 'Confier un seul hôtel à un revenue manager.', a: 'Donnez-lui le rôle Analyste ou Directeur, puis l’accès « Revenue manager de l’hôtel » sur l’établissement voulu.', admin: true },
];

export const HelpTab: React.FC<{ onOpenGuide: () => void; canAdmin: boolean }> = ({ onOpenGuide, canAdmin }) => (
  <Panel title="Aide" actions={<button type="button" className={buttonClass.secondary} onClick={onOpenGuide}><BookOpen size={15} /> Ouvrir le guide d’utilisation</button>}>
    <dl className="space-y-4">{QUESTIONS.filter((x) => canAdmin || !x.admin).map((x) => <div key={x.q}><dt className="text-sm font-semibold text-slate-900 dark:text-white">{x.q}</dt><dd className="mt-0.5 max-w-prose text-sm text-slate-600 dark:text-slate-300">{x.a}</dd></div>)}</dl>
  </Panel>
);
