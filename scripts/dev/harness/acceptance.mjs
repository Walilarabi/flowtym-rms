/**
 * Recette visuelle : ouvre chaque écran du menu sur le banc d'essai, prend une capture et échoue si un écran
 * déborde en largeur, garde un squelette de chargement ou écrit une erreur dans la console.
 *
 *   node scripts/dev/harness/acceptance.mjs <desktop|tablet|mobile> <light|dark> <dossier> [ecran,ecran]
 *
 * Playwright doit être résolvable (NODE_PATH ou installation globale). BASE change l'adresse (défaut : banc 0).
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [, , device = 'desktop', theme = 'light', out = '/tmp/recette', only] = process.argv;
const base = process.env.BASE ?? 'http://127.0.0.1:3200', hotel = process.env.HOTEL ?? '00000000-0000-4000-8000-000000000100';
const [width, height] = { desktop: [1440, 900], tablet: [820, 1180], mobile: [390, 844] }[device];
const TABS = { command: 'Centre de commande', alerts: 'Alertes', meetings: 'Revenue Meeting', portfolio: 'Portefeuille', opportunities: 'Décisions RM', ratecalendar: 'Calendrier tarifaire', planning: 'Planning tarifaire', strategies: 'Stratégies & restrictions', groups: 'Groupes & déplacement', forecasting: 'Prévision 365 jours', budgets: 'Budget & atterrissage', reports: 'Rapports', compset: 'Rate shopper', market: 'Analyse du marché', calendar: 'Veille Événementielle', sources: 'Données & Inventaire', connectors: 'Connecteurs PMS / CM', assistant: 'Assistant RMS', automation: 'Automatisation', flowboard: 'Flowboard', pricing: 'Pricing Intelligent', forecast: 'Demande & événements', connectivity: 'Connectivité', settings: 'Paramètres & Profil', admin: 'Administration', guide: "Guide d'utilisation" };
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: 'fr-FR', timezoneId: 'Europe/Paris' })).newPage();
let errors = [], failed = 0;
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
page.on('pageerror', (e) => errors.push(`exception ${String(e).slice(0, 200)}`));
page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url().slice(0, 140)}`));
await page.goto(base);
await page.fill('input[type=email]', 'admin@synthetique.test');
await page.fill('input[type=password]', 'mfa');
await page.click('button[type=submit]');
await page.waitForSelector('aside nav', { state: 'attached', timeout: 20_000 });
await page.waitForFunction((h) => [...document.querySelectorAll('header select option')].some((o) => o.value === h), hotel, { timeout: 15_000 });
await page.locator('header select').first().selectOption(hotel);
if (theme === 'dark') await page.evaluate(() => document.documentElement.classList.add('dark'));
for (const [id, label] of Object.entries(TABS)) {
  if (only && !only.split(',').includes(id)) continue;
  errors = [];
  if (device !== 'desktop' && await page.getByRole('button', { name: 'Ouvrir le menu' }).count()) await page.getByRole('button', { name: 'Ouvrir le menu' }).click();
  await page.waitForTimeout(250);
  const started = Date.now();
  await page.locator('aside nav').getByRole('button', { name: label, exact: true }).click({ timeout: 5000 });
  await page.waitForTimeout(500);
  const settled = await page.waitForFunction(() => { const m = document.querySelector('main'); return !!m && !m.querySelector('[aria-hidden].animate-pulse:not(span), .animate-spin') && !/Chargement du module|Calcul en cours/.test(m.innerText); }, null, { timeout: 20_000 }).then(() => true, () => false);
  await page.waitForTimeout(500);
  const size = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, height: document.documentElement.scrollHeight }));
  await page.screenshot({ path: `${out}/${id}.png`, fullPage: size.height < 6500 });
  const problems = [...(size.over > 0 ? [`déborde de ${size.over} px`] : []), ...(settled ? [] : ['chargement jamais terminé']), ...new Set(errors)];
  if (problems.length) failed++;
  console.log(`${problems.length ? 'ÉCHEC' : 'ok   '} ${id.padEnd(14)} ${String(Date.now() - started).padStart(6)} ms ${problems.join(' ; ')}`);
}
await browser.close();
console.log(failed ? `${failed} écran(s) en échec` : 'RECETTE_OK');
process.exit(failed ? 1 : 0);
