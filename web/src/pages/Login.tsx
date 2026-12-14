import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import { ErrorBox } from '../components/ui';

const DEMO = [
  ['Sales Manager', 'rohan.mehta@vistaar.example'],
  ['Sales Rep', 'priya.sharma@vistaar.example'],
  ['Sales Rep (flagged patterns)', 'vikram.joshi@vistaar.example'],
  ['Auditor', 'auditor@vistaar.example'],
  ['Super Admin', 'admin@vistaar.example'],
];

export default function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfa, setMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only show and pre-fill Demo@12345 where the server still uses it (a deployment can set its own SEED_PASSWORD).
  const [demoPw, setDemoPw] = useState(false);
  useEffect(() => { api.get('/health').then((h) => setDemoPw(!!h.demoPassword)).catch(() => {}); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api.post('/auth/login', { email, password, mfaCode: mfa ? mfaCode : undefined });
      if (r.mfaRequired) setMfa(true);
      else await refresh();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };

  return (
    <div className="login-wrap">
      <form className="login stack" onSubmit={submit}>
        <div className="brand" style={{ color: 'var(--text-primary)', padding: 0 }}><span className="brand-mark">SR</span>SalesRecon</div>
        <div>
          <h1>Sign in</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>Sales productivity & lead verification</p>
        </div>
        <ErrorBox error={error} />
        {!mfa ? (
          <>
            <label className="field">Work email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
            <label className="field">Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          </>
        ) : (
          <label className="field">6-digit code from your authenticator app
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} required autoFocus />
          </label>
        )}
        <button className="primary" disabled={busy} style={{ justifyContent: 'center' }}>{busy ? 'Signing in…' : mfa ? 'Verify' : 'Sign in'}</button>
        <details className="small muted">
          <summary>Demo accounts {demoPw ? '(password: Demo@12345)' : '(password from your administrator)'}</summary>
          <div className="stack" style={{ marginTop: 8, gap: 4 }}>
            {DEMO.map(([r, e]) => (
              <button type="button" key={e} className="sm" onClick={() => { setEmail(e); if (demoPw) setPassword('Demo@12345'); }} style={{ justifyContent: 'space-between' }}>
                <span>{r}</span><span className="muted">{e}</span>
              </button>
            ))}
          </div>
        </details>
      </form>
    </div>
  );
}
