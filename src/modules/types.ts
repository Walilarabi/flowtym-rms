import type { SupabaseClient } from '@supabase/supabase-js';
import type { Hotel } from '../types';
import type { NavTab } from '../components/layout/Sidebar';

/** Contrat unique entre l'application et chaque module chargé à la demande. */
export type NavPeriod = { from: string; to: string };

export type ModuleViewProps = {
  supabase: SupabaseClient;
  hotel: Hotel;
  hotels: Hotel[];
  onSelectHotel: (hotelId: string) => void;
  /** `period` : période à afficher à l'arrivée, pour les écrans qui savent l'ouvrir. */
  onNavigate: (tab: NavTab, period?: NavPeriod) => void;
  /** Période demandée par l'écran d'origine ; null si l'écran est ouvert depuis le menu. */
  initialPeriod?: NavPeriod | null;
  showToast: (message: string) => void;
};
