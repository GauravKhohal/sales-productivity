import { ReactNode, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { label } from '../api';

export const Spinner = ({ text = 'Loading…' }: { text?: string }) => <div className="spinner">{text}</div>;
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const ErrorBox = ({ error }: { error: string | null }) => (error ? <div className="alert-box error">{error}</div> : null);

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function Card({ title, extra, children, className = '' }: { title?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`card ${className}`}>
      {(title || extra) && <div className="card-head"><h2>{title}</h2>{extra}</div>}
      {children}
    </div>
  );
}

/** A KPI tile. With `to`, double-click (or Enter when focused) opens the drill-down view. */
export function Stat({ k, v, sub, meter, to }: { k: string; v: ReactNode; sub?: ReactNode; meter?: { value: number; color: string }[]; to?: string }) {
  const nav = useNavigate();
  const total = meter?.reduce((a, m) => a + m.value, 0) || 0;
  const drill = to
    ? { className: 'stat drill', role: 'link', tabIndex: 0, title: 'Double-click to view details', 'aria-label': `${k}: view details`,
        onDoubleClick: () => nav(to), onKeyDown: (e: { key: string }) => { if (e.key === 'Enter') nav(to); } }
    : { className: 'stat' };
  return (
    <div {...drill}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {sub && <div className="sub">{sub}</div>}
      {meter && total > 0 && (
        <div className="meter" aria-hidden>
          {meter.map((m, i) => m.value > 0 && <span key={i} style={{ width: `${(m.value / total) * 100}%`, background: m.color }} />)}
        </div>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between" style={{ marginBottom: 12 }}><h2 style={{ margin: 0 }}>{title}</h2><button className="sm" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------- domain badges (status colours always paired with a text label + icon) ----------
const CLASS_TONE: Record<string, [string, string]> = {
  'Verified Genuine Lead': ['good', '✔'],
  'Likely Genuine Lead': ['good', '✓'],
  'Needs Manager Review': ['warning', '◐'],
  'Insufficient Evidence': ['', '?'],
  'Potentially Misreported Lead': ['critical', '!'],
  'Duplicate Lead': ['serious', '⧉'],
};
export function ClassBadge({ value }: { value?: string | null }) {
  if (!value) return <span className="badge">Not verified</span>;
  const [tone, icon] = CLASS_TONE[value] ?? ['', '•'];
  return <span className={`badge ${tone}`}><span aria-hidden>{icon}</span>{value}</span>;
}

export function ScoreChip({ score }: { score?: number | null }) {
  if (score == null) return <span className="score" style={{ background: 'var(--neutral-bg)' }}>—</span>;
  const [bg, fg] = score >= 80 ? ['var(--good-bg)', 'var(--good-text)'] : score >= 65 ? ['#eef8f0', 'var(--good-text)'] : score >= 40 ? ['var(--warning-bg)', 'var(--warning-text)'] : ['var(--critical-bg)', 'var(--critical-text)'];
  return <span className="score" style={{ background: bg, color: fg }} title={`Verification score ${score}/100`}>{score}</span>;
}

const REVIEW_TONE: Record<string, string> = { pending: 'warning', approved: 'good', rejected: 'critical', clarification_requested: 'info', escalated: 'serious', none: '' };
export const ReviewBadge = ({ value }: { value?: string | null }) =>
  !value || value === 'none' ? <span className="muted small">—</span> : <span className={`badge ${REVIEW_TONE[value] ?? ''}`}>{label(value)}</span>;

const SEV_TONE: Record<string, [string, string]> = { high: ['critical', '▲'], medium: ['warning', '■'], low: ['', '●'] };
export const SeverityBadge = ({ value }: { value: string }) => {
  const [tone, icon] = SEV_TONE[value] ?? ['', '•'];
  return <span className={`badge ${tone}`}><span aria-hidden>{icon}</span>{label(value)}</span>;
};

export const StatusBadge = ({ value }: { value: string }) => (
  <span className={`badge ${value === 'won' ? 'good' : value === 'lost' ? 'critical' : 'info'}`}>{label(value)}</span>
);

export const LIFECYCLE = ['new', 'contacted', 'qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won'];
export function Lifecycle({ status }: { status: string }) {
  const idx = LIFECYCLE.indexOf(status);
  return (
    <div className="lifecycle" aria-label={`Lead status ${label(status)}`}>
      {LIFECYCLE.map((s, i) => <span key={s} className={status === 'lost' ? '' : i < idx ? 'done' : i === idx ? 'cur' : ''}>{label(s)}</span>)}
      {status === 'lost' && <span className="lost">Lost</span>}
    </div>
  );
}
