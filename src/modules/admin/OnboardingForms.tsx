import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { OnboardingFacts } from '../../../supabase/functions/revenue-api/_shared/onboarding';
import { buttonClass } from '../../components/ui/primitives';
import { HotelProfileFields, profilePayload } from './HotelProfileFields';
import { formatDateTime, Notice, SelectField, TextField } from './shared';

export type StepProps = {
  facts: OnboardingFacts; busy: boolean; disabled: boolean;
  save: (action: () => Promise<unknown>) => Promise<void>;
  saveFields: (fields: Record<string, unknown>) => Promise<unknown>;
  saveItems: (kind: 'room_types' | 'rate_plans' | 'competitors', rows: unknown[]) => Promise<unknown>;
  saveSources: (sources: Array<{ kind: string; name: string; mode: string }>) => Promise<unknown>;
};
const str = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const num = (v: string) => (v.trim() === '' ? null : Number(v));
const Submit: React.FC<{ busy: boolean; disabled: boolean }> = ({ busy, disabled }) => (disabled ? null : <button type="submit" className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>);

export const IdentityForm: React.FC<StepProps> = ({ facts: { hotel: h }, busy, disabled, save, saveFields }) => {
  const [p, setP] = useState({ name: h.name, city: str(h.city), country: str(h.country), address: str(h.address), groupName: str(h.groupName), stars: str(h.stars), segment: str(h.segment), timezone: str(h.timezone), currency: str(h.currency) });
  return <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(() => saveFields(profilePayload(p))); }}><HotelProfileFields value={p} onChange={setP} disabled={disabled} /><Submit busy={busy} disabled={disabled} /></form>;
};

export const CapacityForm: React.FC<StepProps> = ({ facts, busy, disabled, save, saveFields }) => {
  const [rooms, setRooms] = useState(str(facts.hotel.roomCount));
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(() => saveFields({ roomCount: num(rooms) })); }}>
      <TextField className="max-w-xs" label="Chambres vendables" type="number" required min={1} max={10000} disabled={disabled} value={rooms} onChange={setRooms} hint="Dénominateur du taux d’occupation et du RevPAR." />
      <Submit busy={busy} disabled={disabled} />
    </form>
  );
};

export const BoundsForm: React.FC<StepProps> = ({ facts, busy, disabled, save, saveFields }) => {
  const { hotel: h, parameters: p } = facts;
  const [floor, setFloor] = useState(str(p?.floor ?? h.rateFloor));
  const [ceiling, setCeiling] = useState(str(p?.ceiling ?? h.rateCeiling));
  const [change, setChange] = useState(str(p?.maxChangePct ?? h.maxRateChangePct));
  const wrong = floor !== '' && ceiling !== '' && Number(floor) >= Number(ceiling);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!wrong) void save(() => saveFields({ rateFloor: num(floor), rateCeiling: num(ceiling), maxRateChangePct: num(change) })); }}>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label={`Plancher (${h.currency ?? 'devise'})`} type="number" required min={1} max={100000} step="0.01" disabled={disabled} value={floor} onChange={setFloor} />
        <TextField label={`Plafond (${h.currency ?? 'devise'})`} type="number" required min={1} max={100000} step="0.01" disabled={disabled} value={ceiling} onChange={setCeiling} />
        <TextField label="Variation maximale par jour (%)" type="number" min={0.1} max={100} step="0.1" disabled={disabled} value={change} onChange={setChange} hint="Facultatif." />
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300">Aucune recommandation ne sortira de ces bornes. Ce sont vos valeurs : FLOWTYM n’en propose pas.</p>
      {wrong && <Notice tone="error">Le plancher doit être inférieur au plafond.</Notice>}
      <Submit busy={busy} disabled={disabled} />
    </form>
  );
};

const KINDS: Array<[string, string]> = [['pms', 'PMS'], ['channel_manager', 'Channel manager'], ['rate_shopper', 'Veille tarifaire'], ['other', 'Autre']];
const MODES: Array<[string, string]> = [['file', 'Fichier exporté puis importé'], ['manual', 'Saisie manuelle'], ['api_planned', 'Connexion souhaitée (non active)']];

export const SourcesForm: React.FC<StepProps> = ({ facts, busy, disabled, save, saveSources }) => {
  const [rows, setRows] = useState(() => facts.progress?.declaredSources.length ? facts.progress.declaredSources : [{ kind: 'pms', name: '', mode: 'file' }]);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(() => saveSources(rows)); }}>
      <Notice>Ceci déclare d’où viendront vos données. Aucune connexion n’est ouverte ici : les données arrivent par import de fichier ou par saisie.</Notice>
      <ul className="space-y-4">{rows.map((r, i) => (
        <li key={i} className="grid gap-3 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-end">
          <SelectField label="Type" disabled={disabled} value={r.kind} onChange={(kind) => set(i, { kind })} options={KINDS} />
          <TextField label="Nom du logiciel" required maxLength={80} disabled={disabled} value={r.name} onChange={(name) => set(i, { name })} />
          <SelectField label="Transmission" disabled={disabled} value={r.mode} onChange={(mode) => set(i, { mode })} options={MODES} />
          {!disabled && <button type="button" className={`${buttonClass.secondary} justify-self-start`} aria-label={`Retirer la source ${r.name || i + 1}`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>Retirer</button>}
        </li>))}</ul>
      {!disabled && <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass.secondary} disabled={rows.length >= 10} onClick={() => setRows((r) => [...r, { kind: 'other', name: '', mode: 'file' }])}><Plus size={15} /> Ajouter une source</button><Submit busy={busy} disabled={disabled} /></div>}
    </form>
  );
};

export const ImportStep: React.FC<StepProps & { openImport: (() => void) | null }> = ({ facts, openImport }) => (
  <div className="space-y-4 text-sm text-slate-700 dark:text-slate-200">
    <p>Importez d’abord un historique de réservations. Sans lui, la prévision et la vitesse de réservation restent indisponibles.</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">{facts.imports.lastAt ? `Dernier import le ${formatDateTime(facts.imports.lastAt)}.` : 'Aucun import à ce jour.'}</p>
    {openImport ? <button type="button" className={buttonClass.primary} onClick={openImport}>Ouvrir l’import de données</button>
      : <Notice tone="warning">Cet hôtel n’est pas encore dans le sélecteur du haut. Rechargez l’application, choisissez-le, puis ouvrez l’import de données. <button type="button" className="font-semibold underline" onClick={() => window.location.reload()}>Recharger l’application</button></Notice>}
  </div>
);
