import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, dateTime, label } from '../api';
import { useAuth } from '../auth';
import { useLoad } from '../hooks';
import { Card, ErrorBox, PageHead, Spinner } from '../components/ui';
import { AnalysisView, Cite, Transcript } from '../components/verification';

export default function ConversationDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const { me } = useAuth();
  const { data, error, loading, reload } = useLoad(() => api.get(`/conversations/${id}`), [id]);
  const [hl, setHl] = useState<number | null>(sp.get('seq') ? Number(sp.get('seq')) : null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [busy, setBusy] = useState(false);
  const canListen = me!.role === 'sales_manager' || me!.role === 'auditor';

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  const onCite = (c: Cite) => setHl(c.seq);
  const loadAudio = async () => {
    setAudioErr(null);
    const res = await fetch(`/api/conversations/${id}/audio`, { credentials: 'same-origin' });
    if (!res.ok) { setAudioErr((await res.json()).message); return; }
    setAudioUrl(URL.createObjectURL(await res.blob()));
  };

  return (
    <>
      <PageHead title={`Conversation #${data.id}`} sub={<>{label(data.source)} · {dateTime(data.occurred_at)} · {data.lead_id && <Link to={`/leads/${data.lead_id}`}>lead</Link>} · analysed by {data.analysis_engine ?? '—'}</>}>
        <button onClick={async () => { setBusy(true); await api.post(`/conversations/${id}/analyze`); await reload(); setBusy(false); }} disabled={busy || !data.segments.length}>Re-analyse</button>
      </PageHead>
      <div className="card row" style={{ marginBottom: 14, gap: 18 }}>
        <span>Consent: <span className={`badge ${data.consent_status === 'obtained' ? 'good' : ''}`}>{label(data.consent_status)}</span> {data.consent_method && <span className="small muted">via {label(data.consent_method)}</span>}</span>
        <span className="small muted">Retention until {data.retention_until ?? '—'}</span>
        {data.has_audio && canListen && (audioUrl ? <audio controls src={audioUrl} /> : <button className="sm" onClick={loadAudio}>▶ Load recording (access is logged)</button>)}
        {data.audio_deleted_at && <span className="small muted">Recording deleted {dateTime(data.audio_deleted_at)}</span>}
        {audioErr && <span className="small" style={{ color: 'var(--critical-text)' }}>{audioErr}</span>}
      </div>
      <div className="grid g2">
        <Card title="Transcript">
          <Transcript segments={data.segments} highlight={hl} />
          {data.transcript_status !== 'completed' && (me!.role === 'sales_rep' || me!.role === 'sales_manager') && (
            <div className="stack mt">
              <div className="alert-box info small">No transcript yet. Paste the transcript exported from your meeting or telephony tool.</div>
              <textarea value={transcript} onChange={(e) => setTranscript(e.target.value)} placeholder="[00:00] Rep: …" />
              <button className="primary" onClick={async () => { await api.post(`/conversations/${id}/transcript`, { transcript }); reload(); }}>Attach transcript</button>
            </div>
          )}
        </Card>
        <Card title="Conversation intelligence"><AnalysisView a={data.analysis} onCite={onCite} /></Card>
      </div>
    </>
  );
}
