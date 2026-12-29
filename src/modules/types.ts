import type { SupabaseClient } from '@supabase/supabase-js';
import type { Hotel } from '../types';
import type { NavTab } from '../components/layout/Sidebar';

/** Contrat unique entre l'application et chaque module chargé à la demande. */
export type ModuleViewProps = {
  supabase: SupabaseClient;
  hotel: Hotel;
  hotels: Hotel[];
  onSelectHotel: (hotelId: string) => void;
  onNavigate: (tab: NavTab) => void;
  showToast: (message: string) => void;
};
