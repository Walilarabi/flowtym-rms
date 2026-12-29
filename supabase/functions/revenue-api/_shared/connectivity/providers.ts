/**
 * Catalogue des fournisseurs montré à l'utilisateur. Chaque affirmation vient d'une page officielle
 * consultée le 29/12/2026 (docs/PMS_CONNECTORS.md) ; ce qui n'a pas pu être vérifié est dit.
 */
import type { ReadFlow, WriteFlow } from "./connectorPorts.ts";

export const PROVIDER_STATUSES = {
  validated_locally: { label: "Validé localement", meaning: "Tous les flux prévus s'exécutent ici contre des réponses synthétiques conformes au contrat. Jamais branché à un système réel." },
  ready: { label: "Prêt à connecter", meaning: "Code complet et testé dans l'environnement de l'éditeur ; il ne manque que l'accès de l'hôtel. Aucun fournisseur n'en est là." },
  partial: { label: "Partiel", meaning: "Une partie des flux est écrite et testée sur réponses synthétiques. Compte de test et certification à obtenir." },
  blocked: { label: "Bloqué", meaning: "Documentation privée ou accord préalable obligatoire : rien ne peut être écrit sans cet accord." },
  to_build: { label: "À développer", meaning: "Accès possible selon la documentation publique, aucun code écrit." },
} as const;
export type ProviderStatus = keyof typeof PROVIDER_STATUSES;
/** simulated : écrit et testé ici ; documented : décrit par l'éditeur, non écrit ; unverified : non vérifiable publiquement. */
export type FlowState = "simulated" | "documented" | "unverified";
export type ProviderKind = "pms" | "channel_manager" | "rate_shopper";
export type Provider = { id: string; name: string; kind: ProviderKind; status: ProviderStatus; summary: string; needs: string[]; reads: Partial<Record<ReadFlow, FlowState>>; writes: Partial<Record<WriteFlow, FlowState>>; limits: string | null; docs: string[] };
export const DOCS_CHECKED_ON = "2026-12-29";

export const PROVIDERS: Provider[] = [
  {
    id: "flowtym_pms", name: "FLOWTYM PMS", kind: "pms", status: "validated_locally", summary: "Contrat 1.0 défini par FLOWTYM, adaptateur testé sur réponses synthétiques.", needs: ["Publication par le PMS de l'API décrite au contrat 1.0", "Jeton de service par hôtel"],
    reads: { reservations: "simulated", inventory: "simulated", rates: "simulated", restrictions: "simulated", room_types: "simulated", rate_plans: "simulated", history: "simulated" }, writes: { rates: "simulated", restrictions: "simulated" }, limits: null, docs: ["docs/api/flowtym-pms-1.0.schema.json"],
  },
  {
    id: "mews", name: "Mews", kind: "pms", status: "partial", summary: "Lecture des réservations et de leur montant hors taxes écrite d'après la documentation officielle.", needs: ["Compte de test Mews", "Certification et inscription au Marketplace", "Autorisation de l'hôtel (AccessToken)"],
    reads: { reservations: "simulated", rates: "documented", restrictions: "documented", inventory: "unverified", room_types: "unverified", rate_plans: "documented", history: "unverified" }, writes: { rates: "documented", restrictions: "documented" }, limits: "429 avec Retry-After ; intervalle de lecture de 3 mois au plus.",
    docs: ["https://docs.mews.com/connector-api/operations/reservations", "https://docs.mews.com/connector-api/operations/orderitems", "https://docs.mews.com/connector-api/use-cases/revenue-management"],
  },
  {
    id: "cloudbeds", name: "Cloudbeds", kind: "pms", status: "partial", summary: "Lecture des réservations, tarifs et restrictions écrite d'après la documentation officielle.", needs: ["Compte partenaire activé par Cloudbeds", "Certification", "Autorisation de l'hôtel", "Confirmation de la base HT ou TTC des montants"],
    reads: { reservations: "simulated", rates: "simulated", restrictions: "simulated", inventory: "documented", room_types: "unverified", rate_plans: "documented", history: "unverified" }, writes: { rates: "documented" }, limits: "2 500 demandes par 15 minutes ; 429 avec Retry-After ; tarifs dérivés non modifiables.",
    docs: ["https://developers.cloudbeds.com/reference/get_getreservationswithratedetails-2", "https://developers.cloudbeds.com/reference/get_getrateplans-2", "https://developers.cloudbeds.com/docs/revenue-management-system-rms"],
  },
  {
    id: "apaleo", name: "Apaleo", kind: "pms", status: "partial", summary: "Lecture des réservations écrite ; modèle lu dans une source secondaire, à confirmer.", needs: ["Compte développeur Apaleo", "Confirmation du modèle de réservation sur l'environnement de test", "Autorisation de l'hôtel (OAuth 2)"],
    reads: { reservations: "simulated", inventory: "unverified", rates: "unverified", restrictions: "unverified", room_types: "unverified", rate_plans: "unverified", history: "unverified" }, writes: { rates: "documented" }, limits: "Test : 5 demandes par seconde, 200 par minute. Production : 3 500 par minute. 429 avec Retry-After.",
    docs: ["https://apaleo.dev/guides/api/rate-limiting.md", "https://apaleo.dev/guides/oauth-connection/client-credentials-grant.md"],
  },
  {
    id: "opera_cloud", name: "Oracle OPERA Cloud (OHIP)", kind: "pms", status: "to_build", summary: "Un guide officiel décrit l'intégration d'un RMS ; le détail des messages n'a pas été vérifié.", needs: ["Compte OHIP et application enregistrée", "Environnement de test payant", "OPERA Cloud Foundation chez l'hôtel"],
    reads: { reservations: "unverified", inventory: "unverified", rates: "unverified", restrictions: "unverified" }, writes: { rates: "unverified", restrictions: "unverified" }, limits: null, docs: ["https://docs.oracle.com/en/industries/hospitality/integration-platform/ohipu/c_faqs.htm"],
  },
  {
    id: "siteminder", name: "SiteMinder", kind: "channel_manager", status: "to_build", summary: "La documentation publique prévoit un parcours RMS : lecture des chambres et tarifs, envoi des tarifs et restrictions.", needs: ["Accord d'intégration SiteMinder", "Hôtel pilote", "Tests et certification"],
    reads: { reservations: "documented", rates: "documented", room_types: "documented", rate_plans: "documented" }, writes: { rates: "documented", restrictions: "documented" }, limits: null, docs: ["https://developer.siteminder.com/"],
  },
  {
    id: "dedge", name: "D-EDGE", kind: "channel_manager", status: "blocked", summary: "API non publiques. L'import de fichier reste possible.", needs: ["Accord de partenariat", "Environnement de test, puis certification", "Pilote de 3 à 5 hôtels, environ deux semaines"],
    reads: { reservations: "unverified", rates: "unverified", restrictions: "unverified", inventory: "unverified" }, writes: { rates: "unverified", restrictions: "unverified" }, limits: null, docs: ["https://developers.portal.d-edge.com/get-started"],
  },
  {
    id: "roomraccoon", name: "RoomRaccoon", kind: "pms", status: "blocked", summary: "Aucune documentation d'API publique trouvée.", needs: ["Adhésion au programme partenaire", "Certification", "Hôtel pilote"], reads: { reservations: "unverified", rates: "unverified" }, writes: { rates: "unverified" }, limits: null, docs: ["https://roomraccoon.com/partnerships/"],
  },
  {
    id: "beds24", name: "Beds24", kind: "pms", status: "to_build", summary: "API V2 publique : réservations, calendrier et disponibilités.", needs: ["Compte Beds24 de l'hôtel et code d'invitation", "Compte dédié aux essais : pas d'environnement de test"],
    reads: { reservations: "documented", inventory: "documented", rates: "documented", restrictions: "documented", room_types: "unverified" }, writes: { rates: "documented", restrictions: "documented" }, limits: "100 crédits par 5 minutes.", docs: ["https://wiki.beds24.com/index.php/API_V2.0"],
  },
  {
    id: "amenitiz", name: "Amenitiz", kind: "pms", status: "to_build", summary: "API en lecture seule selon l'aide officielle : l'envoi de tarifs n'est pas prévu. Format des messages non vérifié.", needs: ["Offre Advanced chez l'hôtel", "Identifiants créés par le propriétaire du compte"],
    reads: { reservations: "documented", rates: "documented", inventory: "documented", room_types: "documented" }, writes: {}, limits: null, docs: ["https://support.amenitiz.com/en/articles/805686"],
  },
  {
    id: "topsys", name: "Topsys", kind: "pms", status: "blocked", summary: "Aucune documentation d'API officielle trouvée. Les plannings s'importent par fichier.", needs: ["Contact éditeur", "Documentation et accord d'accès"], reads: { reservations: "unverified", inventory: "unverified", rates: "unverified" }, writes: { rates: "unverified" }, limits: null, docs: [],
  },
  {
    id: "lighthouse", name: "Lighthouse", kind: "rate_shopper", status: "blocked", summary: "API existante, mais l'affichage commercial de ses données exige un accord écrit. Les exports s'importent par fichier.", needs: ["Accord écrit de Lighthouse", "Abonnement API de l'hôtel"], reads: { rates: "documented" }, writes: {}, limits: "20 demandes par service, abonnement et jour ; 120 par minute.", docs: ["https://api.mylighthouse.com/"],
  },
];
export const findProvider = (id: string) => PROVIDERS.find((p) => p.id === id);
