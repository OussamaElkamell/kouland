"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@kouland/ui";

/**
 * Dashboard pieces: number cards, a donut, a progress ring, a bar chart and a card with a title. Series colours are
 * the --chart-1…6 variables (slot 1 is the brand), always in that order; text stays in the text colours.
 */

export const SERIES = 6;
export const seriesColor = (index: number) => `rgb(var(--chart-${(index % SERIES) + 1}))`;

/** A card with a title, an optional link on the right and its content. */
export function DashCard({ title, href, link, actions, className = "", children }: { title: string; href?: string; link?: string; actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`card flex min-w-0 flex-col p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-base font-bold">{title}</h2>
        {actions}
        {href && link && (
          <Link href={href} className="group inline-flex items-center gap-1 text-sm font-semibold text-brand-text">
            {link}
            <Icon name="arrow" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** Change against an earlier value, e.g. "+6.4%", in success or error colour with an arrow; null when unknown. */
export function Trend({ value, previous, label, upIsGood = true }: { value: number; previous: number | null | undefined; label?: string; /** "neutral": a change that is neither good nor bad (e.g. costs). */ upIsGood?: boolean | "neutral" }) {
  if (previous === null || previous === undefined || previous === 0 || value === previous) {
    return label ? <span className="text-xs text-text-faint">{label}</span> : null;
  }
  const change = ((value - previous) / Math.abs(previous)) * 100;
  const tone = upIsGood === "neutral" ? "text-text" : change > 0 === upIsGood ? "text-success" : "text-error";
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span className={`flex items-center gap-0.5 text-xs font-bold tabular-nums ${tone}`}>
        <Icon name="arrow" className={`h-3 w-3 ${change > 0 ? "-rotate-90" : "rotate-90"}`} />
        {change > 0 ? "+" : "−"}
        {Math.abs(change) >= 10 ? Math.round(Math.abs(change)) : Math.abs(change).toFixed(1)}%
      </span>
      {label && <span className="text-xs text-text-faint">{label}</span>}
    </span>
  );
}

/** A headline number with a coloured icon, a note and, on the right, its trend. */
export function KpiCard({ icon, slot, label, value, note, trend, href }: { icon: IconName; slot: number; label: string; value: ReactNode; note?: ReactNode; trend?: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full" style={{ background: `rgb(var(--chart-${slot + 1}) / 0.14)`, color: seriesColor(slot) }} aria-hidden="true">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-text-muted" title={typeof label === "string" ? label : undefined}>
          {label}
        </span>
        <span className="mt-0.5 block truncate font-display text-2xl font-extrabold leading-tight tracking-tight tabular-nums">{value}</span>
        <span className="mt-1 flex flex-wrap items-end justify-between gap-x-3 gap-y-0.5">
          {note ? <span className="max-w-full flex-none truncate text-xs text-text-muted">{note}</span> : <span />}
          {trend && <span className="flex-none">{trend}</span>}
        </span>
      </span>
    </>
  );
  return href ? (
    <Link href={href} className="card card-hover flex items-start gap-4 p-5">
      {body}
    </Link>
  ) : (
    <div className="card flex items-start gap-4 p-5">{body}</div>
  );
}

export interface Slice {
  label: string;
  value: number;
  /** Shown in the legend instead of the number (e.g. money). */
  display?: string;
}

/** A donut with its total in the middle and a legend (label, value, share) beside it. Hovering highlights a slice. */
export function Donut({ slices, total, totalLabel, emptyText }: { slices: Slice[]; total: string; totalLabel: string; emptyText: string }) {
  const [active, setActive] = useState<number | null>(null);
  const sum = slices.reduce((s, slice) => s + slice.value, 0);
  if (sum <= 0) return <p className="flex flex-1 items-center justify-center py-8 text-sm text-text-muted">{emptyText}</p>;
  const r = 70;
  const length = 2 * Math.PI * r;
  // A 2-unit gap between slices, unless there is only one.
  const gap = slices.filter((s) => s.value > 0).length > 1 ? 2 : 0;
  let offset = 0;
  const share = (value: number) => {
    const pct = (value / sum) * 100;
    return `${pct >= 10 || pct === 0 ? Math.round(pct) : pct.toFixed(1)}%`;
  };
  const shown = active === null ? null : slices[active];
  return (
    <div className="flex flex-wrap items-center justify-center gap-5">
      <div className="relative h-44 w-44 flex-none">
        <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90" role="img" aria-label={`${totalLabel}: ${total}`}>
          {slices.map((slice, i) => {
            const part = (slice.value / sum) * length;
            const dash = Math.max(part - gap, 0.001);
            const circle = (
              <circle
                key={slice.label + i}
                cx="90"
                cy="90"
                r={r}
                fill="none"
                stroke={seriesColor(i)}
                strokeWidth={active === i ? 30 : 26}
                strokeDasharray={`${dash} ${length - dash}`}
                strokeDashoffset={-offset}
                opacity={active === null || active === i ? 1 : 0.35}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                className="cursor-default transition-[opacity,stroke-width]"
              >
                <title>{`${slice.label}: ${slice.display ?? slice.value} (${share(slice.value)})`}</title>
              </circle>
            );
            offset += part;
            return circle;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
          <span className="font-display text-xl font-extrabold leading-tight tabular-nums">{shown ? (shown.display ?? shown.value) : total}</span>
          <span className="mt-0.5 line-clamp-2 text-xs text-text-muted">{shown ? shown.label : totalLabel}</span>
        </div>
      </div>
      <ul className="min-w-[13rem] flex-1 text-sm">
        {slices.map((slice, i) => (
          <li
            key={slice.label + i}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 ${active === i ? "bg-surface-2" : ""}`}
          >
            <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: seriesColor(i) }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{slice.label}</span>
            <span className="font-semibold tabular-nums">{slice.display ?? slice.value}</span>
            <span className="w-12 text-right text-xs tabular-nums text-text-muted">{share(slice.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Progress as a ring in the brand gradient: the percentage, "done / total" and a label in the middle. */
export function Ring({ done, total, label, children }: { done: number; total: number; label: string; children?: ReactNode }) {
  const id = useId().replace(/:/g, "");
  const r = 74;
  const length = 2 * Math.PI * r;
  const ratio = total > 0 ? Math.min(done / total, 1) : 0;
  return (
    <div className="flex flex-1 flex-col items-center">
      <div className="relative h-48 w-48">
        <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90" role="img" aria-label={`${label}: ${done} / ${total}`}>
          <defs>
            <linearGradient id={`ring-${id}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="rgb(var(--brand-g1))" />
              <stop offset="50%" stopColor="rgb(var(--brand-g2))" />
              <stop offset="100%" stopColor="rgb(var(--brand-g3))" />
            </linearGradient>
          </defs>
          <circle cx="90" cy="90" r={r} fill="none" stroke="rgb(var(--color-surface-2))" strokeWidth="14" />
          {ratio > 0 && <circle cx="90" cy="90" r={r} fill="none" stroke={`url(#ring-${id})`} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${ratio * length} ${length}`} />}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-4xl font-extrabold tracking-tight tabular-nums">{Math.round(ratio * 100)}%</span>
          <span className="mt-1 text-sm font-semibold tabular-nums">
            {done} / {total}
          </span>
          <span className="text-xs text-text-muted">{label}</span>
        </div>
      </div>
      {children}
    </div>
  );
}

/** Up to three numbers in a row under a ring, separated by thin lines. */
export function RingFigures({ items }: { items: Array<{ label: string; value: number | string; slot?: number }> }) {
  return (
    <dl className="mt-4 grid w-full divide-x" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item) => (
        <div key={item.label} className="flex flex-col items-center px-2 text-center">
          <dd className="font-display text-xl font-extrabold tabular-nums" style={item.slot !== undefined ? { color: seriesColor(item.slot) } : undefined}>
            {item.value}
          </dd>
          <dt className="text-xs text-text-muted">{item.label}</dt>
        </div>
      ))}
    </dl>
  );
}

/** Vertical bars of one series (brand colour), each labelled with its value, on a light grid. */
export function Bars({ bars, format, emptyText, whole = false }: { bars: Array<{ label: string; value: number }>; format: (value: number) => string; emptyText: string; /** Counts: no fractional grid lines. */ whole?: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(...bars.map((b) => b.value), 0);
  if (bars.length === 0 || max <= 0) return <p className="flex flex-1 items-center justify-center py-8 text-sm text-text-muted">{emptyText}</p>;
  const step = whole ? Math.max(1, Math.ceil(niceStep(max / 4))) : niceStep(max / 4);
  // Headroom above the tallest bar for its label.
  const top = Math.ceil((max * 1.12) / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  return (
    <div className="flex flex-1 flex-col">
      <div className="relative mt-3 flex h-56 gap-2 pl-12">
        {/* Grid lines and their values. */}
        {ticks.map((tick) => (
          <div key={tick} className="pointer-events-none absolute left-0 right-0 flex items-center gap-2" style={{ bottom: `calc(${(tick / top) * 100}% - 0.5rem)` }}>
            <span className="w-10 text-right text-[0.7rem] tabular-nums text-text-faint">{format(tick)}</span>
            <span className={`h-px flex-1 ${tick === 0 ? "bg-border-strong" : "bg-border/60"}`} />
          </div>
        ))}
        {bars.map((bar, i) => (
          <div
            key={bar.label + i}
            className="relative z-10 flex h-full min-w-0 flex-1 justify-center"
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            title={`${bar.label}: ${format(bar.value)}`}
          >
            <span
              className={`absolute whitespace-nowrap text-[0.7rem] font-semibold tabular-nums ${active === i ? "text-text" : "text-text-muted"}`}
              style={{ bottom: `calc(${(bar.value / top) * 100}% + 0.25rem)` }}
            >
              {format(bar.value)}
            </span>
            <span
              className="absolute bottom-0 w-full max-w-12 rounded-t transition-opacity"
              style={{ height: `${(bar.value / top) * 100}%`, minHeight: bar.value > 0 ? 2 : 0, background: "linear-gradient(180deg, rgb(var(--brand-g1)), rgb(var(--brand-g3)))", opacity: active === null || active === i ? 1 : 0.45 }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2 pl-12">
        {bars.map((bar, i) => (
          <span key={bar.label + i} className="min-w-0 flex-1 truncate text-center text-xs text-text-muted" title={bar.label}>
            {bar.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** 1, 2, 2.5 or 5 times a power of ten, at least `rough`. */
function niceStep(rough: number): number {
  if (rough <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = [1, 2, 2.5, 5, 10].find((u) => u * power >= rough)!;
  return Math.max(unit * power, rough < 1 ? rough : 1);
}

/** A row in an "items to look at" list: icon, label, sub-line and a badge on the right. */
export function CheckRow({ icon, label, sub, href, badge }: { icon: IconName; label: string; sub?: string; href?: string; badge: ReactNode }) {
  const inner = (
    <>
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-surface-2 text-text-muted" aria-hidden="true">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{label}</span>
        {sub && <span className="block truncate text-xs text-text-muted">{sub}</span>}
      </span>
      <span className="flex-none">{badge}</span>
    </>
  );
  return href ? (
    <Link href={href} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-surface-2/60">
      {inner}
    </Link>
  ) : (
    <div className="flex items-center gap-3 py-2.5">{inner}</div>
  );
}
