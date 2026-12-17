import PDFDocument from "pdfkit";
import type { CrmLocale, HrReport, PaperSize } from "@kouland/contracts";
import { loadAssets } from "./paystub-pdf";
import { REPORT_WORDS } from "./report-words";

const INK = "#03090F";
const MUTED = "#5B6672";
const RULE = "#D9E7F1";
const PANEL = "#F3F7FA";
const MARGIN = 36;
const FOOTER = 28;
const ROW = 14;
const GAP = 6;
const FIGURES = { features: ["tnum" as const] };
/** Columns that may be cut short when the page is too narrow for everything. */
const FLEXIBLE = ["employee", "department", "notes", "approvedBy"];
const NARROWEST = 58;

export interface ReportHead {
  locale: CrmLocale;
  company: string;
  showLogo: boolean;
  /** The dates and who the report is about. */
  subtitle: string;
  made: string;
}

const spaced = (value: string) => value.replace(/ /g, " ");

/** A report as a landscape table: headings on every page, totals at the end. */
export async function renderReport(report: HrReport, head: ReportHead, size: PaperSize): Promise<Buffer> {
  const w = REPORT_WORDS[head.locale];
  const intl = head.locale === "en" ? "en-US" : head.locale;
  const dates = new Intl.DateTimeFormat(intl, { dateStyle: "medium", timeZone: "UTC" });
  const hours = new Intl.NumberFormat(intl, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const plain = new Intl.NumberFormat(intl, { maximumFractionDigits: 2 });
  const monies = new Map<string, Intl.NumberFormat>();
  const money = (amount: number, currency: string) => {
    let format = monies.get(currency);
    if (!format) monies.set(currency, (format = new Intl.NumberFormat(intl, { style: "currency", currency, currencyDisplay: "narrowSymbol" })));
    return format.format(amount);
  };
  const shown = (value: string | number | null, type: HrReport["columns"][number]["type"], currency: string) => {
    if (value === null || value === "" || (value === 0 && type === "minutes")) return "";
    if (typeof value === "string") return type === "date" && /^\d{4}-/.test(value) ? dates.format(new Date(value)) : value;
    if (type === "money") return spaced(money(value, currency));
    return spaced((type === "hours" ? hours : plain).format(value));
  };

  const files = loadAssets();
  const doc = new PDFDocument({ size: size === "a4" ? "A4" : "LETTER", layout: "landscape", margin: MARGIN, bufferPages: true, lang: head.locale, displayTitle: true, info: { Title: `${report.title} ${head.subtitle}`, Author: head.company } });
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
  const bottom = doc.page.height - MARGIN - FOOTER;
  const cell = (value: string, x: number, top: number, cellWidth: number, options: { font?: string; size?: number; color?: string; align?: "left" | "right"; height?: number } = {}) => {
    doc.font(options.font ?? "regular").fontSize(options.size ?? 7.5).fillColor(options.color ?? INK);
    doc.text(value, x, top, { width: cellWidth, align: options.align, height: options.height ?? 10, ellipsis: true, ...FIGURES });
  };

  // ---- Title ----
  let y = MARGIN;
  if (head.showLogo) doc.image(files.logo, left, y, { width: 110 });
  else cell(head.company, left, y, width / 2, { font: "display", size: 14, height: 20 });
  cell(report.title, left + width / 2, y, width / 2, { font: "display", size: 16, align: "right", height: 22 });
  cell(head.subtitle, left + width / 3, y + 22, (width * 2) / 3, { size: 8.5, color: MUTED, align: "right", height: 12 });
  y += 46;

  // ---- Table ----
  // The employee number is in the CSV; here the name is enough and the space is needed.
  const columns = report.columns.map((column, index) => ({ ...column, index })).filter((column) => column.key !== "number");
  // As wide as their widest value and their heading on two lines; what is left over is shared out, and when
  // there is not enough room the long text columns give way.
  const widest = (column: (typeof columns)[number]) => {
    doc.font("semibold").fontSize(7);
    // The narrowest way to write the heading on two lines.
    const words = column.label.split(" ");
    const heading = Math.min(...words.map((_, i) => Math.max(doc.widthOfString(words.slice(0, i + 1).join(" ")), doc.widthOfString(words.slice(i + 1).join(" ")))));
    doc.fontSize(7.5);
    const values = new Set([...report.rows, ...report.totals].map((row, i) => shown(row[column.index] ?? null, column.type, report.currencies[i] ?? "USD")));
    return Math.max(heading, ...[...values].map((value) => doc.widthOfString(value, FIGURES))) + GAP + 2;
  };
  const widths = columns.map(widest);
  const total = () => widths.reduce((s, v) => s + v, 0);
  const flexible = columns.flatMap((column, i) => (FLEXIBLE.includes(column.key) ? [i] : []));
  for (let pass = 0; pass < 5 && total() > width; pass++) {
    const over = total() - width;
    const shrinkable = flexible.filter((i) => widths[i]! > NARROWEST);
    const sum = shrinkable.reduce((s, i) => s + widths[i]!, 0);
    for (const i of shrinkable) widths[i] = Math.max(NARROWEST, widths[i]! - (over * widths[i]!) / sum);
  }
  const scale = width / total();
  let x = left;
  const cells = columns.map((c, i) => {
    const at = { ...c, x: x + GAP / 2, width: widths[i]! * scale - GAP, align: c.type === "text" || c.type === "date" ? ("left" as const) : ("right" as const) };
    x += widths[i]! * scale;
    return at;
  });
  const heading = () => {
    doc.rect(left, y, width, 24).fill(PANEL);
    for (const c of cells) cell(c.label, c.x, y + 4, c.width, { font: "semibold", size: 7, color: MUTED, align: c.align, height: 18 });
    y += 28;
  };
  const line = (row: Array<string | number | null>, currency: string, font = "regular") => {
    if (y + ROW > bottom) {
      doc.addPage();
      y = MARGIN;
      heading();
    }
    for (const c of cells) {
      const value = shown(row[c.index] ?? null, c.type, currency);
      if (value) cell(value, c.x, y, c.width, { font, align: c.align });
    }
    y += ROW - 2;
    doc.moveTo(left, y - 1).lineTo(left + width, y - 1).lineWidth(0.4).strokeColor(RULE).stroke();
    y += 2;
  };
  heading();
  if (report.rows.length === 0) cell(w.empty, left, y + 6, width, { size: 9, color: MUTED, height: 14 });
  for (const [i, row] of report.rows.entries()) {
    line(row, report.currencies[i] ?? "USD");
    // A long report must not hold up everyone else's requests.
    if (i % 100 === 99) await new Promise((resolve) => setImmediate(resolve));
  }
  report.totals.forEach((row, i) => line(row, report.currencies[report.rows.length + i] ?? "USD", "semibold"));

  // ---- Foot of each page ----
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(pages.start + i);
    doc.page.margins.bottom = 0;
    const top = doc.page.height - MARGIN - 10;
    cell(`${head.company} · ${w.confidential} · ${head.made}`, left, top, width - 120, { size: 7, color: MUTED });
    cell(w.page(i + 1, pages.count), left + width - 115, top, 115, { size: 7, color: MUTED, align: "right" });
  }
  doc.end();
  return done;
}
