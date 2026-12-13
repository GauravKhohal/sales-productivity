import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dateTime, label, qs } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Card, ClassBadge, Empty, ErrorBox, PageHead, ReviewBadge, SeverityBadge, Spinner } from '../components/ui';

export default function Reviews() {
  const { me } = useAuth();
  const nav = useNavigate();
  const isRep = me!.role === 'sales_rep';
  const [status, setStatus] = useState('open');
  const [priority, setPriority] = useState('');
  const { data, error, loading, reload } = useLoad(() => api.get(`/reviews${qs({ status, priority })}`), [status, priority]);
  const stats = useLoad(() => (isRep ? Promise.resolve([]) : api.get('/reviews/stats/discrepancies')), []);
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  return (
    <>
      <PageHead title={isRep ? 'My reviews' : 'Manager review queue'} sub={isRep ? 'Items about your leads; respond to clarification requests here.' : 'Flagged leads and activity patterns with evidence and confidence levels'}>
        {!isRep && <button onClick={async () => { const r = await api.post('/jobs/anomaly-scan'); setScanMsg(`Scan complete: ${r.created} new item(s) across ${r.usersScanned} salespeople.`); reload(); }}>Run anomaly scan</button>}
      </PageHead>
      {scanMsg && <div className="alert-box info" style={{ marginBottom: 12 }}>{scanMsg}</div>}
      <div className="filters">
        <div className="seg">{[['open', 'Open'], ['escalated', 'Escalated'], ['clarification_requested', 'Awaiting clarification'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['', 'All']].map(([k, l]) => (
          <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>))}</div>
        <select value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
      </div>
      <ErrorBox error={error} />
      <div className={isRep ? '' : 'grid'} style={isRep ? {} : { gridTemplateColumns: 'minmax(0, 3fr) minmax(260px, 1fr)' }}>
        <div className="card flush">
          {loading && !data ? <Spinner /> : !data?.length ? <Empty>The queue is clear.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Priority</th><th>Item</th><th>Salesperson</th><th>Lead result</th><th className="num">Confidence</th><th>Status</th><th>Opened</th></tr></thead>
                <tbody>{data.map((r: any) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/reviews/${r.id}`)}>
                    <td><SeverityBadge value={r.priority} /></td>
                    <td><div>{r.reason}</div><div className="small muted">{r.anomaly_type ? `Pattern: ${label(r.anomaly_type)}` : `Lead ${r.lead_code} · ${r.customer_name}`}</div></td>
                    <td>{r.subject_name}</td>
                    <td>{r.verification_class ? <ClassBadge value={r.verification_class} /> : '—'}</td>
                    <td className="num">{r.confidence ?? '—'}{r.anomaly_type && r.confidence != null ? '%' : ''}</td>
                    <td><ReviewBadge value={r.status} /></td><td className="small muted">{dateTime(r.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
        {!isRep && (
          <Card title="Repeated discrepancies" className="flush">
            {!stats.data?.length ? <Empty>No review history.</Empty> : (
              <table><thead><tr><th>Salesperson</th><th className="num">Open</th><th className="num">Rejected</th><th className="num">Approved</th></tr></thead>
                <tbody>{stats.data.map((s: any) => <tr key={s.id}><td>{s.name}</td><td className="num">{s.open}</td><td className="num">{s.rejected ? <span className="badge critical">{s.rejected}</span> : 0}</td><td className="num">{s.approved}</td></tr>)}</tbody>
              </table>
            )}
            <div className="small muted" style={{ padding: 12 }}>Counts are review outcomes, not judgements. Look for repeated rejected items before drawing conclusions.</div>
          </Card>
        )}
      </div>
    </>
  );
}
