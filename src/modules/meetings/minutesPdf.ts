/** Compte rendu PDF : reprend uniquement la photo figée et ce qui a été saisi. */
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { fmtDate, fmtDay, fmtMoney, fmtNumber, fmtSigned, fmtStamp } from '../alerts/ui';
import { ACTION_STATUS, CADENCE, PERIOD_NATURE, type MeetingDetail } from './types';

// Les polices intégrées de jsPDF ignorent les espaces fines insécables produites par Intl.
const clean = (s: string) => s.replace(/[\u202f\u00a0\u2009]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/\u2212/g, '-').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/€/g, 'EUR');
const PRIORITY: Record<string, string> = { critique: 'Critique', haute: 'Haute', moyenne: 'Moyenne', information: 'Information' };

export function buildMinutesPdf(d: MeetingDetail, hotelName: string, printedAt: string): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), m = d.meeting, s = d.snapshot, closed = m.status === 'closed', W = 182, X = 14;
  const decisions = d.closing?.decisions ?? d.decisions, actions = d.closing?.actions ?? d.actions;
  let y = 18;
  const room = (h: number) => { if (y + h > 280) { doc.addPage(); y = 18; } };
  const line = (text: string, size = 9, bold = false, gray = 40) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(gray);
    for (const l of doc.splitTextToSize(clean(text), W) as string[]) { room(size * 0.45); doc.text(l, X, y); y += size * 0.45; }
  };
  const heading = (t: string) => { room(16); y += 5; line(t, 11, true, 20); y += 1.5; };
  const table = (head: string[], rows: string[][], right: number[] = []) => {
    autoTable(doc, { startY: y, margin: { left: X, right: X }, head: [head.map(clean)], body: rows.map((r) => r.map(clean)), theme: 'grid', styles: { fontSize: 7.5, cellPadding: 1.6, textColor: 40, lineColor: 220 }, headStyles: { fillColor: [241, 245, 249], textColor: 40, fontStyle: 'bold' },
      columnStyles: Object.fromEntries(right.map((i) => [i, { halign: 'right' as const }])), didParseCell: (c) => { if (c.section === 'head' && right.includes(c.column.index)) c.cell.styles.halign = 'right'; } });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  };
  line(hotelName, 9, true, 90); y += 2; line(m.title, 15, true, 20); y += 1;
  line(`${CADENCE[m.cadence]} · ${fmtDate(m.meeting_date)} · ${closed ? `clôturé le ${fmtStamp(m.closed_at)}${m.closedByName ? ` par ${m.closedByName}` : ''}` : 'PROJET, réunion non clôturée'}`);
  if (m.participants) line(`Participants : ${m.participants}`);
  if (s) {
    const cur = s.currency;
    heading('Position et rythme');
    table(['Période', 'Chambres', 'Occupation', 'ADR', 'RevPAR', 'CA', 'Pickup 7 j', 'Occ. vs N-1', 'CA vs N-1'], s.periods.map((p) => [`${p.label}\n${PERIOD_NATURE[p.nature]}${p.reason ? `\n${p.reason}` : ''}`, fmtNumber(p.rooms), p.occupancyPct === null ? 'n. d.' : `${fmtNumber(p.occupancyPct, 1)} %`, fmtMoney(p.adr, cur), fmtMoney(p.revpar, cur), fmtMoney(p.revenue, cur),
      p.nature === 'observed' ? 'sans objet' : fmtSigned(p.pickup7), fmtSigned(p.comparison?.occupancyPoints, 1, ' pts'), fmtSigned(p.comparison?.revenuePct, 1, ' %')]), [1, 2, 3, 4, 5, 6, 7, 8]);
    line(`Chiffres figés le ${fmtStamp(s.preparedAt)}, réservations au ${fmtStamp(s.sources.reservationsAsOf)}. N-1 à la même avance pour les nuits à venir. n. d. : non disponible.`, 7.5, false, 100);
    for (const u of s.unavailable) line(`Manquant, ${u.field} : ${u.reason}`, 7.5, false, 100);
    if (s.budget.length) { heading('Écart au budget'); table(['Mois', 'Budget', 'Atterrissage prévu', 'Écart'], s.budget.map((b) => [b.label, fmtMoney(b.target, cur), b.landing === null ? b.reason ?? 'n. d.' : fmtMoney(b.landing, cur), fmtSigned(b.gapPct, 1, ' %')]), [1, 2, 3]); }
    heading(`Alertes (${s.alerts.total} en cours)`);
    if (s.alerts.items.length) table(['Priorité', 'Alerte', 'Action suggérée'], s.alerts.items.map((a) => [PRIORITY[a.priority] ?? a.priority, a.title, a.suggestedAction])); else line(s.alerts.evaluatedAt ? 'Aucune alerte en cours.' : 'Alertes jamais évaluées.');
    heading(`Recommandations en attente (${s.recommendations.pending}, dont ${s.recommendations.changes} avec changement)`);
    if (s.recommendations.items.length) table(['Nuit', 'Typologie', 'Actuel', 'Proposé', 'Écart'], s.recommendations.items.map((r) => [fmtDay(r.stayDate), r.roomType, fmtMoney(r.current, cur), fmtMoney(r.suggested, cur), fmtSigned(r.deltaPct, 1, ' %')]), [2, 3, 4]); else line('Aucun changement de tarif proposé.');
    if (s.events.length) { heading('Événements validés'); table(['Événement', 'Du', 'Au', 'Impact / 100'], s.events.map((e) => [e.title, fmtDay(e.from), fmtDay(e.to), e.score === null ? 'n. d.' : String(e.score)]), [3]); }
    if (s.followUp.length) { heading('Suivi des actions précédentes, à la préparation'); table(['Action', 'Responsable', 'Échéance', 'Statut'], s.followUp.map((a) => [a.title, a.owner ?? 'À désigner', a.dueDate ? fmtDate(a.dueDate) : '-', `${ACTION_STATUS[a.status as keyof typeof ACTION_STATUS]?.label ?? a.status}${a.late ? ', en retard' : ''}`])); }
  } else line('Ordre du jour non préparé : aucun chiffre figé.');
  heading('Décisions');
  if (decisions.length) table(['Décision', 'Responsable', 'Échéance', 'Impact attendu (hypothèse)'], decisions.map((x) => [x.detail ? `${x.title}\n${x.detail}` : x.title, x.ownerName ?? 'À désigner', x.due_date ? fmtDate(x.due_date) : '-', x.expected_impact ?? '-'])); else line('Aucune décision enregistrée.');
  heading(closed ? "Plan d'actions, à la clôture" : "Plan d'actions");
  if (actions.length) table(['Action', 'Responsable', 'Échéance', 'Statut'], actions.map((a) => [a.title, a.ownerName ?? 'À désigner', a.due_date ? fmtDate(a.due_date) : '-', ACTION_STATUS[a.status].label])); else line('Aucune action enregistrée.');
  heading('Notes'); line(m.notes || 'Aucune note.');
  if (d.addenda.length) { heading('Addenda'); for (const a of d.addenda) { line(`${fmtStamp(a.created_at)}${a.authorName ? `, ${a.authorName}` : ''}`, 8, true); line(a.body); y += 2; } }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120); doc.text(clean(`FLOWTYM · édité le ${fmtStamp(printedAt)}`), X, 290); doc.text(`${i} / ${pages}`, X + W, 290, { align: 'right' }); }
  return doc;
}
