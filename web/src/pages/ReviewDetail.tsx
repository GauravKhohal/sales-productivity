import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, dateTime, inr, label } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Card, ErrorBox, PageHead, ReviewBadge, SeverityBadge, Spinner, StatusBadge } from '../components/ui';
import { AnalysisView, Cite, Transcript, VerificationPanel } from '../components/verification';

export default function ReviewDetail() {
  const { id } = useParams();
  const { me } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get(`/reviews/${id}`), [id]);
  const [note, setNote] = useState('');
  const [resp, setResp] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [hl, setHl] = useState<{ conv?: number; seq: number } | null>(null);
  const [convIdx, setConvIdx] = useState(0);
  const [audio, setAudio] = useState<Record<number, string>>({});

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const { item, lead, verification, anomaly, conversations, notes } = data;
  const isReviewer = me!.role === 'sales_manager' || me!.role === 'auditor';
  const open = ['pending', 'clarification_requested', 'escalated'].includes(item.status);
  const conv = conversations[convIdx];
  const onCite = (c: Cite) => {
    const i = conversations.findIndex((x: any) => x.id === c.conversationId);
    if (i >= 0) setConvIdx(i);
    setHl({ conv: c.conversationId, seq: c.seq });
  };
  const decide = async (decision: string) => {
    setErr(null);
    try { await api.post(`/reviews/${id}/decision`, { decision, note }); setNote(''); reload(); } catch (e: any) { setErr(e.message); }
  };

  return (
    <>
      <PageHead title={`Review #${item.id}`} sub={<>{item.reason} · opened {dateTime(item.created_at)}</>}>
        <SeverityBadge value={item.priority} /><ReviewBadge value={item.status} />
      </PageHead>
      <ErrorBox error={err} />

      {anomaly && (
        <Card title={`Pattern detected: ${label(anomaly.type)}`} extra={<span className="small muted">Confidence {anomaly.confidence}%</span>} className="mt">
          <p style={{ marginTop: 0 }}>{anomaly.title}</p>
          <p className="muted" style={{ margin: 0 }}>{anomaly.evidence?.summary}</p>
          {anomaly.evidence?.leads && <div className="row mt">{anomaly.evidence.leads.map((l: any) => <Link key={l.id} className="badge info" to={`/leads/${l.id}`}>{l.code}</Link>)}</div>}
        </Card>
      )}

      {lead && (
        <div className="grid g2 mt">
          <Card title="What the salesperson submitted" extra={<Link to={`/leads/${lead.id}`}>{lead.code} →</Link>}>
            <dl className="kv">
              <dt>Salesperson</dt><dd>{lead.assigned_name}</dd>
              <dt>Customer</dt><dd>{lead.customer_name} · {lead.company ?? '—'}</dd>
              <dt>Contact</dt><dd>{lead.contact_number ?? '—'} · {lead.email ?? '—'}</dd>
              <dt>Status</dt><dd><StatusBadge value={lead.status} /></dd>
              <dt>Product</dt><dd>{lead.product_interest ?? '—'}</dd>
              <dt>Requirements</dt><dd>{lead.requirements ?? <span className="muted">Not documented</span>}</dd>
              <dt>Budget</dt><dd>{inr(lead.budget)}</dd><dt>Deal value</dt><dd>{inr(lead.deal_value)}</dd>
              <dt>Calls</dt><dd>{data.calls.length} total · {data.calls.filter((c: any) => c.status === 'connected').length} connected · {Math.round(data.calls.reduce((a: number, c: any) => a + c.duration_sec, 0) / 60)} min</dd>
              <dt>Meetings</dt><dd>{data.meetings.map((m: any) => `${label(m.status)}${m.client_confirmed ? ' (client confirmed)' : ''}${m.checked_in ? ' (checked in)' : ''}`).join(', ') || '—'}</dd>
              <dt>Salesperson history</dt><dd>{data.subjectHistory ? `${data.subjectHistory.total} other reviews · ${data.subjectHistory.approved} approved · ${data.subjectHistory.rejected} rejected` : '—'}</dd>
            </dl>
          </Card>
          <Card title="AI verification"><VerificationPanel v={verification} onCite={onCite} /></Card>
        </div>
      )}

      {isReviewer && conversations.length > 0 && (
        <div className="grid g2 mt">
          <Card title="What the conversation shows" extra={conversations.length > 1 && (
            <select value={convIdx} onChange={(e) => setConvIdx(Number(e.target.value))}>{conversations.map((c: any, i: number) => <option key={c.id} value={i}>{dateTime(c.occurred_at)} · {label(c.source)}</option>)}</select>
          )}>
            <div className="row small" style={{ marginBottom: 8 }}>
              Consent: <span className={`badge ${conv.consent_status === 'obtained' ? 'good' : ''}`}>{label(conv.consent_status)}</span>
              {conv.has_audio && (audio[conv.id] ? <audio controls src={audio[conv.id]} /> : <button className="sm" onClick={async () => {
                const r = await fetch(`/api/conversations/${conv.id}/audio`, { credentials: 'same-origin' });
                if (r.ok) setAudio({ ...audio, [conv.id]: URL.createObjectURL(await r.blob()) }); else setErr((await r.json()).message);
              }}>▶ Listen (logged)</button>)}
            </div>
            <Transcript segments={conv.segments} highlight={hl && (hl.conv == null || hl.conv === conv.id) ? hl.seq : null} />
          </Card>
          <Card title="Conversation analysis"><AnalysisView a={conv.analysis} onCite={(c) => setHl({ conv: conv.id, seq: c.seq })} /></Card>
        </div>
      )}
      {isReviewer && lead && !conversations.length && <div className="alert-box info mt">No recorded conversation is linked to this lead. Absence of a recording is not evidence of misreporting; consider calling the client or requesting clarification.</div>}

      <div className="grid g2 mt">
        <Card title="Review notes & decisions">
          {!notes.length ? <div className="muted">No notes yet.</div> : (
            <div className="stack">{notes.map((n: any) => (
              <div key={n.id} style={{ borderLeft: '3px solid var(--border)', paddingLeft: 10 }}>
                <div className="small"><b>{n.user_name}</b> <span className="muted">· {label(n.role)} · {dateTime(n.created_at)}</span> {n.decision && <ReviewBadge value={n.decision === 'clarification_response' ? null : n.decision} />}</div>
                <div>{n.note}</div>
              </div>
            ))}</div>
          )}
          {item.clarification_response && <div className="alert-box info mt"><b>Salesperson's clarification:</b> {item.clarification_response}</div>}
        </Card>
        {isReviewer && open && item.subject_user_id !== me!.id && (
          <Card title="Decision">
            <div className="stack">
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Review note (required) — what you checked and why you decided" />
              <div className="row">
                <button className="good" onClick={() => decide('approve')}>✔ Approve</button>
                <button className="danger" onClick={() => decide('reject')}>✖ Reject</button>
                <button onClick={() => decide('clarify')}>? Request clarification</button>
                {me!.role === 'sales_manager' && item.status !== 'escalated' && <button onClick={() => decide('escalate')}>▲ Escalate to auditor</button>}
                <button onClick={async () => { try { await api.post(`/reviews/${id}/notes`, { note }); setNote(''); reload(); } catch (e: any) { setErr(e.message); } }}>Add note only</button>
              </div>
              <div className="small muted">Every decision is written to the immutable audit trail. Rejecting a lead does not imply misconduct; it means the evidence does not support the report.</div>
            </div>
          </Card>
        )}
        {me!.role === 'sales_rep' && item.status === 'clarification_requested' && (
          <Card title="Your response">
            <div className="stack">
              <textarea value={resp} onChange={(e) => setResp(e.target.value)} placeholder="Explain the context, e.g. the client confirmed on WhatsApp, the meeting was at their site…" />
              <button className="primary" onClick={async () => { try { await api.post(`/reviews/${id}/respond`, { response: resp }); reload(); } catch (e: any) { setErr(e.message); } }}>Send to reviewer</button>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
