/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * PALETTE DE COMMANDES & RECHERCHE GLOBALE (CTRL+K / CMD+K)
 * Permet aux Revenue Managers de basculer instantanément entre les vues, événements et actions clés
 */

import React, { useState, useEffect, useRef } from 'react';
import { Search, FileSpreadsheet, Maximize2, Minimize2, Zap, X, Keyboard, Compass, MapPin } from 'lucide-react';
import { NAV_GROUPS, type NavTab } from '../layout/Sidebar';
import { EventItem } from '../../types';

/** Raccourcis réellement câblés dans useGlobalShortcuts.ts. */
const SHORTCUTS: Partial<Record<NavTab, string>> = { flowboard: 'Ctrl+1', calendar: 'Ctrl+2', pricing: 'Ctrl+3', opportunities: 'Ctrl+4', reports: 'Ctrl+5', explorer: 'Ctrl+6', geo: 'Ctrl+7', market: 'Ctrl+8', connectivity: 'Ctrl+9', settings: 'Ctrl+0' };

export interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTab: (tab: NavTab) => void;
  onSelectEvent?: (event: EventItem) => void;
  events?: EventItem[];
  onToggleFullscreen: () => void;
  isFullscreen: boolean;
  onExportExcel: () => void;
  onOpenShortcutsHelp: () => void;
}

interface PaletteAction {
  id: string;
  category: 'Modules RM' | 'Événements Majeurs' | 'Actions Rapides';
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  shortcut?: string;
  run: () => void;
  badge?: string;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  onSelectTab,
  onSelectEvent,
  events = [],
  onToggleFullscreen,
  isFullscreen,
  onExportExcel,
  onOpenShortcutsHelp,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Actions catalogue
  const actions: PaletteAction[] = [
    // 1. Modules : la même liste que le menu, pour ne jamais proposer un écran qui n'existe plus.
    ...NAV_GROUPS.flatMap((group) => group.items.map((item): PaletteAction => ({
      id: `tab-${item.id}`,
      category: 'Modules RM',
      title: item.label,
      subtitle: group.title,
      icon: item.icon,
      shortcut: SHORTCUTS[item.id],
      run: () => { onSelectTab(item.id); onClose(); },
    }))),
    ...([['explorer', 'Explorer les événements', Compass], ['geo', 'Veille géographique', MapPin]] as const).map(([id, title, icon]): PaletteAction => ({
      id: `tab-${id}`, category: 'Modules RM', title, subtitle: 'Marché', icon, shortcut: SHORTCUTS[id], run: () => { onSelectTab(id); onClose(); },
    })),

    // 2. Quick Actions
    {
      id: 'act-fullscreen',
      category: 'Actions Rapides',
      title: isFullscreen ? 'Quitter le mode plein écran' : 'Passer en mode plein écran',
      subtitle: 'Maximiser l’espace de travail sur les grilles et graphiques',
      icon: isFullscreen ? Minimize2 : Maximize2,
      shortcut: 'Ctrl+Shift+F',
      run: () => {
        onToggleFullscreen();
        onClose();
      },
    },
    {
      id: 'act-export-excel',
      category: 'Actions Rapides',
      title: 'Télécharger l’historique des prix et de l’occupation (CSV)',
      subtitle: 'Fichier CSV lisible dans Excel',
      icon: FileSpreadsheet,
      run: () => {
        onExportExcel();
        onClose();
      },
      badge: 'CSV',
    },
    {
      id: 'act-shortcuts-help',
      category: 'Actions Rapides',
      title: 'Aide & guide des raccourcis clavier RM',
      subtitle: 'Afficher la fiche synthétique des raccourcis de productivité',
      icon: Keyboard,
      shortcut: '?',
      run: () => {
        onClose();
        onOpenShortcutsHelp();
      },
    },
  ];

  // Add major events dynamically
  events.slice(0, 8).forEach((ev) => {
    actions.push({
      id: `ev-${ev.id}`,
      category: 'Événements Majeurs',
      title: ev.title,
      subtitle: `${ev.startDate} · ${ev.venueName} · Score RM: ${ev.scoreBreakdown.finalRMScore}/100`,
      icon: Zap,
      badge: ev.impactLevel.toUpperCase(),
      run: () => {
        if (onSelectEvent) onSelectEvent(ev);
        onClose();
      },
    });
  });

  // Filter actions based on query
  const filteredActions = actions.filter((act) => {
    const q = query.toLowerCase().trim();
    if (!q) return true;
    return (
      act.title.toLowerCase().includes(q) ||
      act.subtitle.toLowerCase().includes(q) ||
      act.category.toLowerCase().includes(q)
    );
  });

  // Keyboard navigation inside palette
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filteredActions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filteredActions.length) % filteredActions.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const action = filteredActions[selectedIndex];
      if (action) action.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-6 sm:pt-20 bg-slate-900/60 backdrop-blur-xs animate-in fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col animate-in zoom-in-95 duration-150"
      >
        {/* Search Header Input */}
        <div className="relative flex items-center px-4 py-3.5 border-b border-slate-200">
          <Search className="w-5 h-5 text-violet-600 mr-3 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Tapez une commande, un module ou un événement... (ex: Pricing, SIAL, Excel, Ctrl+1)"
            className="w-full bg-transparent text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-hidden"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <span className="hidden sm:inline-flex items-center text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 ml-2 shrink-0">
            ÉCHAP
          </span>
        </div>

        {/* Action Items List */}
        <div className="max-h-[60vh] overflow-y-auto p-2 divide-y divide-slate-100">
          {filteredActions.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Aucun résultat pour &laquo; <strong>{query}</strong> &raquo;
            </div>
          ) : (
            filteredActions.map((action, index) => {
              const isSelected = index === selectedIndex;
              const Icon = action.icon;

              return (
                <div
                  key={action.id}
                  onClick={action.run}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`p-3 rounded-2xl flex items-center justify-between gap-3 cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-violet-600 text-white shadow-xs'
                      : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-slate-100 text-violet-700'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs truncate">
                          {action.title}
                        </span>
                        {action.badge && (
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.2 rounded uppercase ${
                              isSelected
                                ? 'bg-white/20 text-white'
                                : 'bg-violet-100 text-violet-800'
                            }`}
                          >
                            {action.badge}
                          </span>
                        )}
                      </div>
                      <p
                        className={`text-[11px] truncate mt-0.5 ${
                          isSelected ? 'text-violet-100' : 'text-slate-400'
                        }`}
                      >
                        {action.subtitle}
                      </p>
                    </div>
                  </div>

                  {action.shortcut && (
                    <kbd
                      className={`hidden sm:inline-flex px-2 py-1 text-[10px] font-mono font-bold rounded shadow-2xs border ${
                        isSelected
                          ? 'bg-white/20 text-white border-white/30'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {action.shortcut}
                    </kbd>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span>↑↓ pour naviguer</span>
            <span>↵ pour sélectionner</span>
            <span>Échap pour quitter</span>
          </div>
          <span className="text-violet-700 font-semibold hidden sm:inline">
            Flowtym Command Palette
          </span>
        </div>
      </div>
    </div>
  );
};
