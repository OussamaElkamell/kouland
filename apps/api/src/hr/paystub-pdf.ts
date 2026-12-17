import { readFileSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import type { PaperSize, PayslipLine } from "@kouland/contracts";
import { PAYSTUB_WORDS, stubLineName, type StubLocale } from "./paystub-words";

/** One printed row: this payslip's amount and the year to date (null: shown on an earlier row of the same kind). */
export interface StubRow {
  kind: PayslipLine["kind"];
  category: string | null;
  label: string | null;
  hours: number | null;
  rate: number | null;
  percent: number | null;
  /** Null: nothing this time, only a year-to-date figure. */
  amount: number | null;
  ytd: number | null;
}
export interface StubTotals {
  gross: number;
  taxes: number;
  deductions: number;
  net: number;
  employerTaxes: number;
}

/** Everything printed on a paystub, as it was when the pay run was finalized. */
export interface StubData {
  locale: StubLocale;
  currency: string;
  number: string;
  version: number;
  company: { name: string; address: string; phone: string; taxId: string; showLogo: boolean };
  employee: { name: string; number: string; jobTitle: string; department: string | null; address: string[] };
  pay: {
    type: "SALARY" | "HOURLY";
    rate: number;
    frequency: "WEEKLY" | "BIWEEKLY" | "SEMIMONTHLY" | "MONTHLY";
    method: "DIRECT_DEPOSIT" | "CHECK" | "CASH" | "OTHER" | null;
    accountLast4: string | null;
    /** US employees only. */
    filingStatus: "SINGLE" | "MARRIED_JOINTLY" | "HEAD_OF_HOUSEHOLD" | null;
    hours: number | null;
  };
  period: { start: string; end: string; payDate: string };
  year: number;
  rows: StubRow[];
  totals: StubTotals;
  ytd: StubTotals;
  /** Correction runs: what had been paid for the period before this one. */
  correction: { previous: StubTotals } | null;
}

/** Next to src/ and dist/ alike. */
const ASSETS = join(__dirname, "../../assets/paystub");
let assets: { regular: Buffer; semibold: Buffer; display: Buffer; logo: Buffer } | null = null;
export const loadAssets = () =>
  (assets ??= {
    regular: readFileSync(join(ASSETS, "Inter-Regular.ttf")),
    semibold: readFileSync(join(ASSETS, "Inter-SemiBold.ttf")),
    display: readFileSync(join(ASSETS, "Manrope-ExtraBold.ttf")),
    logo: readFileSync(join(ASSETS, "kouland-technology-logo.png")),
  });

const INK = "#03090F";
const MUTED = "#5B6672";
const RULE = "#D9E7F1";
const PANEL = "#F3F7FA";
const MARGIN = 42;
const FOOTER = 34;
const ROW = 15;
/** Figures of equal width, so columns of amounts line up. */
const FIGURES = { features: ["tnum" as const] };

/** Draws a paystub. Pure: the same data gives the same page content. */
export function renderPaystub(data: StubData, size: PaperSize): Promise<Buffer> {
  const w = PAYSTUB_WORDS[data.locale];
  const intl = data.locale === "en" ? "en-US" : data.locale;
  const money = new Intl.NumberFormat(intl, { style: "currency", currency: data.currency, currencyDisplay: "narrowSymbol" });
  const plain = new Intl.NumberFormat(intl, { maximumFractionDigits: 2 });
  const dates = new Intl.DateTimeFormat(intl, { dateStyle: "medium", timeZone: "UTC" });
  const percent = new Intl.NumberFormat(intl, { style: "percent", maximumFractionDigits: 2 });
  // The fonts have no narrow space (French thousands): a normal one takes its place.
  const spaced = (value: string) => value.replace(/\u202f/g, "\u00a0");
  const cash = (n: number) => spaced(money.format(n));
  const date = (iso: string) => dates.format(new Date(`${iso}T00:00:00Z`));
  const files = loadAssets();

  const doc = new PDFDocument({
    size: size === "a4" ? "A4" : "LETTER",
    margin: MARGIN,
    bufferPages: true,
    lang: data.locale,
    displayTitle: true,
    info: { Title: `${w.title} ${data.number}`, Author: data.company.name, Subject: `${data.period.start} – ${data.period.end}` },
  });
  doc.registerFont("regular", files.regular);
  doc.registerFont("semibold", files.semibold);
  doc.registerFont("display", files.display);
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const left = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const right = left + width;
  const bottom = doc.page.height - MARGIN - FOOTER;
  let y = MARGIN;

  const text = (value: string, x: number, top: number, options: { font?: string; size?: number; color?: string; width?: number; align?: "left" | "right" } = {}) => {
    doc.font(options.font ?? "regular").fontSize(options.size ?? 9).fillColor(options.color ?? INK);
    doc.text(value, x, top, { width: options.width, align: options.align, ...FIGURES });
    return doc.y;
  };
  /** One line only, cut with an ellipsis when it does not fit. */
  const cell = (value: string, x: number, top: number, cellWidth: number, options: { font?: string; size?: number; color?: string; align?: "left" | "right" } = {}) => {
    doc.font(options.font ?? "regular").fontSize(options.size ?? 9).fillColor(options.color ?? INK);
    doc.text(value, x, top, { width: cellWidth, align: options.align, height: 12, ellipsis: true, ...FIGURES });
  };
  const rule = (top: number, color = RULE) => doc.moveTo(left, top).lineTo(right, top).lineWidth(0.7).strokeColor(color).stroke();
  /** Starts a new page when `height` does not fit on this one. */
  const room = (height: number) => {
    if (y + height <= bottom) return false;
    doc.addPage();
    y = MARGIN;
    return true;
  };

  // ---- Company and document ----
  const half = width / 2 - 10;
  let leftY = y;
  if (data.company.showLogo) {
    doc.image(files.logo, left, y, { width: 132 });
    leftY = y + 48;
  }
  leftY = text(data.company.name, left, leftY, { font: data.company.showLogo ? "semibold" : "display", size: data.company.showLogo ? 9.5 : 15, width: half });
  for (const line of [...data.company.address.split("\n"), data.company.phone, data.company.taxId ? `${w.taxId}: ${data.company.taxId}` : ""].map((l) => l.trim()).filter(Boolean)) {
    leftY = text(line, left, leftY + 1, { color: MUTED, size: 8.5, width: half });
  }
  let rightY = text(w.title, right - half, y, { font: "display", size: 20, width: half, align: "right" });
  const facts: Array<[string, string]> = [
    [w.number, data.version > 1 ? `${data.number} · ${w.version(data.version)}` : data.number],
    [w.period, `${date(data.period.start)} – ${date(data.period.end)}`],
    [w.payDate, date(data.period.payDate)],
  ];
  rightY += 4;
  for (const [label, value] of facts) {
    cell(label, right - half, rightY, half - 160, { color: MUTED, size: 8.5, align: "right" });
    cell(value, right - 155, rightY, 155, { font: "semibold", size: 8.5, align: "right" });
    rightY += 13;
  }
  y = Math.max(leftY, rightY) + 14;
  rule(y);
  y += 12;

  // ---- Employee and pay ----
  const block = (title: string, lines: string[], x: number) => {
    let top = text(title.toUpperCase(), x, y, { font: "semibold", size: 7.5, color: MUTED, width: half }) + 2;
    lines.forEach((line, i) => {
      top = text(line, x, top, { font: i === 0 ? "semibold" : "regular", size: i === 0 ? 10.5 : 8.5, color: i === 0 ? INK : MUTED, width: half }) + 1;
    });
    return top;
  };
  const p = data.pay;
  const employeeEnd = block(w.employee, [data.employee.name, `${w.employeeId}: ${data.employee.number}`, [data.employee.jobTitle, data.employee.department].filter(Boolean).join(" · "), ...data.employee.address].filter(Boolean), left);
  const payEnd = block(
    w.pay,
    [
      p.type === "HOURLY" ? w.perHour(cash(p.rate)) : w.perYear(cash(p.rate)),
      w.frequency[p.frequency],
      p.hours !== null ? w.hoursWorked(plain.format(p.hours)) : "",
      p.method ? (p.method === "DIRECT_DEPOSIT" && p.accountLast4 ? `${w.method[p.method]} •••• ${p.accountLast4}` : w.method[p.method]) : "",
      p.filingStatus ? `${w.filing}: ${w.filingStatus[p.filingStatus]}` : "",
    ].filter(Boolean),
    left + half + 20,
  );
  y = Math.max(employeeEnd, payEnd) + 12;

  // ---- This payment at a glance ----
  const tiles: Array<[string, number]> = [
    [w.gross, data.totals.gross],
    [w.taxes, data.totals.taxes],
    [w.deductions, data.totals.deductions],
    [w.net, data.totals.net],
  ];
  doc.roundedRect(left, y, width, 44, 8).fill(PANEL);
  tiles.forEach(([label, amount], i) => {
    const x = left + 14 + (i * (width - 28)) / 4;
    cell(label, x, y + 9, width / 4 - 14, { size: 8, color: MUTED });
    cell(cash(amount), x, y + 22, width / 4 - 14, { font: i === 3 ? "display" : "semibold", size: i === 3 ? 13 : 11 });
  });
  y += 58;

  if (data.version > 1) {
    y = text(w.correctionNote(data.number), left, y, { size: 8.5, color: MUTED, width }) + 10;
  }

  // ---- Lines ----
  const amountWidth = 88;
  const columns = { hours: right - amountWidth * 2 - 140, rate: right - amountWidth * 2 - 80, current: right - amountWidth * 2, ytd: right - amountWidth };
  const heading = (title: string, withHours: boolean) => {
    cell(title, left, y, (withHours ? columns.hours : columns.current) - left - 8, { font: "semibold", size: 10 });
    const small = { size: 7.5, color: MUTED, align: "right" as const };
    if (withHours) {
      cell(w.hours, columns.hours, y + 2, 55, small);
      cell(w.rate, columns.rate, y + 2, 75, small);
    }
    cell(w.current, columns.current, y + 2, amountWidth, small);
    cell(w.ytd(data.year), columns.ytd, y + 2, amountWidth, small);
    y += 15;
    rule(y, INK);
    y += 5;
  };
  const table = (title: string, kind: PayslipLine["kind"], total: number, ytdTotal: number) => {
    const rows = data.rows.filter((r) => r.kind === kind);
    if (rows.length === 0 && total === 0 && ytdTotal === 0) return;
    const withHours = rows.some((r) => r.hours !== null);
    // The title never stays alone at the foot of a page.
    room(20 + ROW * Math.min(3, rows.length + 1));
    heading(title, withHours);
    for (const r of rows) {
      if (room(ROW)) heading(title, withHours);
      const name = stubLineName(data.locale, r) + (r.percent !== null ? ` (${spaced(percent.format(r.percent / 100))})` : "");
      cell(name, left, y, (r.hours !== null ? columns.hours : r.rate !== null ? columns.rate : columns.current) - left - 8);
      if (r.hours !== null) cell(plain.format(r.hours), columns.hours, y, 55, { align: "right" });
      if (r.rate !== null) cell(cash(r.rate), columns.rate, y, 75, { align: "right" });
      cell(r.amount === null ? "—" : cash(r.amount), columns.current, y, amountWidth, { align: "right" });
      if (r.ytd !== null) cell(cash(r.ytd), columns.ytd, y, amountWidth, { align: "right", color: MUTED });
      y += ROW;
    }
    room(ROW + 4);
    rule(y);
    y += 4;
    cell(w.total, left, y, 200, { font: "semibold" });
    cell(cash(total), columns.current, y, amountWidth, { font: "semibold", align: "right" });
    cell(cash(ytdTotal), columns.ytd, y, amountWidth, { font: "semibold", align: "right", color: MUTED });
    y += ROW + 12;
  };
  table(w.earnings, "EARNING", data.totals.gross, data.ytd.gross);
  table(w.taxes, "TAX", data.totals.taxes, data.ytd.taxes);
  table(w.deductions, "DEDUCTION", data.totals.deductions, data.ytd.deductions);

  room(30);
  doc.roundedRect(left, y, width, 26, 8).fill(PANEL);
  cell(w.netPay, left + 10, y + 8, 200, { font: "semibold", size: 10 });
  cell(cash(data.totals.net), columns.current - 20, y + 7, amountWidth + 20, { font: "display", size: 11, align: "right" });
  cell(cash(data.ytd.net), columns.ytd, y + 8, amountWidth - 10, { font: "semibold", align: "right", color: MUTED });
  y += 42;

  table(w.employer, "EMPLOYER", data.totals.employerTaxes, data.ytd.employerTaxes);

  // ---- Corrections: before, this payment, after ----
  if (data.correction) {
    const before = data.correction.previous;
    room(90);
    cell(w.correctedPeriod, left, y, 260, { font: "semibold", size: 10 });
    const col = (i: number) => right - amountWidth * (3 - i);
    [w.before, w.thisPayment, w.after].forEach((label, i) => cell(label, col(i), y + 2, amountWidth, { size: 7.5, color: MUTED, align: "right" }));
    y += 15;
    rule(y, INK);
    y += 5;
    for (const [label, key] of [[w.gross, "gross"], [w.taxes, "taxes"], [w.deductions, "deductions"], [w.netPay, "net"]] as const) {
      const font = key === "net" ? "semibold" : "regular";
      cell(label, left, y, 200, { font });
      [before[key], data.totals[key], before[key] + data.totals[key]].forEach((amount, i) => cell(cash(amount), col(i), y, amountWidth, { font, align: "right" }));
      y += ROW;
    }
    y += 12;
  }

  // ---- Foot of each page ----
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    // Writing below the margin would otherwise open a new page.
    doc.page.margins.bottom = 0;
    const top = doc.page.height - MARGIN - 14;
    rule(top - 8);
    cell(w.footer(data.company.name.replace(/\.$/, "")), left, top, width - 170, { size: 7.5, color: MUTED });
    cell(`${data.number} · ${w.page(i + 1, pages.count)}`, right - 165, top, 165, { size: 7.5, color: MUTED, align: "right" });
  }
  doc.end();
  return done;
}
