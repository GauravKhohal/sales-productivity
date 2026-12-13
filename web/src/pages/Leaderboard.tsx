import { useState } from 'react';
import { api, inr, isoDay, qs } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ErrorBox, PageHead, Spinner } from '../components/ui';

const LABELS: Record<string, string> = {
  verifiedLeads: 'Verified leads', qualified: 'Qualified opportunities', meetingsCompleted: 'Meetings completed', pipeline: 'Pipeline generated',
  conversion: 'Conversion rate', revenue: 'Revenue', engagementQuality: 'Customer engagement quality', followUpDiscipline: 'Follow-up discipline',
};
const COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

export default function Leaderboard() {
  const { me } = useAuth();
  const [days, setDays] = useState(30);
  const from = isoDay(new Date(Date.now() - (days - 1) * 864e5));
  const { data, error, loading } = useLoad(() => api.get(`/dashboard/leaderboard${qs({ from })}`), [from]);
  const keys = data ? Object.keys(data.weights) : [];

  return (
    <>
      <PageHead title="Leaderboard" sub="Ranked on verified outcomes and engagement quality — raw call volume is deliberately not scored.">
        <div className="seg">{[7, 30, 90].map((d) => <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>{d}D</button>)}</div>
      </PageHead>
      <ErrorBox error={error} />
      {loading && !data ? <Spinner /> : data && (
        <>
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="small muted" style={{ marginBottom: 6 }}>Score weights (out of 100)</div>
            <div className="legend">{keys.map((k, i) => <span key={k}><i style={{ background: COLORS[i] }} />{LABELS[k]} · {data.weights[k]}</span>)}</div>
          </div>
          <div className="card flush">
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>Salesperson</th><th style={{ minWidth: 260 }}>Score breakdown</th><th className="num">Score</th><th className="num">Verified</th><th className="num">Qualified</th><th className="num">Meetings</th><th className="num">Pipeline</th><th className="num">Conv.</th><th className="num">Revenue</th><th className="num">Quality</th><th className="num">Follow-up</th></tr></thead>
                <tbody>{data.rows.map((r: any) => (
                  <tr key={r.id} style={r.id === me!.id ? { background: 'var(--accent-soft)' } : undefined}>
                    <td className="tnum"><b>{r.rank}</b></td>
                    <td><div>{r.name}</div><div className="small muted">{r.team}</div></td>
                    <td>
                      <div style={{ display: 'flex', gap: 2, height: 12, width: '100%', background: 'var(--surface-2)', borderRadius: 4, overflow: 'hidden' }}
                        title={keys.map((k) => `${LABELS[k]}: ${r.breakdown[k]}`).join('\n')}>
                        {keys.map((k, i) => r.breakdown[k] > 0 && <span key={k} style={{ width: `${r.breakdown[k]}%`, background: COLORS[i] }} />)}
                      </div>
                    </td>
                    <td className="num"><b>{r.score}</b></td>
                    <td className="num">{r.verified}</td><td className="num">{r.qualified}</td><td className="num">{r.meetings_conducted}</td>
                    <td className="num">{inr(r.pipeline)}</td><td className="num">{r.conversion}%</td><td className="num">{inr(r.revenue)}</td>
                    <td className="num">{r.quality ?? '—'}</td><td className="num">{r.follow_up_rate == null ? '—' : `${r.follow_up_rate}%`}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
