import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, date, dateTime, label, qs } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Empty, ErrorBox, Modal, PageHead, Spinner } from '../components/ui';
import { LogCall, ScheduleMeeting, UpdateMeeting } from '../components/activityForms';

export default function Activity() {
  const { me } = useAuth();
  const isRep = me!.role === 'sales_rep';
  const [sp] = useSearchParams(); // dashboard drill-downs pass ?tab=&userId=
  const [tab, setTab] = useState(sp.get('tab') ?? 'feed');
  const [userId, setUserId] = useState(sp.get('userId') ?? '');
  const [modal, setModal] = useState<string | null>(null);
  const [meeting, setMeeting] = useState<any>(null);
  const reps = useLoad(() => (isRep ? Promise.resolve({ reps: [] }) : api.get('/dashboard/filters')), []);
  const q = qs({ userId });
  const { data, error, loading, reload } = useLoad(() => api.get(`/activities/${tab}${q}${tab === 'follow-ups' ? (q ? '&' : '?') + 'open=true' : ''}`), [tab, q]);

  return (
    <>
      <PageHead title="Activity" sub="Calls, meetings, follow-ups and daily reports from CRM, telephony and calendar">
        {isRep && <><button onClick={() => setModal('call')}>Log call</button><button onClick={() => setModal('meeting')}>Schedule meeting</button><button className="primary" onClick={() => setModal('report')}>Submit daily report</button></>}
      </PageHead>
      <div className="row between" style={{ marginBottom: 10 }}>
        <div className="tabs" style={{ marginBottom: 0, flex: 1 }}>
          {[['feed', 'Timeline'], ['calls', 'Calls'], ['meetings', 'Meetings'], ['follow-ups', 'Open follow-ups'], ['daily-reports', 'Daily reports']].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
        {!isRep && <select value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">All salespeople</option>{reps.data?.reps.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      </div>
      <ErrorBox error={error} />
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.length ? <Empty>Nothing here yet.</Empty> : (
          <div className="table-wrap">
            {tab === 'feed' && (
              <table><thead><tr><th>When</th><th>Who</th><th>Type</th><th>Detail</th><th>Lead</th></tr></thead>
                <tbody>{data.map((x: any) => <tr key={x.kind + x.id}><td className="small">{dateTime(x.at)}</td><td>{x.user_name}</td><td><span className="badge info">{label(x.kind)}</span></td><td className="small">{label(x.detail)}</td><td>{x.lead_id ? <Link to={`/leads/${x.lead_id}`}>{x.lead_code}</Link> : '—'}</td></tr>)}</tbody></table>
            )}
            {tab === 'calls' && (
              <table><thead><tr><th>When</th><th>Who</th><th>Number</th><th>Outcome</th><th className="num">Duration</th><th>Lead</th><th>Source</th></tr></thead>
                <tbody>{data.map((c: any) => <tr key={c.id}><td className="small">{dateTime(c.started_at)}</td><td>{c.user_name}</td><td className="mono">{c.phone_number}</td><td><span className={`badge ${c.status === 'connected' ? 'good' : ''}`}>{label(c.status)}</span></td><td className="num">{Math.round(c.duration_sec / 60)} min</td><td>{c.lead_id ? <Link to={`/leads/${c.lead_id}`}>{c.lead_code}</Link> : <span className="muted small">Prospecting</span>}</td><td className="small muted">{c.source === 'telephony' ? c.provider : 'manual'}</td></tr>)}</tbody></table>
            )}
            {tab === 'meetings' && (
              <table><thead><tr><th>When</th><th>Who</th><th>Title</th><th>Status</th><th>Corroboration</th><th>Lead</th><th /></tr></thead>
                <tbody>{data.map((m: any) => (
                  <tr key={m.id}><td className="small">{dateTime(m.scheduled_at)}</td><td>{m.user_name}</td><td>{m.title}</td><td><span className={`badge ${m.status === 'conducted' ? 'good' : ''}`}>{label(m.status)}</span></td>
                    <td className="small">{m.client_confirmed ? `✔ ${label(m.confirmation_method)}` : m.status === 'conducted' ? <span className="badge warning">■ Unconfirmed</span> : '—'}{m.checked_in && ' · 📍 checked in'}</td>
                    <td>{m.lead_id ? <Link to={`/leads/${m.lead_id}`}>{m.lead_code}</Link> : '—'}</td>
                    <td className="row">{m.user_id === me!.id && m.status === 'scheduled' && <>
                      <button className="sm" onClick={() => setMeeting(m)}>Update</button>
                      <button className="sm" onClick={() => checkIn(m, reload)}>Check in</button></>}</td></tr>
                ))}</tbody></table>
            )}
            {tab === 'follow-ups' && (
              <table><thead><tr><th>Due</th><th>Who</th><th>Lead</th><th>Type</th><th>Status</th><th /></tr></thead>
                <tbody>{data.map((f: any) => <tr key={f.id}><td className="small">{dateTime(f.due_at)}</td><td>{f.user_name}</td><td><Link to={`/leads/${f.lead_id}`}>{f.lead_code}</Link> <span className="small muted">{f.customer_name}</span></td><td>{label(f.type)}</td><td>{f.overdue ? <span className="badge critical">! Overdue</span> : <span className="badge">Open</span>}</td>
                  <td>{f.user_id === me!.id && <button className="sm" onClick={async () => { const o = prompt('Outcome?'); if (o !== null) { await api.post(`/activities/follow-ups/${f.id}/complete`, { outcome: o }); reload(); } }}>Mark done</button>}</td></tr>)}</tbody></table>
            )}
            {tab === 'daily-reports' && (
              <table><thead><tr><th>Date</th><th>Who</th><th className="num">Calls (claimed / logged)</th><th className="num">Meetings (claimed / logged)</th><th className="num">Leads (claimed / logged)</th><th>Summary</th></tr></thead>
                <tbody>{data.map((r: any) => {
                  const gap = (a: number, b: number) => a > b * 1.3 + 2;
                  return (
                    <tr key={r.id}><td>{date(r.report_date)}</td><td>{r.user_name}</td>
                      <td className="num">{r.calls_claimed} / {r.calls_logged} {gap(r.calls_claimed, r.calls_logged) && <span className="badge warning">■ gap</span>}</td>
                      <td className="num">{r.meetings_claimed} / {r.meetings_logged} {r.meetings_claimed > r.meetings_logged + 1 && <span className="badge warning">■ gap</span>}</td>
                      <td className="num">{r.leads_claimed} / {r.leads_logged}</td><td className="small">{r.summary}</td></tr>
                  );
                })}</tbody></table>
            )}
          </div>
        )}
      </div>
      {modal === 'call' && <LogCall onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal === 'meeting' && <ScheduleMeeting onClose={() => setModal(null)} onDone={() => { setModal(null); reload(); }} />}
      {modal === 'report' && <DailyReport onClose={() => setModal(null)} onDone={() => { setModal(null); setTab('daily-reports'); reload(); }} />}
      {meeting && <UpdateMeeting meeting={meeting} onClose={() => setMeeting(null)} onDone={() => { setMeeting(null); reload(); }} />}
    </>
  );
}

function checkIn(m: any, done: () => void) {
  const send = (lat?: number, lng?: number) => api.post('/activities/check-ins', { meeting_id: m.id, lead_id: m.lead_id, place: m.location ?? m.title, lat, lng }).then(() => { alert('Checked in'); done(); });
  if (!navigator.geolocation) return void send();
  navigator.geolocation.getCurrentPosition((p) => send(p.coords.latitude, p.coords.longitude), () => send(), { timeout: 8000 });
}

function DailyReport({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>({ report_date: new Date().toISOString().slice(0, 10), calls_claimed: '0', meetings_claimed: '0', leads_claimed: '0' });
  const [error, setError] = useState<string | null>(null);
  const f = (k: string) => ({ value: v[k] ?? '', onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  return (
    <Modal title="Daily activity report" onClose={onClose}
      footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={async () => { try { await api.post('/activities/daily-reports', v); onDone(); } catch (e: any) { setError(e.message); } }}>Submit</button></>}>
      <p className="small muted">Your report is compared with logged calls, meetings and leads. Differences are shown to you and your manager.</p>
      <ErrorBox error={error} />
      <div className="form-grid">
        <label className="field">Date<input type="date" {...f('report_date')} /></label>
        <label className="field">Calls made<input type="number" min="0" {...f('calls_claimed')} /></label>
        <label className="field">Meetings conducted<input type="number" min="0" {...f('meetings_claimed')} /></label>
        <label className="field">New leads<input type="number" min="0" {...f('leads_claimed')} /></label>
        <label className="field full">Summary<textarea {...f('summary')} /></label>
      </div>
    </Modal>
  );
}
