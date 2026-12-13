import { useState } from 'react';
import { api } from '../api';
import { ROLE_LABEL, useAuth } from '../auth';
import { Card, ErrorBox, PageHead } from '../components/ui';

export default function Profile() {
  const { me, refresh } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [pw, setPw] = useState({ current: '', next: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<any>, ok: string) => {
    setError(null); setMsg(null);
    try { await fn(); setMsg(ok); await refresh(); } catch (e: any) { setError(e.message); }
  };

  return (
    <>
      <PageHead title="Profile & security" sub={`${me!.name} · ${ROLE_LABEL[me!.role]} · ${me!.email}`} />
      {msg && <div className="alert-box info" style={{ marginBottom: 12 }}>{msg}</div>}
      <ErrorBox error={error} />
      <div className="grid g2 mt">
        <Card title="Two-factor authentication (TOTP)">
          {me!.mfaEnabled ? (
            <div className="stack">
              <div><span className="badge good">✔ Enabled</span></div>
              <label className="field">Enter a current code to disable<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} /></label>
              <button className="danger" onClick={() => run(() => api.post('/auth/mfa/disable', { code }), 'MFA disabled.')}>Disable MFA</button>
            </div>
          ) : !setup ? (
            <div className="stack">
              <p className="muted" style={{ margin: 0 }}>Protect your account with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy…).</p>
              <button className="primary" onClick={async () => setSetup(await api.post('/auth/mfa/setup'))}>Set up MFA</button>
            </div>
          ) : (
            <div className="stack">
              <p style={{ margin: 0 }}>Add this key to your authenticator app (choose "enter a setup key", time-based):</p>
              <div className="mono" style={{ fontSize: 16, letterSpacing: 2, background: 'var(--surface-2)', padding: 10, borderRadius: 8, wordBreak: 'break-all' }}>{setup.secret.match(/.{1,4}/g)?.join(' ')}</div>
              <details className="small"><summary>otpauth URI</summary><span className="mono" style={{ wordBreak: 'break-all' }}>{setup.otpauthUrl}</span></details>
              <label className="field">6-digit code from the app<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} /></label>
              <button className="primary" onClick={() => run(async () => { await api.post('/auth/mfa/enable', { code }); setSetup(null); setCode(''); }, 'MFA enabled. You will be asked for a code at sign-in.')}>Verify & enable</button>
            </div>
          )}
        </Card>
        <Card title="Change password">
          <div className="stack">
            <label className="field">Current password<input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></label>
            <label className="field">New password (10+ characters, letters and digits)<input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></label>
            <button className="primary" onClick={() => run(async () => { await api.post('/auth/password', pw); setPw({ current: '', next: '' }); }, 'Password changed. Other sessions were signed out.')}>Update password</button>
          </div>
        </Card>
      </div>
    </>
  );
}
