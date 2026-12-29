/**
 * Lien d'invitation : https://…/#invitation=<jeton>. Le jeton est dans le fragment, qui n'est jamais
 * envoyé au serveur ni dans l'en-tête Referer ; il est retiré de l'adresse dès le chargement et
 * gardé le temps de l'onglet, pour survivre à la connexion.
 */
const KEY = 'flowtym_invitation';

const read = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
export const clearInvitation = () => { try { sessionStorage.removeItem(KEY); } catch { /* stockage indisponible */ } };

function capture() {
  const token = window.location.hash.match(/^#invitation=([0-9a-f]{64})$/)?.[1];
  if (!token) return;
  try { sessionStorage.setItem(KEY, token); } catch { return; } // on garde le lien dans l'adresse
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
if (typeof window !== 'undefined') capture();

export const pendingInvitation = read;
export const hasPendingInvitation = () => read() !== null;
export const invitationLink = (token: string) => `${window.location.origin}${window.location.pathname}#invitation=${token}`;
