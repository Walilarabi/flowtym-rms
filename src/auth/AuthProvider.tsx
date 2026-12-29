import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { InvitationGate } from '../components/auth/InvitationGate';
import { StepUpProvider } from './StepUp';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Rôle propre à chaque hôtel rattaché (hotel_memberships). */
  hotelRoles: Record<string, string>;
}

const ORG_MANAGERS = ['super_admin', 'admin', 'revenue_manager'];
/**
 * Droit de gestion d'un hôtel, reflet de flowtym_private.can_manage_hotel. À préférer à un test
 * sur user.role : un profil gm ou analyst peut être revenue manager d'un seul hôtel.
 */
export const canManageHotel = (user: AuthenticatedUser | null, hotelId: string | null | undefined) =>
  !!user && (ORG_MANAGERS.includes(user.role) || (['gm', 'analyst'].includes(user.role) && !!hotelId && user.hotelRoles[hotelId] === 'revenue_manager'));

interface AuthContextValue {
  supabase: SupabaseClient | null;
  user: AuthenticatedUser | null;
  loading: boolean;
  error: string | null;
  signOut: () => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  recoveryMode: boolean;
  /** Mot de passe accepté mais second facteur attendu : LoginPage affiche la vérification. */
  mfaPending: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

const supabase: SupabaseClient | null =
  supabaseUrl && supabaseKey
    ? createClient(supabaseUrl, supabaseKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
        },
      })
    : null;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(
    supabase ? null : 'Configuration Supabase manquante. Définissez VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY.'
  );
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [mfaPending, setMfaPending] = useState(false);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let active = true;
    let loadedUserId: string | null = null;

    const loadProfile = async (authUser: User | null) => {
      if (active) setSessionEmail(authUser?.email ?? null);
      if (!authUser) {
        if (active) setUser(null);
        return;
      }

      // Second facteur vérifié sur le compte, session encore de niveau 1 : pas d'accès aux écrans.
      const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!active) return;
      if (assurance?.currentLevel !== 'aal2' && authUser.factors?.some((f) => f.status === 'verified')) {
        setMfaPending(true);
        setUser(null);
        return;
      }
      setMfaPending(false);

      const { data, error: profileError } = await supabase
        .from('users')
        .select('id, email, full_name, role')
        .eq('id', authUser.id)
        .maybeSingle();

      if (!active) return;
      if (profileError) {
        setError('Impossible de charger votre profil utilisateur. Contactez un administrateur.');
        setUser(null);
        return;
      }

      if (!data) {
        setError('Votre compte est authentifié mais aucun profil Flowtym actif ne lui est associé (profil absent ou désactivé). Contactez un administrateur.');
        setUser(null);
        return;
      }

      const { data: memberships } = await supabase.from('hotel_memberships').select('hotel_id, membership_role').eq('user_id', data.id);
      if (!active) return;
      const next: AuthenticatedUser = {
        id: data.id,
        email: data.email || authUser.email || '',
        name: data.full_name || authUser.email?.split('@')[0] || 'Utilisateur',
        role: data.role,
        hotelRoles: Object.fromEntries((memberships ?? []).map((m) => [m.hotel_id, m.membership_role])),
      };
      loadedUserId = data.id;
      setError(null);
      setUser((previous) => (previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
    };

    const initialize = async () => {
      const { data, error: userError } = await supabase.auth.getUser();
      if (!active) return;
      if (userError) {
        setError(userError.message);
        setUser(null);
      } else {
        await loadProfile(data.user);
      }
      if (active) setLoading(false);
    };

    void initialize();

    const { data: listener } = supabase.auth.onAuthStateChange((event, session: Session | null) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true);
      if (event === 'SIGNED_OUT') {
        loadedUserId = null;
        setUser(null);
        setSessionEmail(null);
        setMfaPending(false);
        setRecoveryMode(false);
        setError(null);
        setLoading(false);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED' || event === 'MFA_CHALLENGE_VERIFIED') {
        // SIGNED_IN revient à chaque retour sur l'onglet : ne pas démonter l'écran (et perdre une
        // saisie en cours) quand le même utilisateur est déjà chargé.
        if (loadedUserId !== session?.user?.id) setLoading(true);
        window.setTimeout(() => {
          if (!active) return;
          void loadProfile(session?.user ?? null).finally(() => {
            if (active) setLoading(false);
          });
        }, 0);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    supabase,
    user,
    loading,
    error,
    recoveryMode,
    mfaPending,
    signOut: async () => {
      if (!supabase) throw new Error('Supabase non configuré.');
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
    },
    updatePassword: async (password: string) => {
      if (!supabase) throw new Error('Supabase non configuré.');
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setRecoveryMode(false);
    },
  }), [user, loading, error, recoveryMode, mfaPending]);

  return (
    <AuthContext.Provider value={value}>
      <StepUpProvider supabase={supabase}>
        {children}
        {supabase && !loading && !mfaPending && <InvitationGate supabase={supabase} email={sessionEmail} />}
      </StepUpProvider>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé dans AuthProvider.');
  return context;
}
