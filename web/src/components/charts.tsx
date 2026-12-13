import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export interface Series { key: string; label: string; color: string }

/** Tooltip in text inks; colour swatch carries identity. */
function Tip({ active, payload, label, series, fmt }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{fmtBucket(label)}</div>
      {series.map((s: Series) => {
        const p = payload.find((x: any) => x.dataKey === s.key);
        return (
          <div className="r" key={s.key}>
            <span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />{s.label}</span>
            <b className="tnum">{fmt(p?.value ?? 0)}</b>
          </div>
        );
      })}
    </div>
  );
}

const fmtBucket = (b: string) => (b ? new Date(b).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '');

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return <div className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>;
}

/** Stacked (or single) bar chart over time buckets. One y-axis only. */
export function TimeBars({ data, series, height = 220, fmt = (v: number) => v.toLocaleString('en-IN') }: {
  data: any[]; series: Series[]; height?: number; fmt?: (v: number) => string;
}) {
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 6, right: 4, left: -12, bottom: 0 }} barCategoryGap="18%">
          <CartesianGrid vertical={false} stroke="#eceef2" />
          <XAxis dataKey="bucket" tickFormatter={fmtBucket} tick={{ fontSize: 11, fill: '#8a909b' }} axisLine={{ stroke: '#d5d9e0' }} tickLine={false} minTickGap={18} />
          <YAxis tick={{ fontSize: 11, fill: '#8a909b' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt(v)} width={56} allowDecimals={false} />
          <Tooltip content={<Tip series={series} fmt={fmt} />} cursor={{ fill: 'rgba(37,125,224,.07)' }} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="a" fill={s.color} stroke="#fff" strokeWidth={series.length > 1 ? 1 : 0}
              radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]} maxBarSize={28} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Labelled horizontal bars (HTML) — readable without hover, values in text ink. */
export function HBars({ rows, max, fmt = (v: number) => v.toLocaleString('en-IN') }: {
  rows: { label: React.ReactNode; value: number; color: string; hint?: string }[]; max?: number; fmt?: (v: number) => string;
}) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.map((r, i) => (
        <div key={i} title={r.hint ?? `${fmt(r.value)}`}>
          <div className="row between small"><span>{r.label}</span><b className="tnum">{fmt(r.value)}</b></div>
          <div style={{ height: 8, background: 'var(--surface-2)', borderRadius: 4, marginTop: 3 }}>
            <div style={{ width: `${(r.value / m) * 100}%`, minWidth: r.value ? 4 : 0, height: '100%', background: r.color, borderRadius: 4 }} />
          </div>
        </div>
      ))}
    </div>
  );
}
