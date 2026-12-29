/**
 * Remplit une base PostgreSQL LOCALE et jetable avec cinq hôtels synthétiques cohérents.
 * Refuse toute base qui n'est pas locale. Usage : voir scripts/dev/harness/README.md.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDaysIso, generateSyntheticHotel, SYNTHETIC_PROFILES } from "../../../src/domain/synthetic/hotelProfiles.ts";

const db = process.env.FLOWTYM_DEV_DB ?? "flowtym_dev";
const host = process.env.PGHOST ?? "localhost";
if (!["localhost", "127.0.0.1", "/var/run/postgresql"].includes(host)) throw new Error(`Refus : hôte non local (${host})`);
const asOf = process.env.FLOWTYM_DEV_AS_OF ?? new Date().toISOString();
const today = asOf.slice(0, 10);
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uid(1), ORG_B = uid(2);
const hotelId = (i: number) => uid(100 + i);
const USERS = [
  { id: uid(11), org: ORG, email: "rm@synthetique.test", name: "RM Synthétique", role: "revenue_manager" },
  { id: uid(12), org: ORG, email: "admin@synthetique.test", name: "Admin Synthétique", role: "admin" },
  { id: uid(13), org: ORG, email: "gm@synthetique.test", name: "Directeur Urbain", role: "gm", hotels: [0], membership: "hotel_gm" },
  { id: uid(14), org: ORG, email: "lecteur@synthetique.test", name: "Lecteur Urbain", role: "analyst", hotels: [0], membership: "viewer" },
  { id: uid(15), org: null, email: "super@synthetique.test", name: "Super Admin", role: "super_admin" },
  { id: uid(16), org: ORG_B, email: "rm-b@synthetique.test", name: "RM autre organisation", role: "revenue_manager" },
];

const dir = mkdtempSync(join(tmpdir(), "flowtym-seed-"));
const statements: string[] = ["\\set ON_ERROR_STOP 1", "begin;", "set local session_replication_role = replica;"];
let files = 0;
/** Insertion par jsonb_populate_recordset : les colonnes absentes gardent leur défaut SQL. */
function insert(table: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  for (let i = 0; i < rows.length; i += 4000) {
    const file = join(dir, `${files++}.json`);
    writeFileSync(file, JSON.stringify(rows.slice(i, i + 4000)));
    statements.push(`\\set content \`cat ${file}\``);
    statements.push(`insert into ${table}(${cols.join(",")}) select ${cols.join(",")} from jsonb_populate_recordset(null::${table}, :'content'::jsonb);`);
  }
}

insert("auth.users", USERS.map(({ id, email }) => ({ id, email })));
insert("public.organizations", [{ id: ORG, name: "[SYNTHÉTIQUE] Groupe Démo", slug: "demo-synthetique" }, { id: ORG_B, name: "[SYNTHÉTIQUE] Autre groupe", slug: "autre-synthetique" }]);
insert("public.users", USERS.map((u) => ({ id: u.id, organization_id: u.org, email: u.email, full_name: u.name, role: u.role })));

SYNTHETIC_PROFILES.forEach((profile, i) => {
  const h = hotelId(i), base = { organization_id: ORG, hotel_id: h };
  const data = generateSyntheticHotel(profile, { asOf });
  insert("public.hotels", [{
    id: h, organization_id: ORG, name: profile.name, group_name: "Groupe Démo", city: profile.city, country: "FR", stars: profile.stars,
    room_count: data.rooms, segment: profile.segment, base_adr: profile.baseRate, timezone: "Europe/Paris", currency: "EUR",
    rate_floor: Math.round(profile.baseRate * 0.55), rate_ceiling: Math.round(profile.baseRate * 3), max_rate_change_pct: 15, is_active: true,
  }]);
  insert("public.hotel_memberships", USERS.filter((u) => u.hotels?.includes(i)).map((u) => ({ ...base, user_id: u.id, membership_role: u.membership })));
  const typeId = new Map(profile.roomTypes.map((t, k) => [t.code, uid(1000 + i * 100 + k)]));
  const bar = uid(2000 + i * 100), nrf = uid(2001 + i * 100);
  insert("public.hotel_room_types", profile.roomTypes.map((t) => ({ ...base, id: typeId.get(t.code), code: t.code, name: t.name, capacity: t.capacity, rooms_count: t.rooms })));
  insert("public.hotel_rate_plans", [
    { ...base, id: bar, code: "BAR", name: "Meilleur tarif flexible", refundable: true, currency: "EUR", is_public: true, is_active: true },
    { ...base, id: nrf, code: "NRF", name: "Non remboursable", refundable: false, currency: "EUR", is_public: true, is_active: true },
  ]);
  insert("public.hotel_rate_plan_rules", [
    { ...base, rate_plan_id: bar, plan_nature: "reference", reference_rate_plan_id: null, calculation_mode: null, variation_value: null, rounding_rule: "nearest_euro" },
    { ...base, rate_plan_id: nrf, plan_nature: "derived", reference_rate_plan_id: bar, calculation_mode: "percent_minus", variation_value: 10, rounding_rule: "nearest_euro" },
  ]);
  insert("public.competitor_hotels", data.competitors.map((c, k) => ({ ...base, id: uid(3000 + i * 100 + k), competitor_name: c.name, stars: profile.stars, is_active: true })));
  insert("public.hotel_competitor_rate_observations", data.competitors.flatMap((c, k) => c.rates.map((r) => ({
    ...base, competitor_id: uid(3000 + i * 100 + k), competitor_name: c.name, stay_date: r.date, observed_at: r.observedAt, source_system: "synthetic_rate_shopper",
    rate_amount: r.rate, availability_status: r.rate === null ? "sold_out" : "available", room_type_label: "Standard", rate_plan_label: "BAR",
    los_nights: 1, guests_count: 2, breakfast_included: false, refundable: true, channel: "Booking.com", currency: "EUR",
  }))));
  insert("public.hotel_historical_daily", data.days.filter((d) => d.date < today).map((d) => {
    const dt = new Date(`${d.date}T00:00:00Z`), cap = d.capacity;
    return {
      ...base, stay_date: d.date, day_of_week: dt.getUTCDay(), month_of_year: dt.getUTCMonth() + 1, year_of_stay: dt.getUTCFullYear(),
      total_marketable_rooms: cap, available_rooms: cap, rooms_sold: d.sold, out_of_order_rooms: 0, complimentary_rooms: 0,
      occupancy_pct: +(100 * d.sold / cap).toFixed(2), reservations_count: d.arrivals, guests_count: d.guests, adr_net: d.sold ? +(d.revenue / d.sold).toFixed(2) : null,
      revpar: +(d.revenue / cap).toFixed(2), accommodation_revenue: d.revenue, total_revenue: +(d.revenue * 1.14).toFixed(2), distribution_cost: d.commission,
      cancellations_count: d.cancellations, public_bar: d.bar, otb_j90: d.otb[90], otb_j60: d.otb[60], otb_j30: d.otb[30], otb_j14: d.otb[14], otb_j7: d.otb[7],
      otb_j3: d.otb[3], otb_j1: d.otb[1], currency: "EUR", source_status: "imported", source_name: "synthetic_pms",
    };
  }));
  insert("public.hotel_historical_demand_snapshots", data.days.filter((d) => d.date < today && d.date >= addDaysIso(today, -500)).flatMap((d) =>
    [90, 60, 45, 30, 21, 14, 7, 3, 1, 0].map((l) => ({
      ...base, observation_date: addDaysIso(d.date, -l), arrival_date: d.date, days_before_arrival: l, rooms_booked_otb: d.otb[l],
      rooms_available: d.capacity - d.otb[l], projected_occupancy_pct: +(100 * d.otb[l] / d.capacity).toFixed(2), booked_revenue: d.otbRevenue[l],
      booked_adr: d.otb[l] ? +(d.otbRevenue[l] / d.otb[l]).toFixed(2) : null, public_rate: d.bar, source_status: "imported", source_name: "synthetic_pms",
    }))));

  // Quatre exports PMS datés : le dernier couvre un an d'arrivées passées, les autres l'avenir proche.
  const nowMs = Date.parse(asOf) - 3_600_000;
  for (const [k, age] of [7, 3, 1, 0].entries()) {
    const seen = new Date(nowMs - age * 86_400_000).toISOString(), seenDay = seen.slice(0, 10), job = uid(4000 + i * 100 + k);
    const from = age === 0 ? addDaysIso(today, -365) : seenDay;
    const rows = data.reservations.filter((r) => r.bookedAt <= seen && r.departure > from).map((r) => {
      const nights = Math.round((Date.parse(r.departure) - Date.parse(r.arrival)) / 86_400_000);
      const cancelled = r.cancelledAt !== null && r.cancelledAt <= seen;
      return {
        ...base, ingestion_job_id: job, source_system: "synthetic_pms", reservation_key: r.id, external_reservation_id: r.id,
        status: cancelled ? "cancelled" : r.noShow && r.arrival < seenDay ? "no_show" : r.departure <= seenDay ? "checked_out" : "confirmed",
        booked_at: r.bookedAt, cancelled_at: cancelled ? r.cancelledAt : null, arrival_date: r.arrival, departure_date: r.departure,
        rooms_count: 1, guests_count: r.guests, room_type_id: typeId.get(r.roomType), room_type_label: r.roomType, rate_plan_id: bar, rate_plan_label: "BAR",
        channel: r.channel, segment: r.segment, room_revenue: +(r.nightlyRate * nights).toFixed(2), revenue_basis: "net_of_tax", currency: "EUR", observed_at: seen,
      };
    });
    insert("public.data_ingestion_jobs", [{
      ...base, id: job, source_system: "synthetic_pms", job_type: "file_import:reservations", status: "completed", started_at: seen, finished_at: seen,
      records_read: rows.length, records_written: rows.length, records_rejected: 0, metadata: { synthetic: true }, created_by: uid(11),
    }]);
    insert("public.hotel_reservation_events", rows);
  }
  const snap = new Date(nowMs).toISOString();
  const future = data.days.filter((d) => d.date >= today && d.date <= addDaysIso(today, 180));
  insert("public.hotel_inventory_snapshots", future.flatMap((d) => profile.roomTypes.map((t) => {
    const sold = data.reservations.filter((r) => r.roomType === t.code && !r.cancelledAt && r.arrival <= d.date && r.departure > d.date).length;
    return {
      ...base, room_type_id: typeId.get(t.code), stay_date: d.date, snapshot_at: snap, source_system: "synthetic_pms", source_status: "imported",
      total_rooms: t.rooms, sellable_rooms: t.rooms, rooms_sold: sold, rooms_available: t.rooms - sold, out_of_order_rooms: 0,
      occupancy_pct: +(100 * sold / t.rooms).toFixed(2), current_bar: Math.round(d.bar * t.ratio), currency: "EUR", raw_payload: {},
    };
  })));
  insert("public.hotel_rate_plan_observations", future.flatMap((d) => profile.roomTypes.map((t) => ({
    ...base, room_type_id: typeId.get(t.code), rate_plan_id: bar, stay_date: d.date, snapshot_at: snap, source_system: "synthetic_pms", source_status: "imported",
    rate_amount: Math.round(d.bar * t.ratio), currency: "EUR", availability_status: "available", raw_payload: {},
  }))));
  insert("public.hotel_rate_calendar_entries", future.slice(0, 120).flatMap((d) => profile.roomTypes.map((t) => ({
    ...base, room_type_id: typeId.get(t.code), rate_plan_id: bar, stay_date: d.date, rate_amount: Math.round(d.bar * t.ratio), currency: "EUR", origin: "manual", updated_by: uid(11),
  }))));
  insert("public.hotel_budget_targets", data.budget.map((b) => ({
    ...base, granularity: "month", period_start: b.month, rooms_sold_target: b.rooms, occupancy_target_pct: b.occupancyPct, adr_target: b.adr,
    room_revenue_target: b.revenue, currency: "EUR", source_system: "synthetic_budget",
  })));
  insert("public.hotel_parameters_profiles", [{
    ...base, currency: "EUR", timezone: "Europe/Paris", floor_rate: Math.round(profile.baseRate * 0.55), ceiling_rate: Math.round(profile.baseRate * 3),
    max_daily_rate_change_pct: 15, distribution_cost_pct: 12, compset_config: [], room_type_config: [],
    demand_thresholds: { pricing_v1: {
      base_rate_plan_code: "BAR", reservation_reference_source_system: "synthetic_pms", weights: { occupancy: 35, pickup: 25, event: 0, compset: 40, market_demand: 0 },
      thresholds: { normal: 45, high: 62, exceptional: 82 }, rate_adjustments_pct: { low: -5, normal: 0, high: 6, exceptional: 12 },
      minimum_sources: 2, minimum_weight_coverage_pct: 50, max_observation_age_hours: 240, max_inventory_age_hours: 72, max_pickup_snapshot_age_hours: 48,
      pickup_window_weights: { "24h": 50, "3d": 30, "7d": 20 }, pickup_scale_pct_of_capacity: { "24h": 4, "3d": 8, "7d": 14 },
      occupancy_pace_curve: [{ lead_days: 0, expected_occupancy_pct: 74 }, { lead_days: 7, expected_occupancy_pct: 62 }, { lead_days: 30, expected_occupancy_pct: 38 }, { lead_days: 90, expected_occupancy_pct: 12 }],
      occupancy_pace_curve_source: "hotel_assumption", compset_los: 1, compset_pos: 2, minimum_compset_hotels: 3, compset_gap_scale_pct: 20,
      compset_room_type: "Standard", compset_rate_plan: "BAR", compset_channel: "Booking.com", compset_reference_room_type_code: profile.roomTypes[0].code,
    } },
  }]);
});
insert("public.hotels", [{ id: hotelId(50), organization_id: ORG_B, name: "[SYNTHÉTIQUE] Hôtel d'une autre organisation", city: "Lille", country: "FR", room_count: 20, timezone: "Europe/Paris", currency: "EUR", is_active: true }]);
statements.push("commit;", "analyze;");
const main = join(dir, "seed.sql");
writeFileSync(main, statements.join("\n"));
try {
  execFileSync("psql", ["-q", "-d", db, "-f", main], { stdio: ["ignore", "ignore", "inherit"], maxBuffer: 1 << 28 });
  console.log(`Base ${db} : 5 hôtels synthétiques au ${today}. Comptes : ${USERS.map((u) => u.email).join(", ")}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
