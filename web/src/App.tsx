import { useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { ROLE_LABEL, Role, useAuth } from './auth';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Leads from './pages/Leads';
import LeadDetail from './pages/LeadDetail';
import Activity from './pages/Activity';
import Conversations from './pages/Conversations';
import ConversationDetail from './pages/ConversationDetail';
import Reviews from './pages/Reviews';
import ReviewDetail from './pages/ReviewDetail';
import Leaderboard from './pages/Leaderboard';
import Alerts from './pages/Alerts';
import Audit from './pages/Audit';
import Admin from './pages/Admin';
import Profile from './pages/Profile';

interface NavItem { to: string; label: string; roles: Role[]; section: string }
const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', roles: ['super_admin', 'sales_manager', 'sales_rep', 'auditor'], section: 'Overview' },
  { to: '/leaderboard', label: 'Leaderboard', roles: ['super_admin', 'sales_manager', 'sales_rep', 'auditor'], section: 'Overview' },
  { to: '/leads', label: 'Leads', roles: ['super_admin', 'sales_manager', 'sales_rep', 'auditor'], section: 'Sales' },
  { to: '/activity', label: 'Activity', roles: ['sales_manager', 'sales_rep', 'auditor'], section: 'Sales' },
  { to: '/conversations', label: 'Conversations', roles: ['sales_manager', 'sales_rep', 'auditor'], section: 'Sales' },
  { to: '/reviews', label: 'Review Queue', roles: ['sales_manager', 'auditor'], section: 'Verification' },
  { to: '/reviews', label: 'My Reviews', roles: ['sales_rep'], section: 'Verification' },
  { to: '/audit', label: 'Audit Trail', roles: ['super_admin', 'sales_manager', 'auditor'], section: 'Verification' },
  { to: '/admin', label: 'Administration', roles: ['super_admin'], section: 'Organisation' },
];

export default function App() {
  const { me, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!me) return <Login />;
  if (!me.monitoringAck) return <MonitoringNotice />;
  return <Shell />;
}

function Shell() {
  const { me, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const items = NAV.filter((n) => n.roles.includes(me!.role));
  const sections = [...new Set(items.map((i) => i.section))];
  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
        <div className="brand"><span className="brand-mark">SR</span>SalesRecon</div>
        <nav className="nav">
          {sections.map((s) => (
            <div key={s}>
              <div className="nav-section">{s}</div>
              {items.filter((i) => i.section === s).map((i) => (
                <NavLink key={i.label} to={i.to} end={i.to === '/'}>{i.label}</NavLink>
              ))}
            </div>
          ))}
          <div className="nav-section">You</div>
          <NavLink to="/alerts">Alerts {me!.unreadAlerts > 0 && <span className="count">{me!.unreadAlerts}</span>}</NavLink>
          <NavLink to="/profile">Profile & security</NavLink>
        </nav>
        <div className="sidebar-foot">
          <div className="who">{me!.name}</div>
          <div>{ROLE_LABEL[me!.role]}{me!.team ? ` · ${me!.team.region}` : ''}</div>
          <div style={{ color: '#6f7f96', margin: '4px 0 10px' }}>{me!.org.name}</div>
          <button className="sm" style={{ background: 'transparent', color: '#c9d3e0', borderColor: '#33475f' }} onClick={logout}>Sign out</button>
        </div>
      </aside>
      <div>
        <div className="topbar-mobile"><strong>SalesRecon</strong><button className="sm" onClick={() => setOpen(true)}>Menu</button></div>
        <main className="main" key={loc.pathname}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/leaderboard" element={<Leaderboard />} />
            <Route path="/leads" element={<Leads />} />
            <Route path="/leads/:id" element={<LeadDetail />} />
            <Route path="/activity" element={<Activity />} />
            <Route path="/conversations" element={<Conversations />} />
            <Route path="/conversations/:id" element={<ConversationDetail />} />
            <Route path="/reviews" element={<Reviews />} />
            <Route path="/reviews/:id" element={<ReviewDetail />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

/** Employee transparency: every user acknowledges what is monitored before first use. */
function MonitoringNotice() {
  const { me, refresh, logout } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <div className="login-wrap">
      <div className="login" style={{ width: 'min(620px, 100%)' }}>
        <h1>Workplace monitoring notice</h1>
        <p className="muted">Hello {me!.name}. Before you continue, please read how {me!.org.name} uses SalesRecon.</p>
        <ul style={{ lineHeight: 1.6, paddingLeft: 18 }}>
          <li><b>What is recorded:</b> business calls made through the company telephony system and meeting recordings you upload, only after the client has consented (IVR announcement or verbal consent on record).</li>
          <li><b>What is logged:</b> CRM activity, call metadata (time, duration, connection status), calendar meetings, follow-ups, lead changes and optional location check-ins at client meetings.</li>
          <li><b>How AI is used:</b> transcripts are analysed to extract customer requirements and to check that lead details are supported by evidence. AI scores are advisory; no action is taken without a manager's review and your chance to respond.</li>
          <li><b>Who can access recordings:</b> your reporting manager and the compliance auditor. Every playback is logged. Administrators cannot access conversation content.</li>
          <li><b>Retention:</b> audio is deleted automatically after the configured retention period. You can request access to your data from HR.</li>
          <li>Personal devices are never accessed and calls are never recorded covertly.</li>
        </ul>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={logout}>Sign out</button>
          <button className="primary" disabled={busy} onClick={async () => { setBusy(true); await api.post('/auth/acknowledge-monitoring'); await refresh(); }}>I have read and understood</button>
        </div>
      </div>
    </div>
  );
}
