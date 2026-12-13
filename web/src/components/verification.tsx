import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { dateTime, ts } from '../api';
import { ClassBadge, ScoreChip } from './ui';

export interface Cite { seq: number; t: number; speaker: string; quote: string; conversationId?: number }

export function CiteChip({ c, onClick }: { c: Cite; onClick?: (c: Cite) => void }) {
  const content = <>▶ {ts(c.t)} · {c.speaker}</>;
  if (onClick) return <button type="button" className="cite" onClick={() => onClick(c)} title={c.quote}>{content}</button>;
  return c.conversationId ? <Link className="cite" to={`/conversations/${c.conversationId}?seq=${c.seq}`} title={c.quote}>{content}</Link> : <span className="cite">{content}</span>;
}

/** Explainable verification result: score, class, factor breakdown, discrepancies with transcript citations. */
export function VerificationPanel({ v, onCite }: { v: any; onCite?: (c: Cite) => void }) {
  if (!v) return <div className="muted">Not verified yet.</div>;
  return (
    <div className="stack">
      <div className="row"><ScoreChip score={v.score} /><ClassBadge value={v.classification} /><span className="small muted">{v.engine} · {dateTime(v.created_at)}</span></div>
      <p style={{ margin: 0, lineHeight: 1.5 }}>{v.explanation}</p>
      {v.contradictions?.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          <h3 style={{ margin: 0 }}>Discrepancies between report and conversation</h3>
          {v.contradictions.map((c: any, i: number) => (
            <div key={i} className="alert-box warn">
              <div><b>{c.field.replace('_', ' ')}</b> · <span className="small">{c.severity === 'high' ? '▲ high' : '■ medium'}</span></div>
              <div className="small">Submitted: {c.submitted}</div>
              <div className="small">Evidence: {c.evidence}</div>
              <div className="row" style={{ marginTop: 4 }}>{c.cites.map((x: Cite, j: number) => <CiteChip key={j} c={x} onClick={onCite} />)}</div>
            </div>
          ))}
        </div>
      )}
      <div>
        <h3>Evidence factors</h3>
        {v.factors.map((f: any) => (
          <div className="factor" key={f.key}>
            <span>{f.label}</span>
            <span className="small tnum" style={{ textAlign: 'right' }}>{f.max ? `${f.points} / ${f.max}` : f.points}</span>
            {f.max > 0 && <div className="bar"><span style={{ width: `${Math.max(0, (f.points / f.max) * 100)}%`, background: f.points >= f.max * 0.7 ? 'var(--series-3)' : f.points >= f.max * 0.4 ? 'var(--series-4)' : '#c4cad3' }} /></div>}
            <span className="d">{f.detail}</span>
          </div>
        ))}
      </div>
      {v.citations?.length > 0 && (
        <div>
          <h3>Transcript evidence cited</h3>
          <div className="stack" style={{ gap: 4 }}>
            {v.citations.map((c: Cite, i: number) => (
              <div key={i} className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                <CiteChip c={c} onClick={onCite} /><blockquote style={{ margin: 0 }}>“{c.quote}”</blockquote>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="small muted">AI verification is advisory. It never establishes dishonesty on its own; managers decide after reviewing the evidence and the salesperson's response.</div>
    </div>
  );
}

export function Transcript({ segments, highlight }: { segments: any[]; highlight?: number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlight == null) return;
    ref.current?.querySelector(`[data-seq="${highlight}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlight]);
  if (!segments?.length) return <div className="muted">No transcript available.</div>;
  return (
    <div className="transcript" ref={ref}>
      {segments.map((s) => (
        <div key={s.seq} data-seq={s.seq} className={`turn ${s.speaker_role} ${highlight === s.seq ? 'hl' : ''}`}>
          <span className="t">{ts(s.start_sec)}</span>
          <div><div className="who">{s.speaker_role === 'rep' ? 'Salesperson' : s.speaker_role === 'client' ? 'Client' : 'Speaker'}{s.speaker_name ? ` · ${s.speaker_name.replace(/^(Rep|Client)\s*\(|\)$/g, '')}` : ''}</div>{s.text}</div>
        </div>
      ))}
    </div>
  );
}

/** Structured conversation intelligence. */
export function AnalysisView({ a, onCite }: { a: any; onCite?: (c: Cite) => void }) {
  if (!a) return <div className="muted">No analysis yet.</div>;
  const F = ({ title, items }: { title: string; items: any[] | null }) => (
    <div>
      <h3>{title}</h3>
      {!items?.length ? <div className="small muted">None found</div> : items.map((x: any, i: number) => (
        <div key={i} className="row small" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', marginBottom: 4 }}>
          <span style={{ flex: 1 }}>{x.value}</span>{x.cites?.slice(0, 1).map((c: Cite, j: number) => <CiteChip key={j} c={c} onClick={onCite} />)}
        </div>
      ))}
    </div>
  );
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>{a.summary}</p>
      <div className="grid g4">
        <MiniStat k="Purchase intent" v={`${a.purchaseIntent}/100`} />
        <MiniStat k="Interest" v={a.interestLevel} />
        <MiniStat k="Conversion probability" v={`${a.conversionProbability}%`} />
        <MiniStat k="Genuine opportunity" v={a.genuineOpportunity ? '✔ Yes' : '✖ No'} />
      </div>
      <div className="small"><b>Stage:</b> {a.opportunityStage} · <b>Talk ratio:</b> rep {a.talkRatio?.rep}% / client {a.talkRatio?.client}%</div>
      <div className="small"><b>Why:</b> {a.genuineReason}</div>
      <div className="alert-box info small"><b>Recommended next action:</b> {a.recommendedNextAction}</div>
      <div className="grid g2">
        <F title="Requirements" items={a.requirements} />
        <F title="Pain points" items={a.painPoints} />
        <F title="Budget" items={a.budget ? [a.budget] : []} />
        <F title="Decision-maker" items={a.decisionMaker ? [a.decisionMaker] : []} />
        <F title="Purchase timeline" items={a.timeline ? [a.timeline] : []} />
        <F title="Next steps" items={a.nextSteps} />
        <F title="Objections" items={a.objections} />
        <F title="Competitors mentioned" items={a.competitors} />
        <F title="Products discussed" items={a.productsMentioned} />
        <F title="Negative signals" items={a.negativeSignals} />
      </div>
      <div>
        <h3>Conversation quality · {a.quality?.score}/100</h3>
        {a.quality?.criteria.map((c: any) => (
          <div className="factor" key={c.key}>
            <span>{c.label} <span className="muted small">(weight {c.weight})</span></span><span className="small tnum" style={{ textAlign: 'right' }}>{c.score}</span>
            <div className="bar"><span style={{ width: `${c.score}%` }} /></div><span className="d">{c.evidence}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const MiniStat = ({ k, v }: { k: string; v: string }) => (
  <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '8px 10px' }}><div className="small muted">{k}</div><div style={{ fontWeight: 650, textTransform: 'capitalize' }}>{v}</div></div>
);
