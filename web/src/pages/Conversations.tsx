import { useNavigate } from 'react-router-dom';
import { api, dateTime, label } from '../api';
import { useLoad } from '../hooks';
import { Empty, ErrorBox, PageHead, Spinner } from '../components/ui';

export default function Conversations() {
  const nav = useNavigate();
  const { data, error, loading } = useLoad(() => api.get('/conversations'), []);
  return (
    <>
      <PageHead title="Conversations" sub="Consented call recordings, meeting uploads and transcripts with AI analysis" />
      <ErrorBox error={error} />
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>No conversations yet.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Salesperson</th><th>Lead</th><th>Source</th><th>Consent</th><th>Interest</th><th>Genuine?</th><th className="num">Quality</th><th>Summary</th></tr></thead>
              <tbody>{data.map((c: any) => (
                <tr key={c.id} className="clickable" onClick={() => nav(`/conversations/${c.id}`)}>
                  <td className="small">{dateTime(c.occurred_at)}</td><td>{c.rep_name}</td>
                  <td><span className="mono">{c.lead_code}</span><div className="small muted">{c.customer_name}</div></td>
                  <td className="small">{label(c.source)}{c.has_audio && ' 🔊'}</td>
                  <td><span className={`badge ${c.consent_status === 'obtained' ? 'good' : ''}`}>{label(c.consent_status)}</span></td>
                  <td>{label(c.interest_level)}</td>
                  <td>{c.genuine == null ? '—' : c.genuine ? <span className="badge good">✔ Yes</span> : <span className="badge">✖ No</span>}</td>
                  <td className="num">{c.quality_score ?? '—'}</td><td className="small" style={{ maxWidth: 360 }}>{c.summary?.slice(0, 140)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
