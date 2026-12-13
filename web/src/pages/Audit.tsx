import { useState } from 'react';
import { api, dateTime, label, qs } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Empty, ErrorBox, PageHead, Spinner } from '../components/ui';

export default function Audit() {
  const { me } = useAuth();
  const [tab, setTab] = useState('audit');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const canVerify = me!.role === 'super_admin' || me!.role === 'auditor';
  const { data, error, loading } = useLoad(() => api.get(tab === 'audit' ? `/audit${qs({ action, entityType })}` : '/access-logs'), [tab, action, entityType]);
  const [chain, setChain] = useState<any>(null);

  return (
    <>
      <PageHead title="Audit trail" sub="Append-only, hash-chained record of every review decision, data change and recording access">
        {canVerify && <button onClick={async () => setChain(await api.get('/audit/verify'))}>Verify integrity</button>}
      </PageHead>
      {chain && (
        <div className={`alert-box ${chain.valid ? 'info' : 'error'}`} style={{ marginBottom: 12 }}>
          {chain.valid ? `✔ Chain intact: ${chain.entries} entries verified, no tampering detected.` : `✖ Chain broken at entry #${chain.brokenAt}. Investigate immediately.`}
        </div>
      )}
      {canVerify && <div className="tabs">{[['audit', 'Audit log'], ['access', 'Recording & transcript access']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>}
      {tab === 'audit' && (
        <div className="filters">
          <select value={action} onChange={(e) => setAction(e.target.value)}><option value="">All actions</option>{['review', 'lead', 'recording', 'conversation', 'auth', 'user', 'settings', 'anomaly', 'call', 'meeting'].map((a) => <option key={a} value={a}>{label(a)}</option>)}</select>
          <select value={entityType} onChange={(e) => setEntityType(e.target.value)}><option value="">All entities</option>{['lead', 'review_item', 'conversation', 'user', 'call', 'meeting', 'anomaly'].map((a) => <option key={a} value={a}>{label(a)}</option>)}</select>
        </div>
      )}
      <ErrorBox error={error} />
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>No entries.</Empty> : tab === 'audit' ? (
          <div className="table-wrap"><table>
            <thead><tr><th>#</th><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th><th>Hash</th></tr></thead>
            <tbody>{data.map((a: any) => (
              <tr key={a.id}><td className="tnum small">{a.id}</td><td className="small">{dateTime(a.created_at)}</td><td className="small">{a.actor_name ?? 'System'}<div className="muted">{label(a.actor_role)}</div></td>
                <td className="mono">{a.action}</td><td className="small">{label(a.entity_type)} {a.entity_id}</td>
                <td className="mono" style={{ maxWidth: 360, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{JSON.stringify(a.details).slice(0, 220)}</td>
                <td className="mono muted" title={`prev ${a.prev_hash}`}>{a.hash.slice(0, 10)}…</td></tr>
            ))}</tbody>
          </table></div>
        ) : (
          <table>
            <thead><tr><th>When</th><th>User</th><th>Action</th><th>Resource</th><th>IP</th></tr></thead>
            <tbody>{data.map((a: any) => <tr key={a.id}><td className="small">{dateTime(a.created_at)}</td><td>{a.user_name} <span className="small muted">{label(a.role)}</span></td><td>{label(a.action)}</td><td>{label(a.resource_type)} #{a.resource_id}</td><td className="mono">{a.ip}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
