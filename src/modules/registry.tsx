import React from 'react';
import type { ModuleViewProps } from './types';

/** Vues des modules, chargées à la demande. La clé est l'onglet de navigation. */
export const MODULE_VIEWS = {
  command: React.lazy(() => import('./commandCenter/CommandCenterView')),
  alerts: React.lazy(() => import('./alerts/AlertsView')),
  meetings: React.lazy(() => import('./meetings/MeetingsView')),
  ratecalendar: React.lazy(() => import('./rateCalendar/RateCalendarView')),
  strategies: React.lazy(() => import('./strategies/StrategiesView')),
  groups: React.lazy(() => import('./groups/GroupsView')),
  forecasting: React.lazy(() => import('./forecasting/ForecastingView')),
  budgets: React.lazy(() => import('./budgets/BudgetsView')),
  compset: React.lazy(() => import('./compset/CompsetView')),
  portfolio: React.lazy(() => import('./portfolio/PortfolioView')),
  connectors: React.lazy(() => import('./connectors/ConnectorsView')),
  automation: React.lazy(() => import('./automation/AutomationView')),
  assistant: React.lazy(() => import('./assistant/AssistantView')),
  admin: React.lazy(() => import('./admin/AdminView')),
} satisfies Record<string, React.LazyExoticComponent<React.ComponentType<ModuleViewProps>>>;

export type ModuleTab = keyof typeof MODULE_VIEWS;
export const isModuleTab = (tab: string): tab is ModuleTab => Object.hasOwn(MODULE_VIEWS, tab);
