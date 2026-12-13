// End-to-end API test against a running, freshly seeded server.
// Usage: npm run seed -- --reset && npm start   (in one terminal)
//        node test/e2e.mjs [baseUrl]            (in another)
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const BASE = process.argv[2] ?? 'http://localhost:4000/api';
const PW = 'Demo@12345';
let passed = 0;

function client() {
  let cookie = '';
  const call = async (method, path, body, extra = {}) => {
    const isForm = body instanceof FormData;
    const res = await fetch(BASE + path, {
      method,
      headers: { cookie, 'X-Requested-With': 'sp-web', ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...extra },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return {
    login: (email, mfaCode) => call('POST', '/auth/login', { email, password: PW, mfaCode }),
    get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b ?? {}, h), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b),
  };
}
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };

const rep = client(), mgr = client(), auditor = client(), admin = client(), other = client();
await rep.login('priya.sharma@vistaar.example');
await mgr.login('rohan.mehta@vistaar.example');
await auditor.login('auditor@vistaar.example');
await admin.login('admin@vistaar.example');
await other.login('anjali.deshpande@vistaar.example');

console.log('Auth & RBAC');
await test('rejects bad password', async () => {
  const r = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'priya.sharma@vistaar.example', password: 'wrong' }) });
  assert.equal(r.status, 401);
});
await test('unauthenticated request is 401', async () => assert.equal((await client().get('/leads')).status, 401));
await test('mutation without CSRF header is 403', async () => {
  const r = await fetch(BASE + '/leads', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: await cookieOf(mgr) }, body: '{}' });
  assert.equal(r.status, 403);
});
await test('rep cannot open review queue decisions', async () => assert.equal((await rep.post('/reviews/1/decision', { decision: 'approve', note: 'x' })).status, 403));
await test('super admin cannot read transcripts', async () => assert.equal((await admin.get('/conversations/1')).status, 403));
await test('rep only sees own leads', async () => {
  const r = await rep.get('/leads?pageSize=100');
  const me = (await rep.get('/auth/me')).body;
  assert.ok(r.body.rows.every((l) => l.assigned_to === me.id));
});
await test('manager cannot open another team\'s lead', async () => {
  const theirs = (await other.get('/leads?pageSize=1')).body.rows[0];
  assert.equal((await mgr.get(`/leads/${theirs.id}`)).status, 403);
});

console.log('Lead lifecycle & verification');
let lead;
await test('rep creates a lead → auto verified as insufficient evidence', async () => {
  const r = await rep.post('/leads', { customer_name: 'Test Customer', company: 'Acme Test Pvt Ltd', contact_number: '+91 98765 43210', email: 'test@acmetest.in', lead_source: 'Website', product_interest: 'CRM Suite', requirements: 'Need a CRM to track leads and follow-ups for the sales team', deal_value: 500000 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  lead = r.body;
  assert.equal(lead.verification_class, 'Insufficient Evidence');
});
await test('duplicate submission is classified Duplicate Lead', async () => {
  const r = await rep.post('/leads', { customer_name: 'Someone Else', contact_number: '9876543210', lead_source: 'Referral', product_interest: 'CRM Suite' });
  assert.equal(r.body.verification_class, 'Duplicate Lead');
});
await test('lifecycle cannot skip stages', async () => assert.equal((await rep.patch(`/leads/${lead.id}`, { status: 'proposal' })).status, 400));
await test('lifecycle moves one stage at a time', async () => assert.equal((await rep.patch(`/leads/${lead.id}`, { status: 'contacted' })).status, 200));
await test('recording without consent is rejected', async () => {
  const fd = new FormData();
  fd.set('lead_id', String(lead.id)); fd.set('consent_status', 'not_obtained');
  fd.set('audio', new Blob([crypto.randomBytes(2000)], { type: 'audio/mpeg' }), 'call.mp3');
  assert.equal((await rep.post('/conversations', fd)).status, 400);
});
let convId;
await test('consented recording + transcript raises score to genuine', async () => {
  const fd = new FormData();
  fd.set('lead_id', String(lead.id)); fd.set('consent_status', 'obtained'); fd.set('consent_method', 'verbal_on_record'); fd.set('source', 'call_recording');
  fd.set('audio', new Blob([crypto.randomBytes(4000)], { type: 'audio/mpeg' }), 'call.mp3');
  fd.set('transcript', [
    '[00:00] Rep (Priya Sharma): Hello, this call is recorded for quality purposes, is that okay?',
    '[00:05] Client (Test Customer): Yes fine.',
    '[00:09] Rep (Priya Sharma): How are you tracking leads and follow-ups today?',
    '[00:14] Client: Everything is in spreadsheets and we keep losing follow-ups. We need a CRM to track leads and follow-ups for our sales team.',
    '[00:30] Client: I am the director, I take the decision. We have allocated around ₹5 lakh budget for the CRM.',
    '[00:45] Client: We want to go live next month. This sounds good, exactly what we need.',
    '[00:55] Rep (Priya Sharma): Just to confirm, so the requirement is lead and follow-up tracking. Shall I schedule a demo on Thursday?',
    '[01:05] Client: Yes, please schedule the demo and send the proposal.',
  ].join('\n'));
  const r = await rep.post('/conversations', fd);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  convId = r.body.id;
  assert.ok(r.body.analysis.genuineOpportunity);
  assert.equal(r.body.analysis.budgetAmount, 500000);
  assert.ok(r.body.verification.score > 40, `score ${r.body.verification.score}`);
  assert.ok(r.body.verification.citations.length > 0);
});
await test('rep cannot play audio; manager can and access is logged', async () => {
  assert.equal((await rep.get(`/conversations/${convId}/audio`)).status, 403);
  const res = await fetch(`${BASE}/conversations/${convId}/audio`, { headers: { cookie: await cookieOf(mgr) } });
  assert.equal(res.status, 200);
  assert.equal((await res.arrayBuffer()).byteLength, 4000);
  const logs = (await auditor.get('/access-logs')).body;
  assert.ok(logs.some((l) => l.resource_id === convId && l.action === 'play_audio'));
});

console.log('Review workflow');
await test('decision requires a note', async () => {
  const item = (await mgr.get('/reviews?status=open')).body.find((r) => r.lead_id);
  assert.equal((await mgr.post(`/reviews/${item.id}/decision`, { decision: 'approve' })).status, 400);
});
await test('clarify → rep responds → manager approves', async () => {
  const me = (await rep.get('/auth/me')).body;
  const item = (await mgr.get('/reviews?status=open')).body.find((r) => r.subject_user_id === me.id && r.lead_id);
  assert.equal((await mgr.post(`/reviews/${item.id}/decision`, { decision: 'clarify', note: 'Please confirm the client contact.' })).status, 200);
  assert.equal((await rep.post(`/reviews/${item.id}/respond`, { response: 'Client confirmed by email.' })).status, 200);
  assert.equal((await mgr.post(`/reviews/${item.id}/decision`, { decision: 'approve', note: 'Email confirmation seen.' })).status, 200);
  assert.equal((await mgr.get(`/reviews/${item.id}`)).body.item.status, 'approved');
});
await test('escalated item can only be closed by auditor', async () => {
  const item = (await mgr.get('/reviews?status=pending')).body[0];
  await mgr.post(`/reviews/${item.id}/decision`, { decision: 'escalate', note: 'Need compliance view.' });
  assert.equal((await mgr.post(`/reviews/${item.id}/decision`, { decision: 'reject', note: 'x' })).status, 403);
  assert.equal((await auditor.post(`/reviews/${item.id}/decision`, { decision: 'reject', note: 'Evidence does not support report.' })).status, 200);
});

console.log('Integrations');
await test('signed telephony webhook ingests call and links to lead', async () => {
  const body = JSON.stringify({ provider_call_id: 'T-' + Date.now(), agent_email: 'priya.sharma@vistaar.example', customer_phone: '+91 98765 43210', started_at: new Date().toISOString(), duration_sec: 420, status: 'connected' });
  const sig = 'sha256=' + crypto.createHmac('sha256', process.env.TELEPHONY_WEBHOOK_SECRET ?? 'dev-telephony-secret').update(body).digest('hex');
  const r = await fetch(BASE + '/integrations/telephony/exotel/calls', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Signature': sig }, body });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.leadId, lead.id);
});
await test('unsigned webhook is rejected', async () => {
  const r = await fetch(BASE + '/integrations/telephony/exotel/calls', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Signature': 'sha256=00' }, body: '{}' });
  assert.equal(r.status, 401);
});

console.log('Dashboard, leaderboard, audit');
await test('dashboard returns KPIs and trend', async () => {
  const d = (await mgr.get('/dashboard?granularity=week')).body;
  assert.ok(d.kpis.calls > 0 && d.trend.length > 0 && d.perRep.length === 3);
});
await test('leaderboard does not use raw call volume', async () => {
  const l = (await mgr.get('/dashboard/leaderboard')).body;
  assert.ok(!('calls' in l.weights));
  assert.equal(Object.values(l.weights).reduce((a, b) => a + b, 0), 100);
});
await test('audit chain verifies', async () => assert.equal((await auditor.get('/audit/verify')).body.valid, true));

console.log('MFA');
await test('enable MFA and require code at login', async () => {
  const c = client();
  await c.login('neha.gupta@vistaar.example');
  const { secret } = (await c.post('/auth/mfa/setup')).body;
  assert.equal((await c.post('/auth/mfa/enable', { code: totp(secret) })).status, 200);
  const c2 = client();
  assert.equal((await c2.login('neha.gupta@vistaar.example')).body.mfaRequired, true);
  assert.equal((await c2.login('neha.gupta@vistaar.example', totp(secret))).status, 200);
  assert.equal((await c2.post('/auth/mfa/disable', { code: totp(secret) })).status, 200);
});

console.log(`\n${passed} tests passed`);

async function cookieOf(c) { // re-login to obtain a raw cookie for a binary fetch
  const r = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'rohan.mehta@vistaar.example', password: PW }) });
  return r.headers.get('set-cookie').split(';')[0];
}
function totp(secret) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0; const out = [];
  for (const ch of secret) { val = (val << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', Buffer.from(out)).update(ctr).digest(); const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
