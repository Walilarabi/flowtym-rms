import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Dialog } from '../components/auth/Dialog';
import { MfaChallengeForm, MfaEnrollForm } from '../components/auth/MfaForms';
import { listTotpFactors, type TotpFactor } from './mfa';

/** Levée quand l'utilisateur ferme la fenêtre : rien n'a été exécuté. */
export class StepUpCancelledError extends Error {
  constructor() { super('Action annulée : double authentification non validée.'); this.name = 'StepUpCancelledError'; }
}

/** Reconnaît MFA_REQUIRED par code, ou par le texte de l'API (revenueApiClient ne transmet pas le code). */
export const isMfaRequired = (e: unknown): boolean => {
  const err = e as { code?: unknown; details?: { code?: unknown }; message?: unknown } | null;
  return err?.code === 'MFA_REQUIRED' || err?.details?.code === 'MFA_REQUIRED' || (typeof err?.message === 'string' && /MFA_REQUIRED|exige la double authentification/i.test(err.message));
};

type StepUp = {
  /**
   * Exécute une action sensible. Si l'API répond MFA_REQUIRED, demande le code (ou propose d'activer
   * la double authentification), puis rejoue l'action UNE fois. L'action refusée n'a rien écrit.
   *   const { withStepUp } = useStepUp();
   *   await withStepUp(() => hotelPost(supabase, hotel.id, 'automation/enable', body));
   */
  withStepUp: <T>(action: () => Promise<T>) => Promise<T>;
};
const StepUpContext = createContext<StepUp | null>(null);

export function StepUpProvider({ supabase, children }: { supabase: SupabaseClient | null; children: React.ReactNode }) {
  const [prompt, setPrompt] = useState<{ factors: TotpFactor[] } | null>(null);
  const waiting = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);
  const settle = useCallback((ok: boolean) => {
    const w = waiting.current;
    waiting.current = null;
    setPrompt(null);
    if (ok) w?.resolve(); else w?.reject(new StepUpCancelledError());
  }, []);
  const withStepUp = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    try { return await action(); }
    catch (e) {
      if (!supabase || !isMfaRequired(e)) throw e;
      if (waiting.current) throw new Error('Une vérification est déjà en cours.');
      const verified = new Promise<void>((resolve, reject) => { waiting.current = { resolve, reject }; });
      try { setPrompt({ factors: await listTotpFactors(supabase) }); }
      catch (listError) { waiting.current = null; throw listError; }
      await verified;
      return await action();
    }
  }, [supabase]);
  const value = useMemo(() => ({ withStepUp }), [withStepUp]);
  return (
    <StepUpContext.Provider value={value}>
      {children}
      {prompt && supabase && (
        <Dialog title={prompt.factors.length ? 'Confirmez votre identité' : 'Double authentification requise'} onClose={() => settle(false)}>
          {prompt.factors.length
            ? <MfaChallengeForm supabase={supabase} factors={prompt.factors} onVerified={() => settle(true)} />
            : <MfaEnrollForm supabase={supabase} onVerified={() => settle(true)} />}
        </Dialog>
      )}
    </StepUpContext.Provider>
  );
}

export function useStepUp(): StepUp {
  const value = useContext(StepUpContext);
  if (!value) throw new Error('useStepUp doit être utilisé dans AuthProvider.');
  return value;
}
