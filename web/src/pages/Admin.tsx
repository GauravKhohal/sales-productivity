import { useEffect, useState } from 'react';
import { api, dateTime, label } from '../api';
import { ROLE_LABEL, Role } from '../auth';
import { useLoad } from '../hooks';
import { Card, ErrorBox, Modal, PageHead, Spinner } from '../components/ui';

export default function Admin() {
  const [tab, setTab] = useState('users');
  return (
    <>
      <PageHead title="Administration" sub="Users, teams, permissions and platform configuration" />
      <div className="tabs">{[['users', 'Users & roles'], ['teams', 'Teams'], ['settings', 'Configuration'], ['compliance', 'Privacy & retention']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'users' && <Users />}
      {tab === 'teams' && <Teams />}
      {tab === 'settings' && <Settings />}
      {tab === 'compliance' && <Compliance />}
    </>
  );
}

function Users() {
  const users = useLoad(() => api.get('/users'), []);
  const teams = useLoad(() => api.get('/teams'), []);
  const [edit, setEdit] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  if (!users.data) return <Spinner />;
  const save = async () => {
    setError(null);
    try {
      if (edit.id) await api.patch(`/users/${edit.id}`, { name: edit.name, role: edit.role, team_id: edit.team_id || null, active: edit.active, phone: edit.phone, password: edit.password || undefined, resetMfa: edit.resetMfa });
      else await api.post('/users', edit);
      setEdit(null); users.reload();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <>
      <div style={{ marginBottom: 10 }}><button className="primary" onClick={() => setEdit({ role: 'sales_rep', active: true })}>+ Add user</button></div>
      <div className="card flush"><div className="table-wrap"><table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Team</th><th>MFA</th><th>Monitoring notice</th><th>Last login</th><th>Status</th><th /></tr></thead>
        <tbody>{users.data.map((u: any) => (
          <tr key={u.id}><td>{u.name}</td><td className="small">{u.email}</td><td>{ROLE_LABEL[u.role as Role]}</td><td className="small">{u.team ?? '—'}</td>
            <td>{u.mfa_enabled ? <span className="badge good">✔ On</span> : <span className="badge">Off</span>}</td>
            <td className="small">{u.monitoring_ack_at ? `Acknowledged ${dateTime(u.monitoring_ack_at)}` : <span className="badge warning">Pending</span>}</td>
            <td className="small muted">{dateTime(u.last_login_at)}</td><td>{u.active ? <span className="badge good">Active</span> : <span className="badge">Disabled</span>}</td>
            <td><button className="sm" onClick={() => setEdit({ ...u })}>Edit</button></td></tr>
        ))}</tbody>
      </table></div></div>
      {edit && (
        <Modal title={edit.id ? `Edit ${edit.name}` : 'Add user'} onClose={() => setEdit(null)} footer={<><button onClick={() => setEdit(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
          <ErrorBox error={error} />
          <div className="form-grid mt">
            <label className="field">Name<input value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">Email<input value={edit.email ?? ''} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></label>
            <label className="field">Role<select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="field">Team<select value={edit.team_id ?? ''} onChange={(e) => setEdit({ ...edit, team_id: e.target.value ? Number(e.target.value) : null })}><option value="">None</option>{teams.data?.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label className="field">Business phone (for telephony matching)<input value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></label>
            <label className="field">{edit.id ? 'Reset password (optional)' : 'Initial password'}<input type="password" value={edit.password ?? ''} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></label>
            {edit.id && <label className="field" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Account active</label>}
            {edit.id && edit.mfa_enabled && <label className="field" style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={!!edit.resetMfa} onChange={(e) => setEdit({ ...edit, resetMfa: e.target.checked })} />Reset MFA (lost device)</label>}
          </div>
        </Modal>
      )}
    </>
  );
}

function Teams() {
  const teams = useLoad(() => api.get('/teams'), []);
  const users = useLoad(() => api.get('/users'), []);
  const [v, setV] = useState({ name: '', region: '', manager_id: '' });
  const [error, setError] = useState<string | null>(null);
  if (!teams.data) return <Spinner />;
  const managers = users.data?.filter((u: any) => u.role === 'sales_manager') ?? [];
  return (
    <div className="grid g2">
      <div className="card flush"><table>
        <thead><tr><th>Team</th><th>Region</th><th>Manager</th><th className="num">Reps</th></tr></thead>
        <tbody>{teams.data.map((t: any) => (
          <tr key={t.id}><td>{t.name}</td><td>{t.region}</td>
            <td><select value={t.manager_id ?? ''} onChange={async (e) => { try { await api.patch(`/teams/${t.id}`, { manager_id: Number(e.target.value) }); teams.reload(); } catch (err: any) { setError(err.message); } }}>
              <option value="">—</option>{managers.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></td>
            <td className="num">{t.members}</td></tr>
        ))}</tbody>
      </table></div>
      <Card title="Add team">
        <ErrorBox error={error} />
        <div className="stack">
          <label className="field">Name<input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
          <label className="field">Region<input value={v.region} onChange={(e) => setV({ ...v, region: e.target.value })} /></label>
          <label className="field">Manager<select value={v.manager_id} onChange={(e) => setV({ ...v, manager_id: e.target.value })}><option value="">—</option>{managers.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
          <button className="primary" onClick={async () => { try { await api.post('/teams', { ...v, manager_id: v.manager_id ? Number(v.manager_id) : null }); setV({ name: '', region: '', manager_id: '' }); teams.reload(); } catch (e: any) { setError(e.message); } }}>Create team</button>
        </div>
      </Card>
    </div>
  );
}

function Settings() {
  const s = useLoad(() => api.get('/settings'), []);
  const [v, setV] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (s.data) setV(s.data); }, [s.data]);
  if (!v) return <Spinner />;
  const list = (k: string, title: string) => (
    <label className="field">{title} (one per line)<textarea value={(v[k] ?? []).join('\n')} onChange={(e) => setV({ ...v, [k]: e.target.value.split('\n').map((x: string) => x.trim()).filter(Boolean) })} /></label>
  );
  return (
    <div className="stack">
      {msg && <div className="alert-box info">{msg}</div>}
      <ErrorBox error={error} />
      <div className="grid g3">
        <Card title="Catalogue">{list('products', 'Products / services')}</Card>
        <Card title="Lead sources">{list('leadSources', 'Lead sources')}</Card>
        <Card title="Competitors tracked">{list('competitors', 'Competitor names')}</Card>
      </div>
      <Card title="Conversation quality criteria" extra={<span className="small muted">Weights are relative</span>}>
        <table><thead><tr><th>Key</th><th>Label</th><th className="num">Weight</th><th /></tr></thead>
          <tbody>{v.qualityCriteria.map((c: any, i: number) => (
            <tr key={i}>
              <td><input value={c.key} onChange={(e) => { const q = [...v.qualityCriteria]; q[i] = { ...c, key: e.target.value }; setV({ ...v, qualityCriteria: q }); }} /></td>
              <td><input style={{ width: '100%' }} value={c.label} onChange={(e) => { const q = [...v.qualityCriteria]; q[i] = { ...c, label: e.target.value }; setV({ ...v, qualityCriteria: q }); }} /></td>
              <td className="num"><input type="number" min="0" style={{ width: 80 }} value={c.weight} onChange={(e) => { const q = [...v.qualityCriteria]; q[i] = { ...c, weight: Number(e.target.value) }; setV({ ...v, qualityCriteria: q }); }} /></td>
              <td><button className="sm danger" onClick={() => setV({ ...v, qualityCriteria: v.qualityCriteria.filter((_: any, j: number) => j !== i) })}>Remove</button></td>
            </tr>
          ))}</tbody>
        </table>
        <button className="sm mt" onClick={() => setV({ ...v, qualityCriteria: [...v.qualityCriteria, { key: 'custom', label: 'New criterion', weight: 10 }] })}>+ Add criterion</button>
        <p className="small muted">Built-in keys: discovery, requirements, next_step, listening, objections. Custom keys are scored by the Claude engine when enabled.</p>
      </Card>
      <div><button className="primary" onClick={async () => { try { await api.put('/settings', v); setMsg('Configuration saved.'); } catch (e: any) { setError(e.message); } }}>Save configuration</button></div>
    </div>
  );
}

function Compliance() {
  const s = useLoad(() => api.get('/settings'), []);
  const [days, setDays] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (s.data) setDays(s.data.recordingRetentionDays); }, [s.data]);
  if (days == null) return <Spinner />;
  return (
    <div className="grid g2">
      <Card title="Recording retention">
        <div className="stack">
          <label className="field">Delete call/meeting audio after (days)<input type="number" min="1" max="3650" value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
          <div className="row">
            <button className="primary" onClick={async () => { await api.put('/settings', { recordingRetentionDays: days }); setMsg('Retention saved. Applies to new recordings.'); }}>Save</button>
            <button onClick={async () => { const r = await api.post('/jobs/retention'); setMsg(`Retention job deleted ${r.deleted} expired recording(s).`); }}>Run deletion job now</button>
          </div>
          {msg && <div className="alert-box info">{msg}</div>}
          <p className="small muted">The job also runs automatically every 6 hours. Transcripts and analysis are retained as business records; audio is deleted. Each deletion is written to the audit log.</p>
        </div>
      </Card>
      <Card title="Privacy controls in effect">
        <ul className="small" style={{ lineHeight: 1.7, paddingLeft: 18, margin: 0 }}>
          <li>Recording uploads are rejected without documented client consent and consent method.</li>
          <li>Audio is encrypted at rest with AES-256-GCM; sessions use httpOnly, SameSite cookies over TLS.</li>
          <li>Only managers (own team) and auditors can play recordings; every access is logged.</li>
          <li>Super admins cannot read transcripts or review content (data minimisation).</li>
          <li>Employees acknowledge a monitoring notice before first use.</li>
          <li>Telephony and calendar data arrive only from approved business systems via signed webhooks.</li>
          <li>Designed to support DPDP Act 2023 notice, purpose-limitation and retention obligations and TRAI/DoT call-recording consent practices — confirm with your legal counsel.</li>
        </ul>
        <p className="small muted">{label('audit')}: see the Audit Trail page for access logs.</p>
      </Card>
    </div>
  );
}
