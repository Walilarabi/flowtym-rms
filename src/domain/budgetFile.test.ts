import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { budgetCsv, budgetXlsx, importBudget, safeCell } from "../modules/budgets/budgetFile.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const lines = [{ month: "2028-01-01", segment: "total", rooms_sold: 300, room_revenue: 30_000.5 }, { month: "2028-02-01", segment: "total", rooms_sold: 0, room_revenue: 0 }];

test("export puis import : aller-retour identique en CSV et en Excel", () => {
  assert.deepEqual(importBudget(enc(budgetCsv(lines)), "b.csv", 2028, 10).lines, lines);
  assert.deepEqual(importBudget(budgetXlsx(lines), "b.xlsx", 2028, 10).lines, lines);
  const seg = [{ ...lines[0], segment: "Loisir" }, { ...lines[0], segment: "Affaires" }];
  const back = importBudget(budgetXlsx(seg), "b.xlsx", 2028, 10);
  assert.equal(back.bySegment, true);
  assert.deepEqual(back.lines, seg);
});

test("export : aucune cellule interprétable comme formule", () => {
  for (const s of ["=1+1", "+33", "-2", "@SUM(A1)", "\t=1"]) assert.equal(safeCell(s), `'${s}`);
  assert.equal(safeCell(-5), -5);
  const evil = [{ ...lines[0], segment: '=HYPERLINK("http://x";"y")' }];
  assert.ok(budgetCsv(evil).includes(`"'=HYPERLINK(""http://x"";""y"")"`));
  const ws = XLSX.read(budgetXlsx(evil), { type: "array" }).Sheets.Budget;
  assert.equal(ws.B2.f, undefined);
  assert.equal(ws.B2.t, "s");
});

test("import : occupation convertie sur 29 jours en février bissextile, CA déduit de l'ADR", () => {
  const r = importBudget(enc("Mois;Taux d'occupation;ADR\r\nfévrier 2028;50 %;100\r\nTotal;50;100\r\n"), "b.csv", 2028, 10);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.lines, [{ month: "2028-02-01", segment: "total", rooms_sold: 145, room_revenue: 14_500 }]);
});

test("import : erreurs localisées, jamais de valeur devinée", () => {
  const bad = importBudget(enc("Mois;Nuitées;ADR;CA hébergement\r\n2028-01;300;100;50000\r\n2027-02;1;1;1\r\n2028-03;abc;100;\r\n2028-04;10;;\r\n2028-05;10;100;1000\r\n2028-05;10;100;1000\r\n"), "b.csv", 2028, 10);
  assert.equal(bad.errors.length, 5);
  assert.match(bad.errors[0], /Ligne 2 : nuitées × ADR/);
  assert.equal(bad.lines.length, 1);
  assert.match(importBudget(enc("A;B\r\n1;2\r\n"), "b.csv", 2028, 10).errors[0], /Mois/);
});
