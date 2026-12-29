import React from 'react';
import {
  LayoutGrid, Gauge, Calendar, TrendingUp, Database, SlidersHorizontal, Zap, FileText, Users, LogOut, CalendarRange,
  ClipboardCheck, BookOpen, PanelLeftClose, PanelLeftOpen, Command, BellRing, UsersRound, CalendarDays, Target, Handshake,
  LineChart, PiggyBank, Radar, Building2, Bot, MessageSquareText, ShieldCheck, Cable,
} from 'lucide-react';
import type { ModuleTab } from '../../modules/registry';

export type NavTab =
  | 'flowboard' | 'market' | 'explorer' | 'calendar' | 'forecast' | 'sources' | 'pricing' | 'planning' | 'connectivity'
  | 'reports' | 'settings' | 'intelligence' | 'opportunities' | 'geo' | 'guide'
  | ModuleTab;

export type SidebarMode = 'compact' | 'full' | 'hidden';

export interface SidebarProps {
  activeTab: NavTab;
  onChangeTab: (tab: NavTab) => void;
  pendingSuggestionsCount?: number;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  mode?: SidebarMode;
  onModeChange?: (mode: SidebarMode) => void;
  onLogout?: () => void;
  userInitials?: string;
  userName?: string;
}

type Icon = React.ComponentType<{ className?: string }>;
export type NavItem = { id: NavTab; label: string; icon: Icon };

/** Ordre du menu = ordre de travail quotidien du revenue manager. Source unique : la palette Ctrl+K s'en sert aussi. */
export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  { title: 'Piloter', items: [
    { id: 'command', label: 'Centre de commande', icon: Command },
    { id: 'alerts', label: 'Alertes', icon: BellRing },
    { id: 'meetings', label: 'Revenue Meeting', icon: UsersRound },
    { id: 'portfolio', label: 'Portefeuille', icon: Building2 },
  ] },
  { title: 'Décider', items: [
    { id: 'opportunities', label: 'Décisions RM', icon: ClipboardCheck },
    { id: 'ratecalendar', label: 'Calendrier tarifaire', icon: CalendarDays },
    { id: 'planning', label: 'Planning tarifaire', icon: CalendarRange },
    { id: 'strategies', label: 'Stratégies & restrictions', icon: Target },
    { id: 'groups', label: 'Groupes & déplacement', icon: Handshake },
  ] },
  { title: 'Prévoir', items: [
    { id: 'forecasting', label: 'Prévision 365 jours', icon: LineChart },
    { id: 'budgets', label: 'Budget & atterrissage', icon: PiggyBank },
    { id: 'reports', label: 'Rapports', icon: FileText },
  ] },
  { title: 'Marché', items: [
    { id: 'compset', label: 'Rate shopper', icon: Radar },
    { id: 'market', label: 'Analyse du marché', icon: Gauge },
    { id: 'calendar', label: 'Veille Événementielle', icon: Calendar },
  ] },
  { title: 'Données', items: [
    { id: 'sources', label: 'Données & Inventaire', icon: Database },
    { id: 'connectors', label: 'Connecteurs PMS / CM', icon: Cable },
  ] },
  { title: 'Assistance', items: [
    { id: 'assistant', label: 'Assistant RMS', icon: MessageSquareText },
    { id: 'automation', label: 'Automatisation', icon: Bot },
  ] },
  // Écrans d'origine, conservés : chacun a un remplaçant plus complet plus haut dans le menu.
  { title: 'Écrans d’origine', items: [
    { id: 'flowboard', label: 'Flowboard', icon: LayoutGrid },
    { id: 'pricing', label: 'Pricing Intelligent', icon: SlidersHorizontal },
    { id: 'forecast', label: 'Demande & événements', icon: TrendingUp },
    { id: 'connectivity', label: 'Connectivité', icon: Zap },
  ] },
  { title: 'Compte', items: [
    { id: 'settings', label: 'Paramètres & Profil', icon: Users },
    { id: 'admin', label: 'Administration', icon: ShieldCheck },
    { id: 'guide', label: "Guide d'utilisation", icon: BookOpen },
  ] },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab, onChangeTab, isMobileOpen = false, onCloseMobile, mode = 'full', onModeChange, onLogout, userInitials = 'NA', userName = '',
}) => {
  // Le tiroir mobile montre toujours les libellés : une rangée d'icônes muettes n'est pas lisible au doigt.
  const labelled = mode === 'full' || isMobileOpen;
  const text = labelled ? '' : 'sr-only';
  return (
    <>
      {isMobileOpen && <div className="fixed inset-0 top-[60px] z-30 bg-slate-900/30 backdrop-blur-2xs dark:bg-black/60 lg:hidden" onClick={onCloseMobile} aria-hidden="true" />}
      <aside
        className={`fixed bottom-0 left-0 top-0 z-40 flex h-screen flex-col border-r border-slate-200/90 bg-white transition-[transform,width] duration-200 motion-reduce:transition-none dark:border-slate-800 dark:bg-slate-900 ${labelled ? 'w-60' : 'w-16'} ${
          isMobileOpen ? 'translate-x-0 shadow-2xl' : `-translate-x-full ${mode === 'hidden' ? '' : 'lg:translate-x-0'}`
        }`}
      >
        <div className={`flex h-[60px] shrink-0 items-center gap-2.5 ${labelled ? 'px-4' : 'justify-center'}`}>
          <button type="button" onClick={() => onChangeTab('command')} aria-label="Flowtym RMS, accueil" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-600 text-white transition-colors hover:bg-violet-700">
            <TrendingUp className="h-5 w-5" />
          </button>
          {labelled && <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">FLOWTYM <span className="font-medium text-violet-700 dark:text-violet-300">RMS</span></span>}
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3" aria-label="Menu principal">
          {NAV_GROUPS.map((group, i) => (
            <div key={group.title} role="group" aria-label={group.title} className={i ? 'mt-3' : ''}>
              {labelled
                ? <p className="px-2.5 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">{group.title}</p>
                : i > 0 && <div className="mx-2 mb-2 h-px bg-slate-200 dark:bg-slate-800" />}
              {group.items.map(({ id, label, icon: ItemIcon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => { onChangeTab(id); onCloseMobile?.(); }}
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                    title={labelled ? undefined : label}
                    className={`flex h-9 w-full items-center gap-2.5 rounded-lg text-[13px] transition-colors ${labelled ? 'px-2.5' : 'justify-center'} ${
                      active
                        ? 'bg-violet-600 font-semibold text-white'
                        : 'font-medium text-slate-600 hover:bg-violet-50 hover:text-violet-800 dark:text-slate-300 dark:hover:bg-violet-950/60 dark:hover:text-violet-200'
                    }`}
                  >
                    <ItemIcon className="h-[18px] w-[18px] shrink-0" />
                    <span className={labelled ? 'truncate' : 'sr-only'}>{label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={`flex shrink-0 items-center gap-1 border-t border-slate-100 p-2 dark:border-slate-800 ${labelled ? '' : 'flex-col'}`}>
          <div title={userName} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-violet-200 bg-violet-100 text-[11px] font-bold text-violet-800 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200">{userInitials}</div>
          <span className={labelled ? 'min-w-0 flex-1 truncate px-1 text-xs font-medium text-slate-600 dark:text-slate-300' : text}>{userName}</span>
          {onModeChange && (
            <button type="button" onClick={() => onModeChange(mode === 'full' ? 'compact' : 'full')} aria-label={mode === 'full' ? 'Réduire le menu' : 'Agrandir le menu'} className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 lg:flex">
              {mode === 'full' ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </button>
          )}
          <button type="button" onClick={onLogout} aria-label="Déconnexion" title="Déconnexion" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 dark:text-slate-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-300">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>
    </>
  );
};
