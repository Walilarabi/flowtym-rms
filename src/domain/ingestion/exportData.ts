/**
 * Export tabulaire sûr (CSV et XLSX) : une seule fonction pour tout le produit.
 * Un tableur exécute une cellule texte qui commence par = + - @ : en CSV, elle est précédée d'une
 * apostrophe ; en XLSX, elle est typée « texte », jamais « formule ».
 */
import * as XLSX from "xlsx";

export type ExportValue = string | number | boolean | null | undefined;
export type ExportColumn<T> = { header: string; value: (row: T) => ExportValue };
export type ExportFormat = "csv" | "xlsx";

/** Neutralise une cellule texte exécutable. Un nombre écrit en texte (« -12,5 ») reste intact. */
export function neutralizeFormula(text: string): string {
  if (!/^[\s\u0000-\u001f]*[=+\-@\t\r]/.test(text)) return text;
  return /^[+-]?\d+([.,]\d+)?$/.test(text) ? text : `'${text}`;
}

export function csvCell(value: ExportValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value).replace(".", ",") : "";
  if (typeof value === "boolean") return value ? "oui" : "non";
  const s = neutralizeFormula(value);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV pour Excel français : UTF-8 avec BOM, point-virgule, virgule décimale. */
export function toCsv<T>(rows: T[], columns: ExportColumn<T>[]): string {
  return "\ufeff" + [columns.map((c) => csvCell(c.header)), ...rows.map((r) => columns.map((c) => csvCell(c.value(r))))].map((l) => l.join(";")).join("\r\n");
}

export function toXlsx<T>(rows: T[], columns: ExportColumn<T>[], sheetName: string, notes: string[] = []): Uint8Array {
  const sheet: XLSX.WorkSheet = {};
  const put = (r: number, c: number, v: ExportValue) => {
    if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return;
    sheet[XLSX.utils.encode_cell({ r, c })] = typeof v === "number" ? { t: "n", v } : typeof v === "boolean" ? { t: "b", v } : { t: "s", v: v.slice(0, 32_767) };
  };
  columns.forEach((c, i) => put(0, i, c.header));
  rows.forEach((row, r) => columns.forEach((c, i) => put(r + 1, i, c.value(row))));
  sheet["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: Math.max(0, columns.length - 1) } });
  sheet["!cols"] = columns.map((c) => ({ wch: Math.min(32, Math.max(10, c.header.length + 2)) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  // Provenance dans une feuille à part : la première feuille reste réimportable telle quelle.
  if (notes.length) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(notes.map((n) => [n])), "Lisez-moi");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export function buildExport<T>(format: ExportFormat, rows: T[], columns: ExportColumn<T>[], sheetName: string, notes: string[] = []): { content: string | Uint8Array; mime: string } {
  return format === "csv"
    ? { content: toCsv(rows, columns), mime: "text/csv;charset=utf-8" }
    : { content: toXlsx(rows, columns, sheetName, notes), mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}

type Row = Record<string, unknown>;
export type ExportDatasetId = "reservations" | "performance" | "rates" | "compset";
export type ExportDataset = {
  id: ExportDatasetId; label: string; description: string; table: string; select: string; dateColumn: string; dateLabel: string; sort: string;
  columns: ExportColumn<Row>[];
};
const v = (key: string) => (r: Row): ExportValue => { const x = r[key]; return x === null || x === undefined ? null : typeof x === "number" || typeof x === "boolean" ? x : String(x); };
const n = (key: string) => (r: Row): ExportValue => (r[key] === null || r[key] === undefined || !Number.isFinite(Number(r[key])) ? null : Number(r[key]));
const nested = (key: string, field: string) => (r: Row): ExportValue => { const o = r[key] as Row | null; return o && typeof o === "object" ? String(o[field] ?? "") : null; };
const col = (header: string, value: ExportColumn<Row>["value"]): ExportColumn<Row> => ({ header, value });

/** Colonnes exportées. Jamais de contenu brut importé (raw_payload, raw_record) ni d'identité de client. */
export const EXPORT_DATASETS: ExportDataset[] = [
  {
    id: "reservations", label: "Réservations", description: "Dernier état connu de chaque réservation. Aucune donnée d'identité.", table: "hotel_reservations_current", dateColumn: "arrival_date", dateLabel: "Arrivée", sort: "id",
    select: "id,external_reservation_id,channel_reference,status,booked_at,cancelled_at,arrival_date,departure_date,nights,rooms_count,guests_count,room_type_label,rate_plan_label,channel,segment,room_revenue,revenue_basis,currency,source_system,observed_at",
    columns: [
      col("Numéro de réservation", v("external_reservation_id")), col("Référence canal", v("channel_reference")), col("Statut", v("status")), col("Date de réservation", v("booked_at")), col("Date d'annulation", v("cancelled_at")),
      col("Arrivée", v("arrival_date")), col("Départ", v("departure_date")), col("Nuits", n("nights")), col("Chambres", n("rooms_count")), col("Personnes", n("guests_count")), col("Type de chambre", v("room_type_label")),
      col("Plan tarifaire", v("rate_plan_label")), col("Canal", v("channel")), col("Segment", v("segment")), col("CA hébergement", n("room_revenue")), col("Base du montant", v("revenue_basis")), col("Devise", v("currency")), col("Source", v("source_system")), col("Observé le", v("observed_at")),
    ],
  },
  {
    id: "performance", label: "Performance journalière", description: "Historique journalier de l'hôtel.", table: "hotel_historical_daily", dateColumn: "stay_date", dateLabel: "Date de séjour", sort: "id",
    select: "id,stay_date,total_marketable_rooms,available_rooms,rooms_sold,out_of_order_rooms,complimentary_rooms,occupancy_pct,adr_net,revpar,accommodation_revenue,total_revenue,public_bar,currency,source_name,source_status",
    columns: [
      col("Date de séjour", v("stay_date")), col("Chambres commercialisables", n("total_marketable_rooms")), col("Chambres disponibles", n("available_rooms")), col("Chambres vendues", n("rooms_sold")), col("Hors service", n("out_of_order_rooms")), col("Gratuités", n("complimentary_rooms")),
      col("Occupation %", n("occupancy_pct")), col("ADR HT", n("adr_net")), col("RevPAR", n("revpar")), col("CA hébergement", n("accommodation_revenue")), col("CA total", n("total_revenue")), col("Tarif public", n("public_bar")), col("Devise", v("currency")), col("Source", v("source_name")), col("Statut de la source", v("source_status")),
    ],
  },
  {
    id: "rates", label: "Tarifs et restrictions", description: "Planning tarifaire enregistré dans FLOWTYM. Ne prouve pas l'état du PMS ou des canaux.", table: "hotel_rate_calendar_entries", dateColumn: "stay_date", dateLabel: "Date de séjour", sort: "id",
    select: "id,stay_date,rate_amount,currency,min_stay,max_stay,closed_to_arrival,closed_to_departure,stop_sell,origin,updated_at,room:hotel_room_types(code,name),plan:hotel_rate_plans(code,name)",
    columns: [
      col("Date de séjour", v("stay_date")), col("Catégorie", nested("room", "code")), col("Nom de la catégorie", nested("room", "name")), col("Plan tarifaire", nested("plan", "code")), col("Tarif", n("rate_amount")), col("Devise", v("currency")),
      col("Durée minimale", n("min_stay")), col("Durée maximale", n("max_stay")), col("Fermé à l'arrivée", v("closed_to_arrival")), col("Fermé au départ", v("closed_to_departure")), col("Vente fermée", v("stop_sell")), col("Origine", v("origin")), col("Modifié le", v("updated_at")),
    ],
  },
  {
    id: "compset", label: "Relevés concurrents", description: "Relevés importés ou saisis, avec source et conditions.", table: "hotel_competitor_rate_observations", dateColumn: "stay_date", dateLabel: "Date de séjour", sort: "id",
    select: "id,stay_date,competitor_name,rate_amount,currency,availability_status,room_type_label,rate_plan_label,los_nights,guests_count,breakfast_included,refundable,channel,source_system,observed_at",
    columns: [
      col("Date de séjour", v("stay_date")), col("Concurrent", v("competitor_name")), col("Tarif", n("rate_amount")), col("Devise", v("currency")), col("Disponibilité", v("availability_status")), col("Type de chambre", v("room_type_label")), col("Conditions", v("rate_plan_label")),
      col("Nuits", n("los_nights")), col("Personnes", n("guests_count")), col("Petit-déjeuner", v("breakfast_included")), col("Remboursable", v("refundable")), col("Canal", v("channel")), col("Source", v("source_system")), col("Observé le", v("observed_at")),
    ],
  },
];
