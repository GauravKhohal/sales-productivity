import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, inr, isoDay, num, qs, QUALIFIED_OR_LATER } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Card, ClassBadge, ErrorBox, PageHead, Spinner, Stat } from '../components/ui';
import { HBars, Legend, TimeBars } from '../components/charts';

const RANGES: [string, number][] = [['7D', 7], ['30D', 30], ['90D', 90]];
const CLASS_COLOR: Record<string, string> = {
  'Verified Genuine Lead': 'var(--good)', 'Likely Genuine Lead': '#7fcf8c', 'Needs Manager Review': 'var(--warning)',
  'Insufficient Evidence': '#b8bec8', 'Potentially Misreported Lead': 'var(--critical)', 'Duplicate Lead': 'var(--serious)', 'Not verified': '#d5d9e0',
};
const FUNNEL = ['new', 'contacted', 'qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won', 'lost'];

export default function Dashboard() {
  const { me } = useAuth();
  const [range, setRange] = useState(30);
  const [f, setF] = useState({ from: isoDay(new Date(Date.now() - 29 * 864e5)), to: isoDay(new Date()), userId: '', teamId: '', region: '', source: '', granularity: 'day' });
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const preset = (d: number) => { setRange(d); setF((p) => ({ ...p, from: isoDay(new Date(Date.now() - (d - 1) * 864e5)), to: isoDay(new Date()), granularity: d > 45 ? 'week' : 'day' })); };

  const opts = useLoad(() => api.get('/dashboard/filters'), []);
  const { data, error, loading } = useLoad(() => api.get(`/dashboard${qs(f)}`), [JSON.stringify(f)]);
  const k = data?.kpis;
  const isRep = me!.role === 'sales_rep';
  // Drill-down targets for the KPI tiles, carrying over the filters the lists support.
  const leads = (extra: Record<string, string> = {}) => `/leads${qs({ from: f.from, to: f.to, source: f.source, assignedTo: f.userId, ...extra })}`;
  const activity = (tab: string) => `/activity${qs({ tab, userId: f.userId })}`;

  return (
    <>
      <PageHead title={isRep ? 'My productivity' : 'Sales productivity'} sub={data ? `${data.period.from} → ${data.period.to}` : undefined} />
      <div className="filters" role="group" aria-label="Dashboard filters">
        <div className="seg">{RANGES.map(([l, d]) => <button key={l} className={range === d ? 'on' : ''} onClick={() => preset(d)}>{l}</button>)}</div>
        <input type="date" value={f.from} onChange={(e) => { setRange(0); set('from', e.target.value); }} aria-label="From" />
        <input type="date" value={f.to} onChange={(e) => { setRange(0); set('to', e.target.value); }} aria-label="To" />
        <div className="seg">{['day', 'week', 'month'].map((g) => <button key={g} className={f.granularity === g ? 'on' : ''} onClick={() => set('granularity', g)}>{g === 'day' ? 'Daily' : g === 'week' ? 'Weekly' : 'Monthly'}</button>)}</div>
        {!isRep && (
          <>
            <select value={f.region} onChange={(e) => set('region', e.target.value)} aria-label="Region"><option value="">All regions</option>{opts.data?.regions.map((r: string) => <option key={r}>{r}</option>)}</select>
            <select value={f.teamId} onChange={(e) => set('teamId', e.target.value)} aria-label="Team"><option value="">All teams</option>{opts.data?.teams.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <select value={f.userId} onChange={(e) => set('userId', e.target.value)} aria-label="Salesperson"><option value="">All salespeople</option>{opts.data?.reps.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          </>
        )}
        <select value={f.source} onChange={(e) => set('source', e.target.value)} aria-label="Lead source"><option value="">All lead sources</option>{opts.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select>
      </div>
      <ErrorBox error={error} />
      {loading && !data ? <Spinner /> : k && (
        <>
          <div className="grid g6">
            {!isRep && <Stat k="Sales representatives" v={num(k.totalReps)} sub={`${k.activeReps} active in period`} to="/leaderboard" />}
            <Stat k="Calls made" v={num(k.calls)} sub={`${k.callsPerRep} per salesperson`} meter={[{ value: k.callsConnected, color: 'var(--series-1)' }, { value: k.callsUnanswered, color: '#c9ced6' }]} to={activity('calls')} />
            <Stat k="Connected vs unanswered" v={<>{num(k.callsConnected)} <span className="muted" style={{ fontSize: 15 }}>/ {num(k.callsUnanswered)}</span></>} sub={`${k.talkMinutes} min talk time`} to={activity('calls')} />
            <Stat k="Unique clients contacted" v={num(k.uniqueClients)} to={activity('feed')} />
            <Stat k="New leads" v={num(k.newLeads)} sub={`${k.verifiedLeads} verified · ${k.unverifiedLeads} unverified`} meter={[{ value: k.verifiedLeads, color: 'var(--good)' }, { value: k.unverifiedLeads, color: '#c9ced6' }]} to={leads()} />
            <Stat k="Qualified vs rejected" v={<>{num(k.qualifiedLeads)} <span className="muted" style={{ fontSize: 15 }}>/ {num(k.rejectedLeads)}</span></>} sub="rejected = lost or review-rejected" to={leads({ status: QUALIFIED_OR_LATER })} />
            <Stat k="Meetings scheduled" v={num(k.meetingsScheduled)} sub={`${k.meetingsConducted} conducted · ${k.meetingsConfirmed} client-confirmed`} to={activity('meetings')} />
            <Stat k="Follow-up completion" v={k.followUpRate == null ? '—' : `${k.followUpRate}%`} sub={`${k.followUpsCompleted} of ${k.followUpsDue} due`} to={activity('follow-ups')} />
            <Stat k="Conversion ratio" v={`${k.conversionRatio}%`} sub={`${k.wonLeads} won of ${k.newLeads} leads`} to={leads({ status: 'won' })} />
            <Stat k="Pipeline value" v={inr(k.pipelineValue)} sub="open leads created in period" to={leads({ sort: 'value', dir: 'desc' })} />
            <Stat k="Revenue generated" v={inr(k.revenue)} sub="leads won in period" to={leads({ status: 'won', sort: 'value', dir: 'desc' })} />
            {isRep && <Stat k="Meetings conducted" v={num(k.meetingsConducted)} to={activity('meetings')} />}
          </div>

          <div className="grid g2 mt">
            <Card title="Call activity" extra={<Legend series={CALL_SERIES} />}>
              <TimeBars data={data.trend.map((t: any) => ({ ...t, unanswered: t.calls - t.connected }))} series={CALL_SERIES} />
            </Card>
            <Card title="Leads created" extra={<Legend series={LEAD_SERIES} />}>
              <TimeBars data={data.trend.map((t: any) => ({ ...t, other: t.leads - t.verified }))} series={LEAD_SERIES} />
            </Card>
            <Card title="Meetings conducted"><TimeBars data={data.trend} series={[{ key: 'meetings', label: 'Meetings conducted', color: 'var(--series-3)' }]} height={180} /></Card>
            <Card title="Revenue"><TimeBars data={data.trend} series={[{ key: 'revenue', label: 'Revenue', color: 'var(--series-1)' }]} fmt={inr} height={180} /></Card>
          </div>

          <div className="grid g3 mt">
            <Card title="Lead verification">
              <HBars rows={data.classifications.map((c: any) => ({ label: <ClassBadge value={c.classification === 'Not verified' ? null : c.classification} />, value: c.n, color: CLASS_COLOR[c.classification] ?? '#b8bec8' }))} />
            </Card>
            <Card title="Pipeline by stage">
              <HBars rows={FUNNEL.map((s) => ({ label: s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()), value: data.funnel.find((x: any) => x.status === s)?.n ?? 0, color: s === 'lost' ? '#b8bec8' : 'var(--series-1)' }))} />
            </Card>
            <Card title="Lead sources">
              <table>
                <thead><tr><th>Source</th><th className="num">Leads</th><th className="num">Verified</th><th className="num">Won</th></tr></thead>
                <tbody>{data.sources.map((s: any) => (
                  <tr key={s.source}><td>{s.source}</td><td className="num">{s.leads}</td><td className="num">{s.leads ? Math.round((s.verified / s.leads) * 100) : 0}%</td><td className="num">{s.won}</td></tr>
                ))}</tbody>
              </table>
            </Card>
          </div>

          {!isRep && (
            <Card title="Per-salesperson activity" className="mt flush" extra={<Link to="/leaderboard" style={{ paddingRight: 16 }}>Leaderboard →</Link>}>
              <div className="table-wrap">
                <table>
                  <thead><tr>
                    <th>Salesperson</th><th>Team</th><th className="num">Calls</th><th className="num">Connected</th><th className="num">Unique clients</th>
                    <th className="num">Leads</th><th className="num">Verified</th><th className="num">Flagged</th><th className="num">Meetings (sched / done)</th>
                    <th className="num">Follow-up %</th><th className="num">Quality</th><th className="num">Pipeline</th><th className="num">Revenue</th>
                  </tr></thead>
                  <tbody>{data.perRep.map((r: any) => (
                    <tr key={r.id}>
                      <td><Link to={`/leads?assignedTo=${r.id}`}>{r.name}</Link></td><td className="muted small">{r.team}</td>
                      <td className="num">{r.calls}</td><td className="num">{r.connected}</td><td className="num">{r.unique_clients}</td>
                      <td className="num">{r.leads}</td><td className="num">{r.verified}</td>
                      <td className="num">{r.flagged ? <span className="badge warning">{r.flagged}</span> : 0}</td>
                      <td className="num">{r.meetings_scheduled} / {r.meetings_conducted}</td>
                      <td className="num">{r.follow_up_rate ?? '—'}{r.follow_up_rate != null && '%'}</td><td className="num">{r.quality ?? '—'}</td>
                      <td className="num">{inr(r.pipeline)}</td><td className="num">{inr(r.revenue)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}

const CALL_SERIES = [{ key: 'connected', label: 'Connected', color: 'var(--series-1)' }, { key: 'unanswered', label: 'Unanswered / busy', color: '#c4cad3' }];
const LEAD_SERIES = [{ key: 'verified', label: 'Verified / likely genuine', color: 'var(--series-3)' }, { key: 'other', label: 'Other', color: '#c4cad3' }];
