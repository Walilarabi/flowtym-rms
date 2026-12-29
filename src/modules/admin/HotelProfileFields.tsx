import React, { useId } from 'react';
import { inputClass, Field, SelectField, TextField } from './shared';

export type HotelProfile = { name: string; city: string; country: string; address: string; groupName: string; stars: string; segment: string; timezone: string; currency: string };
export const emptyProfile: HotelProfile = { name: '', city: '', country: 'France', address: '', groupName: '', stars: '', segment: '', timezone: 'Europe/Paris', currency: 'EUR' };
export const profilePayload = (p: HotelProfile) => ({ ...p, currency: p.currency.trim().toUpperCase(), timezone: p.timezone.trim(), stars: p.stars ? Number(p.stars) : null, address: p.address || null, groupName: p.groupName || null, segment: p.segment || null });

const ZONES: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/Paris'];

export const HotelProfileFields: React.FC<{ value: HotelProfile; onChange: (p: HotelProfile) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => {
  const listId = useId();
  const set = (k: keyof HotelProfile) => (v: string) => onChange({ ...value, [k]: v });
  return (
    <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <legend className="sr-only">Identité de l’hôtel</legend>
      <TextField label="Nom" required minLength={2} maxLength={120} value={value.name} onChange={set('name')} />
      <TextField label="Ville" required minLength={2} maxLength={120} value={value.city} onChange={set('city')} />
      <TextField label="Pays" required minLength={2} maxLength={120} value={value.country} onChange={set('country')} />
      <TextField className="lg:col-span-2" label="Adresse" maxLength={200} value={value.address} onChange={set('address')} hint="Sert à situer les événements proches." />
      <SelectField label="Étoiles" value={value.stars} onChange={set('stars')} options={[['', 'Non classé'], ...[1, 2, 3, 4, 5].map((n): [string, string] => [String(n), String(n)])]} />
      <Field label="Fuseau horaire" hint="Fixe le changement de jour des réservations.">{(id, d) => <><input id={id} aria-describedby={d} list={listId} required className={inputClass} value={value.timezone} onChange={(e) => set('timezone')(e.target.value)} /><datalist id={listId}>{ZONES.map((z) => <option key={z} value={z} />)}</datalist></>}</Field>
      <TextField label="Devise" required pattern="[A-Za-z]{3}" maxLength={3} value={value.currency} onChange={set('currency')} hint="Code à 3 lettres, par exemple EUR ou CHF." />
      <TextField label="Groupe ou enseigne" maxLength={200} value={value.groupName} onChange={set('groupName')} />
      <TextField label="Segment" maxLength={200} value={value.segment} onChange={set('segment')} hint="Affaires, loisirs…" />
    </fieldset>
  );
};
