import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, date, inr, label, qs, QUALIFIED_OR_LATER } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { ClassBadge, Empty, ErrorBox, Modal, PageHead, ReviewBadge, ScoreChip, Spinner, StatusBadge } from '../components/ui';

const CLASSES = ['Verified Genuine Lead', 'Likely Genuine Lead', 'Needs Manager Review', 'Insufficient Evidence', 'Potentially Misreported Lead', 'Duplicate Lead'];

export default function Leads() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const f = Object.fromEntries(sp.entries());
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); if (k !== 'page') n.delete('page'); setSp(n, { replace: true }); };
  const meta = useLoad(() => api.get('/leads/meta'), []);
  const { data, error, loading, reload } = useLoad(() => api.get(`/leads${qs(f)}`), [sp.toString()]);
  const [creating, setCreating] = useState(false);
  const canCreate = me!.role === 'sales_rep' || me!.role === 'sales_manager';
  const page = Number(f.page ?? 1);

  return (
    <>
      <PageHead title="Leads" sub={data ? `${data.total} ${data.total === 1 ? 'lead' : 'leads'}` : undefined}>
        {canCreate && <button className="primary" onClick={() => setCreating(true)}>+ New lead</button>}
      </PageHead>
      <div className="filters">
        <input placeholder="Search name, company, ID, phone" value={f.q ?? ''} onChange={(e) => set('q', e.target.value)} style={{ minWidth: 240 }} />
        <select value={f.status ?? ''} onChange={(e) => set('status', e.target.value)}><option value="">All statuses</option><option value={QUALIFIED_OR_LATER}>Qualified or later</option>{meta.data?.statuses.map((s: string) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={f.classification ?? ''} onChange={(e) => set('classification', e.target.value)}><option value="">All verification results</option>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={f.reviewStatus ?? ''} onChange={(e) => set('reviewStatus', e.target.value)}><option value="">Any review status</option>{['pending', 'approved', 'rejected', 'clarification_requested', 'escalated'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={f.source ?? ''} onChange={(e) => set('source', e.target.value)}><option value="">All sources</option>{meta.data?.sources.map((s: string) => <option key={s}>{s}</option>)}</select>
        {me!.role !== 'sales_rep' && <select value={f.assignedTo ?? ''} onChange={(e) => set('assignedTo', e.target.value)}><option value="">All salespeople</option>{meta.data?.reps.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
        <select value={`${f.sort ?? 'created'}:${f.dir ?? 'desc'}`} onChange={(e) => { const [s, d] = e.target.value.split(':'); const n = new URLSearchParams(sp); n.set('sort', s); n.set('dir', d); setSp(n, { replace: true }); }}>
          <option value="created:desc">Newest first</option><option value="score:asc">Lowest score first</option><option value="score:desc">Highest score first</option>
          <option value="value:desc">Highest value</option><option value="followup:asc">Next follow-up</option>
        </select>
        {(f.from || f.to) && (
          <button className="chip" title="Clear the date range" onClick={() => { const n = new URLSearchParams(sp); n.delete('from'); n.delete('to'); n.delete('page'); setSp(n, { replace: true }); }}>
            Created {f.from ?? '…'} → {f.to ?? '…'} ✕
          </button>
        )}
      </div>
      <ErrorBox error={error} />
      <div className="card flush">
        {loading && !data ? <Spinner /> : !data?.rows.length ? <Empty>No leads match these filters.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Lead</th><th>Customer</th><th>Source</th><th>Product</th><th>Status</th><th className="num">Value</th><th>Score</th><th>Verification</th><th>Review</th><th>Owner</th><th>Next follow-up</th><th>Created</th></tr></thead>
              <tbody>{data.rows.map((l: any) => (
                <tr key={l.id} className="clickable" onClick={() => nav(`/leads/${l.id}`)}>
                  <td className="mono">{l.code}</td>
                  <td><div>{l.customer_name}</div><div className="small muted">{l.company ?? '—'}</div></td>
                  <td className="small">{l.lead_source}</td><td className="small">{l.product_interest ?? '—'}</td>
                  <td><StatusBadge value={l.status} /></td><td className="num">{inr(l.deal_value)}</td>
                  <td><ScoreChip score={l.verification_score} /></td><td><ClassBadge value={l.verification_class} /></td>
                  <td><ReviewBadge value={l.review_status} /></td><td className="small">{l.assigned_name}</td>
                  <td className="small">{date(l.next_follow_up_date)}</td><td className="small muted">{date(l.created_at)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      {data && data.total > data.pageSize && (
        <div className="row mt" style={{ justifyContent: 'flex-end' }}>
          <button className="sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}>← Prev</button>
          <span className="small muted">Page {page} of {Math.ceil(data.total / data.pageSize)}</span>
          <button className="sm" disabled={page * data.pageSize >= data.total} onClick={() => set('page', String(page + 1))}>Next →</button>
        </div>
      )}
      {creating && meta.data && <NewLead meta={meta.data} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); reload(); nav(`/leads/${id}`); }} />}
    </>
  );
}

function NewLead({ meta, onClose, onCreated }: { meta: any; onClose: () => void; onCreated: (id: number) => void }) {
  const { me } = useAuth();
  const [v, setV] = useState<Record<string, string>>({ lead_source: meta.sources[0], product_interest: meta.products[0] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const f = (k: string) => ({ value: v[k] ?? '', onChange: (e: any) => setV({ ...v, [k]: e.target.value }) });
  const save = async () => {
    setBusy(true); setError(null);
    try { const r = await api.post('/leads', v); onCreated(r.id); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title="New lead" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving & verifying…' : 'Submit lead'}</button></>}>
      <div className="alert-box info" style={{ marginBottom: 12 }}>The lead is checked automatically against your calls, meetings and recorded conversations. Link a call or conversation afterwards to strengthen its verification.</div>
      <ErrorBox error={error} />
      <div className="form-grid mt">
        <label className="field">Customer name *<input {...f('customer_name')} /></label>
        <label className="field">Company<input {...f('company')} /></label>
        <label className="field">Contact number<input {...f('contact_number')} placeholder="+91 98xxx xxxxx" /></label>
        <label className="field">Email<input type="email" {...f('email')} /></label>
        <label className="field">Lead source *<select {...f('lead_source')}>{meta.sources.map((s: string) => <option key={s}>{s}</option>)}</select></label>
        <label className="field">Product / service interest<select {...f('product_interest')}>{meta.products.map((s: string) => <option key={s}>{s}</option>)}</select></label>
        <label className="field full">Customer requirements<textarea {...f('requirements')} placeholder="What the customer said they need, in their words" /></label>
        <label className="field">Budget (₹)<input type="number" min="0" {...f('budget')} /></label>
        <label className="field">Estimated deal value (₹)<input type="number" min="0" {...f('deal_value')} /></label>
        <label className="field">Expected closure date<input type="date" {...f('expected_closure_date')} /></label>
        <label className="field">Next follow-up<input type="date" {...f('next_follow_up_date')} /></label>
        {me!.role === 'sales_manager' && <label className="field">Assign to<select {...f('assigned_to')}><option value="">Me</option>{meta.reps.map((r: any) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
      </div>
    </Modal>
  );
}
