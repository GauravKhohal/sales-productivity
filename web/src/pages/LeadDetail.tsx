import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, date, dateTime, inr, label } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Card, ClassBadge, Empty, ErrorBox, Lifecycle, LIFECYCLE, PageHead, ReviewBadge, ScoreChip, Spinner, StatusBadge } from '../components/ui';
import { VerificationPanel } from '../components/verification';
import { AddFollowUp, LogCall, ScheduleMeeting, UpdateMeeting, UploadConversation } from '../components/activityForms';

export default function LeadDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const nav = useNavigate();
  const { data, error, loading, reload } = useLoad(() => api.get(`/leads/${id}`), [id]);
  const meta = useLoad(() => api.get('/leads/meta'), []);
  const [tab, setTab] = useState('overview');
  const [modal, setModal] = useState<string | null>(null);
  const [meeting, setMeeting] = useState<any>(null);
  const [edit, setEdit] = useState<Record<string, any> | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const { lead, verification } = data;
  const canEdit = me!.role === 'sales_rep' || me!.role === 'sales_manager';
  const done = () => { setModal(null); setMeeting(null); reload(); };
  const patch = async (body: any) => {
    setBusy(true); setErr(null); setMsg(null);
    try { const r = await api.patch(`/leads/${lead.id}`, body); setMsg(r.changed.length ? `Saved: ${r.changed.map(label).join(', ')}` : 'No changes'); setEdit(null); reload(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const next = LIFECYCLE[LIFECYCLE.indexOf(lead.status) + 1];

  return (
    <>
      <PageHead title={`${lead.code} · ${lead.customer_name}`} sub={<>{lead.company ?? 'No company'} · owner {lead.assigned_name} · created {dateTime(lead.created_at)}</>}>
        <button onClick={() => nav(-1)}>← Back</button>
        <button onClick={async () => { await api.post(`/leads/${lead.id}/verify`); reload(); }}>Re-run verification</button>
      </PageHead>
      <div className="card row between" style={{ marginBottom: 14 }}>
        <Lifecycle status={lead.status} />
        <div className="row"><ScoreChip score={lead.verification_score} /><ClassBadge value={lead.verification_class} /><span className="small muted">Review:</span><ReviewBadge value={lead.review_status} /></div>
      </div>
      {lead.duplicate_of && <div className="alert-box warn" style={{ marginBottom: 12 }}>Possible duplicate of <Link to={`/leads/${lead.duplicate_of}`}>{lead.duplicate_of_code}</Link>.</div>}
      {msg && <div className="alert-box info" style={{ marginBottom: 12 }}>{msg}</div>}
      <ErrorBox error={err} />

      <div className="tabs">
        {[['overview', 'Overview'], ['verification', 'Verification'], ['activity', `Activity (${data.calls.length + data.meetings.length})`], ['conversations', `Conversations (${data.conversations.length})`], ['history', 'History & reviews']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid g2">
          <Card title="Lead details" extra={canEdit && !edit && <button className="sm" onClick={() => setEdit({ ...lead })}>Edit</button>}>
            {!edit ? (
              <dl className="kv">
                <dt>Customer</dt><dd>{lead.customer_name}</dd><dt>Company</dt><dd>{lead.company ?? '—'}</dd>
                <dt>Contact number</dt><dd>{lead.contact_number ?? '—'}</dd><dt>Email</dt><dd>{lead.email ?? '—'}</dd>
                <dt>Lead source</dt><dd>{lead.lead_source}</dd><dt>Product interest</dt><dd>{lead.product_interest ?? '—'}</dd>
                <dt>Requirements</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{lead.requirements ?? <span className="muted">Not documented</span>}</dd>
                <dt>Budget</dt><dd>{inr(lead.budget)}</dd><dt>Deal value</dt><dd>{inr(lead.deal_value)}</dd>
                {lead.status === 'won' && <><dt>Revenue</dt><dd>{inr(lead.revenue)}</dd></>}
                {lead.status === 'lost' && <><dt>Lost reason</dt><dd>{lead.lost_reason}</dd></>}
                <dt>Expected closure</dt><dd>{date(lead.expected_closure_date)}</dd><dt>Next follow-up</dt><dd>{date(lead.next_follow_up_date)}</dd>
                <dt>Manager comments</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{lead.manager_comments ?? '—'}</dd>
              </dl>
            ) : (
              <div className="form-grid">
                {[['customer_name', 'Customer'], ['company', 'Company'], ['contact_number', 'Contact number'], ['email', 'Email']].map(([k, l]) => (
                  <label key={k} className="field">{l}<input value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></label>
                ))}
                <label className="field">Lead source<select value={edit.lead_source} onChange={(e) => setEdit({ ...edit, lead_source: e.target.value })}>{meta.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select></label>
                <label className="field">Product<select value={edit.product_interest ?? ''} onChange={(e) => setEdit({ ...edit, product_interest: e.target.value })}>{meta.data?.products.map((s: string) => <option key={s}>{s}</option>)}</select></label>
                <label className="field full">Requirements<textarea value={edit.requirements ?? ''} onChange={(e) => setEdit({ ...edit, requirements: e.target.value })} /></label>
                {[['budget', 'Budget (₹)'], ['deal_value', 'Deal value (₹)']].map(([k, l]) => (
                  <label key={k} className="field">{l}<input type="number" value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></label>
                ))}
                <label className="field">Expected closure<input type="date" value={edit.expected_closure_date?.slice(0, 10) ?? ''} onChange={(e) => setEdit({ ...edit, expected_closure_date: e.target.value })} /></label>
                <label className="field">Next follow-up<input type="date" value={edit.next_follow_up_date?.slice(0, 10) ?? ''} onChange={(e) => setEdit({ ...edit, next_follow_up_date: e.target.value })} /></label>
                {me!.role === 'sales_manager' && <label className="field full">Manager comments<textarea value={edit.manager_comments ?? ''} onChange={(e) => setEdit({ ...edit, manager_comments: e.target.value })} /></label>}
                {me!.role === 'sales_manager' && <label className="field">Assigned to<select value={edit.assigned_to} onChange={(e) => setEdit({ ...edit, assigned_to: Number(e.target.value) })}>{meta.data?.reps.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
                <div className="full row" style={{ justifyContent: 'flex-end' }}>
                  <button onClick={() => setEdit(null)}>Cancel</button>
                  <button className="primary" disabled={busy} onClick={() => {
                    const keys = ['customer_name', 'company', 'contact_number', 'email', 'lead_source', 'product_interest', 'requirements', 'budget', 'deal_value', 'expected_closure_date', 'next_follow_up_date', ...(me!.role === 'sales_manager' ? ['manager_comments', 'assigned_to'] : [])];
                    patch(Object.fromEntries(keys.map((k) => [k, k.endsWith('_date') ? edit[k]?.slice(0, 10) ?? null : edit[k]])));
                  }}>Save</button>
                </div>
              </div>
            )}
          </Card>
          <div className="stack">
            {canEdit && !['won', 'lost'].includes(lead.status) && <StatusCard lead={lead} next={next} busy={busy} onPatch={patch} />}
            <Card title="Verification summary" extra={<button className="sm" onClick={() => setTab('verification')}>Details</button>}>
              {verification ? <p style={{ margin: 0, lineHeight: 1.5 }}>{verification.explanation}</p> : <span className="muted">Not verified yet.</span>}
            </Card>
          </div>
        </div>
      )}

      {tab === 'verification' && (
        <div className="grid g2">
          <Card title="Latest verification"><VerificationPanel v={verification} /></Card>
          <Card title="Score history" className="flush">
            <table><thead><tr><th>When</th><th>Score</th><th>Result</th><th>Engine</th></tr></thead>
              <tbody>{data.verifications.map((v: any) => <tr key={v.id}><td className="small">{dateTime(v.created_at)}</td><td><ScoreChip score={v.score} /></td><td><ClassBadge value={v.classification} /></td><td className="small muted">{v.engine}</td></tr>)}</tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === 'activity' && (
        <div className="stack">
          {canEdit && <div className="row"><button onClick={() => setModal('call')}>Log call</button><button onClick={() => setModal('meeting')}>Schedule meeting</button><button onClick={() => setModal('followup')}>Add follow-up</button></div>}
          <Card title="Calls" className="flush">
            {!data.calls.length ? <Empty>No calls linked to this lead.</Empty> : (
              <table><thead><tr><th>When</th><th>Direction</th><th>Outcome</th><th className="num">Duration</th><th>Source</th></tr></thead>
                <tbody>{data.calls.map((c: any) => <tr key={c.id}><td>{dateTime(c.started_at)}</td><td>{label(c.direction)}</td><td><span className={`badge ${c.status === 'connected' ? 'good' : ''}`}>{label(c.status)}</span></td><td className="num">{Math.round(c.duration_sec / 60)} min</td><td className="small muted">{c.source === 'telephony' ? `Telephony (${c.provider})` : 'Manual entry'}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
          <Card title="Meetings" className="flush">
            {!data.meetings.length ? <Empty>No meetings.</Empty> : (
              <table><thead><tr><th>When</th><th>Title</th><th>Mode</th><th>Status</th><th>Client confirmation</th><th /></tr></thead>
                <tbody>{data.meetings.map((m: any) => (
                  <tr key={m.id}><td>{dateTime(m.scheduled_at)}</td><td>{m.title}</td><td>{label(m.mode)}</td><td><span className={`badge ${m.status === 'conducted' ? 'good' : ''}`}>{label(m.status)}</span></td>
                    <td>{m.client_confirmed ? <span className="badge good">✔ {label(m.confirmation_method)}</span> : <span className="muted small">Not confirmed</span>}</td>
                    <td>{canEdit && <button className="sm" onClick={() => setMeeting(m)}>Update</button>}</td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>
          <Card title="Follow-ups" className="flush">
            {!data.followUps.length ? <Empty>No follow-ups.</Empty> : (
              <table><thead><tr><th>Due</th><th>Type</th><th>Status</th><th>Outcome</th><th /></tr></thead>
                <tbody>{data.followUps.map((f: any) => (
                  <tr key={f.id}><td>{dateTime(f.due_at)}</td><td>{label(f.type)}</td>
                    <td>{f.completed_at ? <span className="badge good">✔ Done</span> : new Date(f.due_at) < new Date() ? <span className="badge critical">! Overdue</span> : <span className="badge">Open</span>}</td>
                    <td className="small">{f.outcome ?? '—'}</td>
                    <td>{canEdit && !f.completed_at && <button className="sm" onClick={async () => { const outcome = prompt('Outcome of this follow-up?'); if (outcome !== null) { await api.post(`/activities/follow-ups/${f.id}/complete`, { outcome }); reload(); } }}>Mark done</button>}</td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {tab === 'conversations' && (
        <div className="stack">
          {canEdit && <div><button className="primary" onClick={() => setModal('upload')}>+ Add recording / transcript</button></div>}
          <Card className="flush">
            {!data.conversations.length ? <Empty>No conversations linked. Recorded calls from the telephony integration appear here automatically.</Empty> : (
              <table><thead><tr><th>When</th><th>Source</th><th>Consent</th><th>Transcript</th><th className="num">Quality</th><th>Summary</th></tr></thead>
                <tbody>{data.conversations.map((c: any) => (
                  <tr key={c.id} className="clickable" onClick={() => nav(`/conversations/${c.id}`)}>
                    <td>{dateTime(c.occurred_at)}</td><td>{label(c.source)}{c.has_audio && ' 🔊'}</td>
                    <td><span className={`badge ${c.consent_status === 'obtained' ? 'good' : ''}`}>{label(c.consent_status)}</span></td>
                    <td>{label(c.transcript_status)}</td><td className="num">{c.quality_score ?? '—'}</td><td className="small">{c.summary?.slice(0, 160) ?? '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {tab === 'history' && (
        <div className="grid g2">
          <Card title="Change log" className="flush">
            <table><thead><tr><th>When</th><th>Who</th><th>Field</th><th>Change</th></tr></thead>
              <tbody>{data.changes.map((c: any) => <tr key={c.id}><td className="small">{dateTime(c.changed_at)}</td><td className="small">{c.user_name ?? 'System'}</td><td>{label(c.field)}</td><td className="small">{c.old_value != null && <><s className="muted">{c.old_value.slice(0, 60)}</s> → </>}{c.new_value?.slice(0, 80)}</td></tr>)}</tbody>
            </table>
          </Card>
          <Card title="Reviews" className="flush">
            {!data.reviews.length ? <Empty>No reviews.</Empty> : (
              <table><thead><tr><th>Opened</th><th>Reason</th><th>Status</th><th>Decided by</th></tr></thead>
                <tbody>{data.reviews.map((r: any) => <tr key={r.id} className="clickable" onClick={() => nav(`/reviews/${r.id}`)}><td className="small">{dateTime(r.created_at)}</td><td className="small">{r.reason}</td><td><ReviewBadge value={r.status} /></td><td className="small">{r.decided_by_name ?? '—'}</td></tr>)}</tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {modal === 'call' && <LogCall leadId={lead.id} phone={lead.contact_number} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'meeting' && <ScheduleMeeting leadId={lead.id} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'followup' && <AddFollowUp leadId={lead.id} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'upload' && <UploadConversation leadId={lead.id} calls={data.calls} meetings={data.meetings} onClose={() => setModal(null)} onDone={(r) => { done(); setMsg(r.note ?? `Conversation added (${r.segments} transcript turns). New verification: ${r.verification.classification} (${r.verification.score}).`); }} />}
      {meeting && <UpdateMeeting meeting={meeting} onClose={() => setMeeting(null)} onDone={done} />}
    </>
  );
}

function StatusCard({ lead, next, busy, onPatch }: { lead: any; next?: string; busy: boolean; onPatch: (b: any) => void }) {
  const [revenue, setRevenue] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Card title="Move lead forward">
      <div className="stack">
        <div className="row">Current: <StatusBadge value={lead.status} /></div>
        {next && next !== 'won' && <button className="primary" disabled={busy} onClick={() => onPatch({ status: next })}>Move to {label(next)} →</button>}
        {lead.status === 'negotiation' && (
          <div className="row"><input type="number" placeholder="Revenue (₹)" value={revenue} onChange={(e) => setRevenue(e.target.value)} /><button className="good" disabled={busy} onClick={() => onPatch({ status: 'won', revenue })}>✔ Mark won</button></div>
        )}
        <div className="row"><input placeholder="Lost reason" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1 }} /><button className="danger" disabled={busy} onClick={() => onPatch({ status: 'lost', lost_reason: reason })}>Mark lost</button></div>
        <div className="small muted">Qualifying requires a documented customer requirement. Changes to key fields re-run verification automatically.</div>
      </div>
    </Card>
  );
}
