import { useState } from 'react';
import { api } from '../api';
import { ErrorBox, Modal } from './ui';

function useForm(init: Record<string, any>) {
  const [v, setV] = useState<Record<string, any>>(init);
  const f = (k: string) => ({ value: v[k] ?? '', onChange: (e: any) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }) });
  return { v, setV, f };
}

function Submit({ title, onClose, onDone, run, children }: { title: string; onClose: () => void; onDone: () => void; run: () => Promise<any>; children: any }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={async () => {
      setBusy(true); setError(null);
      try { await run(); onDone(); } catch (e: any) { setError(e.message); setBusy(false); }
    }}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <ErrorBox error={error} />
      <div className="form-grid mt">{children}</div>
    </Modal>
  );
}

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function LogCall({ leadId, phone, onClose, onDone }: { leadId?: number; phone?: string; onClose: () => void; onDone: () => void }) {
  const { v, f } = useForm({ status: 'connected', direction: 'outbound', started_at: nowLocal(), phone_number: phone ?? '', minutes: '5' });
  return (
    <Submit title="Log a call" onClose={onClose} onDone={onDone} run={() => api.post('/activities/calls', { ...v, lead_id: leadId, started_at: new Date(v.started_at).toISOString(), duration_sec: Math.round(Number(v.minutes) * 60) })}>
      <div className="full alert-box info small">Calls made through the integrated business telephony system are logged automatically. Use this form only for calls outside it.</div>
      <label className="field">Outcome<select {...f('status')}><option value="connected">Connected</option><option value="unanswered">Unanswered</option><option value="busy">Busy</option><option value="failed">Failed</option></select></label>
      <label className="field">Direction<select {...f('direction')}><option value="outbound">Outbound</option><option value="inbound">Inbound</option></select></label>
      <label className="field">Phone number<input {...f('phone_number')} /></label>
      <label className="field">Started at<input type="datetime-local" {...f('started_at')} /></label>
      {v.status === 'connected' && <label className="field">Duration (minutes)<input type="number" min="0" step="0.5" {...f('minutes')} /></label>}
      <label className="field full">Notes<textarea {...f('notes')} /></label>
    </Submit>
  );
}

export function ScheduleMeeting({ leadId, onClose, onDone }: { leadId?: number; onClose: () => void; onDone: () => void }) {
  const { v, f } = useForm({ mode: 'video', scheduled_at: nowLocal() });
  return (
    <Submit title="Schedule meeting" onClose={onClose} onDone={onDone} run={() => api.post('/activities/meetings', { ...v, lead_id: leadId, scheduled_at: new Date(v.scheduled_at).toISOString() })}>
      <label className="field full">Title<input {...f('title')} placeholder="Product demo with …" /></label>
      <label className="field">When<input type="datetime-local" {...f('scheduled_at')} /></label>
      <label className="field">Mode<select {...f('mode')}><option value="video">Video</option><option value="in_person">In person</option><option value="phone">Phone</option></select></label>
      <label className="field full">Location / link<input {...f('location')} /></label>
    </Submit>
  );
}

export function UpdateMeeting({ meeting, onClose, onDone }: { meeting: any; onClose: () => void; onDone: () => void }) {
  const { v, f } = useForm({ status: meeting.status === 'scheduled' ? 'conducted' : meeting.status, client_confirmed: meeting.client_confirmed, confirmation_method: meeting.confirmation_method ?? '' });
  return (
    <Submit title={`Update: ${meeting.title}`} onClose={onClose} onDone={onDone} run={() => api.patch(`/activities/meetings/${meeting.id}`, { ...v, confirmation_method: v.confirmation_method || undefined })}>
      <label className="field">Outcome<select {...f('status')}><option value="scheduled">Scheduled</option><option value="conducted">Conducted</option><option value="cancelled">Cancelled</option><option value="no_show">Client no-show</option></select></label>
      <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 20 }}><input type="checkbox" checked={!!v.client_confirmed} onChange={f('client_confirmed').onChange} style={{ width: 'auto' }} /> Client confirmed attendance</label>
      {v.client_confirmed && (
        <label className="field">How was it confirmed?<select {...f('confirmation_method')}><option value="">Select…</option><option value="calendar_accept">Calendar acceptance</option><option value="email_reply">Email reply from client</option><option value="sms_otp">SMS OTP from client</option><option value="signature">Signed visit sheet</option></select></label>
      )}
      <label className="field full">Notes<textarea {...f('notes')} /></label>
    </Submit>
  );
}

export function AddFollowUp({ leadId, onClose, onDone }: { leadId: number; onClose: () => void; onDone: () => void }) {
  const { v, f } = useForm({ type: 'call', due_at: nowLocal() });
  return (
    <Submit title="Add follow-up" onClose={onClose} onDone={onDone} run={() => api.post('/activities/follow-ups', { ...v, lead_id: leadId, due_at: new Date(v.due_at).toISOString() })}>
      <label className="field">Type<select {...f('type')}>{['call', 'email', 'meeting', 'whatsapp', 'other'].map((t) => <option key={t}>{t}</option>)}</select></label>
      <label className="field">Due<input type="datetime-local" {...f('due_at')} /></label>
    </Submit>
  );
}

/** Upload a recording and/or transcript. Recording requires documented client consent. */
export function UploadConversation({ leadId, calls, meetings, onClose, onDone }: { leadId: number; calls: any[]; meetings: any[]; onClose: () => void; onDone: (r: any) => void }) {
  const { v, f } = useForm({ source: 'meeting_upload', consent_status: 'obtained', consent_method: 'verbal_on_record', occurred_at: nowLocal() });
  const [audio, setAudio] = useState<File | null>(null);
  const [tfile, setTfile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError(null);
    const fd = new FormData();
    fd.set('lead_id', String(leadId));
    for (const [k, val] of Object.entries(v)) if (val) fd.set(k, k === 'occurred_at' ? new Date(val).toISOString() : String(val));
    if (audio) fd.set('audio', audio);
    if (tfile) fd.set('transcriptFile', tfile);
    try { onDone(await api.post('/conversations', fd)); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal title="Add conversation" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>{busy ? 'Uploading & analysing…' : 'Upload'}</button></>}>
      <div className="alert-box warn small">Only upload recordings of calls or meetings where the client was informed and consented to recording. Covert recordings are not permitted.</div>
      <ErrorBox error={error} />
      <div className="form-grid mt">
        <label className="field">Source<select {...f('source')}><option value="meeting_upload">Meeting recording</option><option value="call_recording">Call recording</option><option value="manual_transcript">Transcript only</option></select></label>
        <label className="field">When<input type="datetime-local" {...f('occurred_at')} /></label>
        <label className="field">Linked call<select {...f('call_id')}><option value="">None</option>{calls.map((c) => <option key={c.id} value={c.id}>{new Date(c.started_at).toLocaleString('en-IN')} · {c.status}</option>)}</select></label>
        <label className="field">Linked meeting<select {...f('meeting_id')}><option value="">None</option>{meetings.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
        <label className="field">Recording consent<select {...f('consent_status')}><option value="obtained">Client consented to recording</option><option value="not_obtained">No consent (transcript notes only)</option></select></label>
        {v.consent_status === 'obtained' && <label className="field">Consent method<select {...f('consent_method')}><option value="ivr_announcement">IVR announcement</option><option value="verbal_on_record">Verbal consent on record</option><option value="written">Written consent</option><option value="meeting_banner">Meeting tool recording banner</option></select></label>}
        {v.consent_status === 'obtained' && <label className="field full">Audio / video recording<input type="file" accept="audio/*,video/mp4,video/webm" onChange={(e) => setAudio(e.target.files?.[0] ?? null)} /></label>}
        <label className="field full">Transcript file (.txt / .vtt)<input type="file" accept=".txt,.vtt,text/plain,text/vtt" onChange={(e) => setTfile(e.target.files?.[0] ?? null)} /></label>
        <label className="field full">…or paste transcript
          <textarea {...f('transcript')} style={{ minHeight: 140 }} placeholder={'[00:00] Rep (Your name): Hello, this call is recorded for quality…\n[00:08] Client (Name): Yes, go ahead.\n[00:15] Client: We need …'} />
        </label>
      </div>
    </Modal>
  );
}
