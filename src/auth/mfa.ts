import type { SupabaseClient } from '@supabase/supabase-js';

/** Double authentification TOTP par supabase-js (auth.mfa). Aucun secret n'est conservé par l'application. */
export type TotpFactor = { id: string; name: string; createdAt: string };
export type TotpEnrollment = { factorId: string; qrCode: string; secret: string };

const MESSAGES: Array<[RegExp, string]> = [
  [/invalid totp|mfa_verification_failed/i, 'Code incorrect. Attendez le code suivant et réessayez.'],
  [/challenge.*expired|not found or expired|mfa_challenge_expired/i, 'La vérification a expiré. Réessayez.'],
  [/insufficient_aal|AAL2 required/i, 'Validez d’abord votre second facteur actuel, puis recommencez.'],
  [/rate limit|too many/i, 'Trop de tentatives. Patientez quelques minutes.'],
  [/mfa.*(disabled|not enabled)|enroll.*not.*enabled/i, 'La double authentification n’est pas activée sur ce projet Supabase : contactez FLOWTYM.'],
];
const failure = (error: { message?: string; code?: string } | null, fallback: string) => {
  const raw = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return new Error(MESSAGES.find(([re]) => re.test(raw))?.[1] ?? fallback);
};

export async function listTotpFactors(supabase: SupabaseClient): Promise<TotpFactor[]> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw failure(error, 'Lecture des seconds facteurs impossible.');
  return data.totp.map((f) => ({ id: f.id, name: f.friendly_name || 'Application d’authentification', createdAt: f.created_at }));
}

export async function startEnrollment(supabase: SupabaseClient): Promise<TotpEnrollment> {
  // Un essai abandonné laisse un facteur non vérifié, qui compte dans la limite du compte.
  const { data: existing, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) throw failure(listError, 'Activation impossible.');
  for (const f of existing.all) if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  const friendlyName = `Application du ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })}`;
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName, issuer: 'FLOWTYM' });
  if (error) throw failure(error, 'Activation impossible.');
  // supabase-js préfixe un SVG brut : ré-encodé, sinon un « # » dans une couleur coupe l'image.
  const svg = data.totp.qr_code.slice(data.totp.qr_code.indexOf(',') + 1);
  return { factorId: data.id, qrCode: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, secret: data.totp.secret };
}

/** Vérifie un code ; en cas de succès la session en cours passe au niveau AAL2. */
export async function verifyCode(supabase: SupabaseClient, factorId: string, code: string): Promise<void> {
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) throw failure(error, 'Vérification impossible.');
}

export async function removeFactor(supabase: SupabaseClient, factorId: string): Promise<void> {
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) throw failure(error, 'Suppression impossible.');
  await supabase.auth.refreshSession(); // la session perd son niveau AAL2 s'il ne reste aucun facteur
}

export async function currentLevel(supabase: SupabaseClient): Promise<'aal1' | 'aal2'> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return data?.currentLevel === 'aal2' ? 'aal2' : 'aal1';
}
