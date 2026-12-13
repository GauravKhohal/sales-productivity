import { useNavigate } from 'react-router-dom';
import { api, dateTime, label } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Empty, ErrorBox, PageHead, SeverityBadge, Spinner } from '../components/ui';

export default function Alerts() {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get('/alerts'), []);
  const open = async (a: any) => {
    if (!a.read_at) { await api.post(`/alerts/${a.id}/read`); refresh(); }
    if (a.entity_type === 'review_item') nav(`/reviews/${a.entity_id}`);
    else if (a.entity_type === 'lead') nav(`/leads/${a.entity_id}`);
    else reload();
  };
  return (
    <>
      <PageHead title="Alerts">
        <button onClick={async () => { await api.post('/alerts/read-all'); await refresh(); reload(); }}>Mark all read</button>
      </PageHead>
      <ErrorBox error={error} />
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>No alerts.</Empty> : (
          <table>
            <thead><tr><th>Severity</th><th>Alert</th><th>Type</th><th>When</th></tr></thead>
            <tbody>{data.map((a: any) => (
              <tr key={a.id} className="clickable" onClick={() => open(a)} style={a.read_at ? { opacity: 0.65 } : { fontWeight: 500 }}>
                <td><SeverityBadge value={a.severity} /></td>
                <td><div>{!a.read_at && <span style={{ color: 'var(--accent)' }}>● </span>}{a.title}</div>{a.body && <div className="small muted" style={{ fontWeight: 400 }}>{a.body.slice(0, 220)}</div>}</td>
                <td className="small">{label(a.type)}</td><td className="small muted">{dateTime(a.created_at)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
