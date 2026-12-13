/**
 * Seeds a realistic demo organisation. Usage:  npm run seed            (only if empty)
 *                                              npm run seed -- --reset (wipe & reseed)
 * All people and companies are fictional.
 */
import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { Db } from './db.js';
import { AlertService, AuditService, ScopeService, normEmail, normPhone } from './common/services.js';
import { AiService, DEFAULT_SETTINGS, SettingsService } from './ai/ai.service.js';
import { AnomalyService } from './anomalies/anomaly.service.js';
import { hashPassword } from './auth/crypto.js';
import { parseTranscript } from './ai/transcript.js';

const reset = process.argv.includes('--reset');
if (reset && !config.databaseUrl) fs.rmSync(path.join(config.dataDir, 'pglite'), { recursive: true, force: true });

const db = new Db();
if (reset && config.databaseUrl) {
  await db.init();
  await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  (db as any).ready = null;
}
await db.init();
if (!reset && (await db.one<{ n: number }>('SELECT count(*)::int AS n FROM users'))!.n > 0) {
  console.log('Database already seeded. Use `npm run seed -- --reset` to start over.');
  process.exit(0);
}

const scope = new ScopeService(db), audit = new AuditService(db), alerts = new AlertService(db), settings = new SettingsService(db);
const ai = new AiService(db, settings, alerts, audit, scope);
const anomalies = new AnomalyService(db, alerts, scope, audit);

// ---------- deterministic randomness ----------
let seed = 20261213;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const DAY = 86400e3;
const now = Date.now();
const at = (daysAgo: number, hour = int(10, 18), min = int(0, 59)) => {
  const d = new Date(now - daysAgo * DAY); d.setHours(hour, min, 0, 0); return d;
};

const PASSWORD = process.env.SEED_PASSWORD || 'Demo@12345';
const pw = hashPassword(PASSWORD);

const org = await db.one<{ id: number }>(`INSERT INTO organizations(name, settings) VALUES ($1,$2) RETURNING id`, ['Vistaar Business Solutions Pvt Ltd', JSON.stringify(DEFAULT_SETTINGS)]);
const O = org!.id;
const mkUser = async (name: string, email: string, role: string, teamId: number | null, phone: string | null) =>
  (await db.one<{ id: number }>(
    `INSERT INTO users(org_id, team_id, name, email, phone, role, password_hash, monitoring_ack_at, last_login_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now() - interval '60 days', now() - interval '1 day') RETURNING id`,
    [O, teamId, name, email, phone, role, pw]))!.id;

const admin = await mkUser('Kavita Menon', 'admin@vistaar.example', 'super_admin', null, null);
const auditor = await mkUser('Sunita Rao', 'auditor@vistaar.example', 'auditor', null, null);

const TEAMS = [
  { name: 'North – Delhi NCR', region: 'North', manager: ['Rohan Mehta', 'rohan.mehta'], reps: [['Priya Sharma', 'priya.sharma'], ['Amit Verma', 'amit.verma'], ['Neha Gupta', 'neha.gupta']] },
  { name: 'West – Mumbai & Pune', region: 'West', manager: ['Anjali Deshpande', 'anjali.deshpande'], reps: [['Rahul Patil', 'rahul.patil'], ['Sneha Kulkarni', 'sneha.kulkarni'], ['Vikram Joshi', 'vikram.joshi']] },
  { name: 'South – Bengaluru & Chennai', region: 'South', manager: ['Karthik Iyer', 'karthik.iyer'], reps: [['Divya Nair', 'divya.nair'], ['Arjun Reddy', 'arjun.reddy'], ['Meera Krishnan', 'meera.krishnan']] },
];

interface Rep { id: number; name: string; persona: string }
const reps: Rep[] = [];
const managers: Record<number, number> = {};
let phoneSeq = 9810000100;
for (const t of TEAMS) {
  const team = await db.one<{ id: number }>('INSERT INTO teams(org_id, name, region) VALUES ($1,$2,$3) RETURNING id', [O, t.name, t.region]);
  const mgr = await mkUser(t.manager[0], `${t.manager[1]}@vistaar.example`, 'sales_manager', team!.id, String(phoneSeq++));
  await db.query('UPDATE teams SET manager_id = $1 WHERE id = $2', [mgr, team!.id]);
  for (const [name, handle] of t.reps) {
    const id = await mkUser(name, `${handle}@vistaar.example`, 'sales_rep', team!.id, String(phoneSeq++));
    managers[id] = mgr;
    const persona = name === 'Priya Sharma' || name === 'Divya Nair' ? 'star' : name === 'Vikram Joshi' ? 'inflator' : name === 'Arjun Reddy' ? 'optimist' : 'steady';
    reps.push({ id, name, persona });
  }
}

// ---------- customers & conversation material ----------
const FIRST = ['Rajesh', 'Sanjay', 'Pooja', 'Ankit', 'Deepa', 'Manoj', 'Ritu', 'Suresh', 'Nikhil', 'Swati', 'Harish', 'Lakshmi', 'Gaurav', 'Farah', 'Imran', 'Rekha', 'Vivek', 'Shalini', 'Arvind', 'Nisha', 'Tarun', 'Bhavna', 'Kiran', 'Prakash', 'Ayesha', 'Mohit', 'Jyoti', 'Sameer', 'Uma', 'Rakesh'];
const LAST = ['Agarwal', 'Bansal', 'Chopra', 'Desai', 'Fernandes', 'Ghosh', 'Hegde', 'Jain', 'Kapoor', 'Malhotra', 'Naidu', 'Pillai', 'Qureshi', 'Rao', 'Saxena', 'Thakur', 'Venkatesh', 'Wadhwa', 'Bhatt', 'Sinha'];
const CO_A = ['Shree', 'Apex', 'Sunrise', 'Indus', 'Ganga', 'Coastal', 'Deccan', 'Prime', 'Vardhman', 'Silverline', 'Orbit', 'Lotus', 'Kaveri', 'Pinnacle', 'Nexa', 'Trident', 'Saffron', 'Everest'];
const CO_B = ['Logistics', 'Pharma', 'Textiles', 'Auto Components', 'Foods', 'Hospitals', 'Infra', 'Retail', 'Polymers', 'Engineering', 'Fintech', 'Exports', 'Packaging', 'Electricals', 'Steel'];
const CO_C = ['Pvt Ltd', 'Ltd', 'LLP', 'Industries', 'Pvt Ltd'];
const SOURCES = DEFAULT_SETTINGS.leadSources;

const PRODUCTS: Record<string, { req: string; pain: string; rep: string; value: [number, number]; probe: string }> = {
  'CRM Suite': { req: 'we need a CRM to track leads and follow-ups for our 40 member sales team', pain: 'right now everything is in spreadsheets and we keep losing follow-ups', rep: 'our CRM Suite gives you pipeline tracking, reminders and WhatsApp integration', value: [300000, 1800000], probe: 'How are you tracking your leads and follow-ups today?' },
  'ERP Cloud': { req: 'we need an ERP that handles inventory and GST invoicing across our three warehouses', pain: 'every month there is a stock mismatch and invoicing takes too long', rep: 'ERP Cloud handles multi-warehouse inventory with e-invoicing and GST returns built in', value: [800000, 4500000], probe: 'What does your current inventory and billing process look like?' },
  'HR & Payroll': { req: 'we need payroll automation for about 250 employees with PF and ESI compliance', pain: 'our HR team does payroll manually and there are errors every cycle', rep: 'HR & Payroll automates salary, PF, ESI and professional tax with an employee self-service app', value: [200000, 1200000], probe: 'How many employees are on payroll and how do you process it today?' },
  'Cloud Backup': { req: 'we need daily backup of our file servers, around 8 TB, with 90 day retention', pain: 'we had downtime last quarter and could not restore files quickly', rep: 'Cloud Backup gives encrypted daily snapshots with India data residency and one-click restore', value: [150000, 900000], probe: 'What happens today if a server fails, how do you restore data?' },
  'Cybersecurity Audit': { req: 'we need a VAPT audit of our web apps before the compliance review', pain: 'our auditors flagged security gaps and we are worried about a breach', rep: 'our Cybersecurity Audit covers VAPT, a remediation plan and a re-test within 30 days', value: [250000, 1500000], probe: 'What triggered the audit requirement, is there a compliance deadline?' },
};
const TIMELINES = ['by end of this quarter', 'next month', 'within 6 weeks', 'before the financial year closes in March', 'by Diwali'];
const COMPETITORS = ['Zoho', 'Salesforce', 'Tally', 'SAP', 'Keka', 'Acronis', 'Freshworks'];
const lakh = (v: number) => `${(v / 1e5).toFixed(v % 1e5 ? 1 : 0)} lakh`;

function clientTranscript(kind: string, rep: string, client: string, company: string, product: string, budget: number) {
  const p = PRODUCTS[product];
  const t = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const lines: [string, string][] = [];
  const R = (x: string) => lines.push([`Rep (${rep})`, x]);
  const C = (x: string) => lines.push([`Client (${client})`, x]);
  R(`Good afternoon ${client.split(' ')[0]} ji, this is ${rep.split(' ')[0]} from Vistaar Business Solutions. This call is being recorded for quality and training purposes, is that okay with you?`);
  C('Yes, that is fine, go ahead.');
  if (kind === 'strong') {
    R(`Thank you. You had enquired about our ${product}. ${p.probe}`);
    C(`Yes. Honestly ${p.pain}. So ${p.req}.`);
    R('Understood. Who else would be involved in evaluating this?');
    C(pick([`I am the director, so I take the decision, but my finance head will review the pricing.`, `I am the owner, I approve such purchases myself.`, `I will need to check with my CFO for final sign-off, but I am leading the evaluation.`]));
    R('And do you have a budget range in mind for this?');
    C(`We have allocated around ₹${lakh(budget)} for this in the current budget.`);
    R(`That works. ${p.rep}. ${pick(['We currently support over 300 companies in your sector.', 'Most clients go live within four weeks.'])}`);
    C(pick([`We had looked at ${pick(COMPETITORS)} also, but it felt too complex for our team.`, 'This sounds good, it is exactly what we need.', 'Interested. What about training for our staff?']));
    R('Training and onboarding are included. So you need the solution live soon, what is your timeline?');
    C(`We want to go live ${pick(TIMELINES)}.`);
    R(`Just to confirm, so the requirement is: ${p.req.replace('we need ', '')}. Shall I schedule a demo with your team on Thursday and send the proposal after that?`);
    C(`Yes, please schedule the demo on Thursday and send the proposal. Let's proceed.`);
    R('Perfect, I will send the calendar invite today. Thank you!');
  } else if (kind === 'moderate') {
    R(`Thanks. I am calling regarding ${product}. ${p.probe}`);
    C(`We are looking for something like this, ${p.pain}.`);
    R('Could you tell me a bit about the scale, how many users or sites?');
    C(`${p.req.charAt(0).toUpperCase() + p.req.slice(1)}. But it is too expensive if it is like the big brands.`);
    R(`I understand, we also offer flexible monthly pricing. ${p.rep}.`);
    C('Okay, not sure about the budget yet, I need to discuss with my management.');
    R('No problem. Can I call you back next week after you discuss internally?');
    C('Yes, call me next week.');
  } else if (kind === 'negative') {
    R(`I am calling about our ${product}. Would you have a few minutes?`);
    C('What is this regarding?');
    R(`${p.rep}. Many companies like ${company} use it.`);
    C(pick(['We are not interested right now, we already have a system in place.', 'Sorry, we have no budget for this, and we are not looking for any new software this year.', 'Not interested. Please do not call again.']));
    R('Understood. May I share a brochure on email in case it is useful later?');
    C('You can send it, but honestly there is no requirement at our end.');
    R('Okay, thank you for your time.');
  }
  let s = 0;
  return lines.map(([who, text]) => { const out = `[${t(s)}] ${who}: ${text}`; s += Math.max(4, Math.round(text.split(' ').length / 2.3)); return out; }).join('\n');
}

// ---------- leads ----------
let code = 1000;
const usedContacts: { phone: string; email: string; name: string; company: string }[] = [];

async function createLead(rep: Rep, o: { daysAgo: number; scenario: string; status?: string; dupeOf?: (typeof usedContacts)[number] }) {
  const product = pick(Object.keys(PRODUCTS));
  const p = PRODUCTS[product];
  const name = o.dupeOf?.name ?? `${pick(FIRST)} ${pick(LAST)}`;
  const company = o.dupeOf?.company ?? `${pick(CO_A)} ${pick(CO_B)} ${pick(CO_C)}`;
  const phone = o.dupeOf?.phone ?? `+91 ${pick(['98', '99', '97', '96', '88', '70', '81'])}${int(100, 999)} ${int(10000, 99999)}`;
  const domain = company.toLowerCase().replace(/ (pvt ltd|ltd|llp|industries)$/, '').replace(/[^a-z]+/g, '') + '.in';
  const email = o.dupeOf?.email ?? (rnd() < 0.8 ? `${name.split(' ')[0].toLowerCase()}@${domain}` : `${name.replace(' ', '.').toLowerCase()}@gmail.com`);
  const value = Math.round(int(p.value[0], p.value[1]) / 10000) * 10000;
  const created = at(o.daysAgo);
  const status = o.status ?? 'new';
  const sc = o.scenario;
  const requirements = sc === 'no_evidence' && rnd() < 0.5 ? null : sc === 'negative' ? p.req.replace('we need', 'Needs') : p.req.charAt(0).toUpperCase() + p.req.slice(1);
  const closure = new Date(created.getTime() + int(20, 90) * DAY).toISOString().slice(0, 10);
  const lead = (await db.one(
    `INSERT INTO leads(code, org_id, customer_name, company, contact_number, contact_norm, email, email_norm, lead_source, assigned_to, created_by, product_interest,
                       requirements, budget, deal_value, expected_closure_date, status, created_at, updated_at, qualified_at, next_follow_up_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15,$16,$17,$17,$18,$19) RETURNING *`,
    [`LD-${++code}`, O, name, sc === 'no_evidence' && rnd() < 0.3 ? null : company, phone, normPhone(phone), email, normEmail(email), pick(SOURCES), rep.id, product,
      requirements, ['strong', 'negative'].includes(sc) ? value : sc === 'moderate' && rnd() < 0.5 ? value : null, value, closure, status, created,
      ['qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won'].includes(status) ? new Date(created.getTime() + 2 * DAY) : null,
      ['won', 'lost'].includes(status) ? null : new Date(now + int(-4, 10) * DAY).toISOString().slice(0, 10)]))!;
  await db.query(`INSERT INTO lead_changes(lead_id, user_id, field, new_value, changed_at) VALUES ($1,$2,'created',$3,$4)`, [lead.id, rep.id, lead.code, created]);
  if (status !== 'new') await db.query(`INSERT INTO lead_changes(lead_id, user_id, field, old_value, new_value, changed_at) VALUES ($1,$2,'status','new',$3,$4)`, [lead.id, rep.id, status, new Date(created.getTime() + DAY)]);
  if (!o.dupeOf) usedContacts.push({ phone, email, name, company });

  // calls
  const callAt = (offsetDays: number) => new Date(Math.min(now - 3600e3, created.getTime() + offsetDays * DAY + int(-3, 3) * 3600e3));
  const mkCall = async (when: Date, status: string, dur: number) =>
    (await db.one(`INSERT INTO calls(org_id, user_id, lead_id, direction, phone_number, phone_norm, started_at, duration_sec, status, source, provider, provider_call_id)
                   VALUES ($1,$2,$3,'outbound',$4,$5,$6,$7,$8,'telephony','exotel',$9) RETURNING id`,
      [O, rep.id, lead.id, phone, normPhone(phone), when, status === 'connected' ? dur : 0, status, `EX-${lead.id}-${when.getTime()}`]))!.id;

  let mainCall: number | null = null;
  if (sc === 'strong') {
    if (rnd() < 0.5) await mkCall(callAt(-0.2), 'unanswered', 0);
    mainCall = await mkCall(callAt(0), 'connected', int(420, 1100));
    if (status !== 'contacted') await mkCall(callAt(int(3, 8)), 'connected', int(200, 700));
  } else if (sc === 'moderate') {
    mainCall = await mkCall(callAt(0), 'connected', int(150, 400));
    if (rnd() < 0.5) await mkCall(callAt(4), pick(['unanswered', 'busy', 'connected']), int(60, 200));
  } else if (sc === 'weak') {
    await mkCall(callAt(0), 'connected', int(35, 110));
    if (rnd() < 0.5) await mkCall(callAt(2), 'unanswered', 0);
  } else if (sc === 'negative') {
    mainCall = await mkCall(callAt(0), 'connected', int(70, 160));
  } else if (sc === 'no_evidence') {
    if (rnd() < 0.4) await mkCall(callAt(0), 'unanswered', 0);
  }

  // conversation transcript (consented recording on telephony)
  if (mainCall && sc !== 'weak' && (sc !== 'moderate' || rnd() < 0.75)) {
    const kind = sc === 'negative' ? 'negative' : sc;
    const text = clientTranscript(kind, rep.name, name, company, product, lead.budget ?? value);
    const segs = parseTranscript(text, rep.name);
    const conv = await db.one<{ id: number }>(
      `INSERT INTO conversations(org_id, user_id, lead_id, call_id, source, occurred_at, duration_sec, consent_status, consent_method, consent_at, retention_until, transcript_status)
       VALUES ($1,$2,$3,$4,'call_recording',$5,$6,'obtained','ivr_announcement',$5, ($5::timestamptz)::date + 180, 'completed') RETURNING id`,
      [O, rep.id, lead.id, mainCall, callAt(0), segs[segs.length - 1].end_sec]);
    for (const s of segs) await db.query(`INSERT INTO transcript_segments(conversation_id, seq, speaker_role, speaker_name, start_sec, end_sec, text) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [conv!.id, s.seq, s.speaker_role, s.speaker_name, s.start_sec, s.end_sec, s.text]);
  }

  // meetings
  const advanced = ['meeting_scheduled', 'proposal', 'negotiation', 'won'].includes(status);
  if (advanced || (sc === 'inflated_meeting')) {
    const mAt = new Date(Math.min(created.getTime() + int(3, 9) * DAY, now + 2 * DAY));
    const future = mAt.getTime() > now;
    const conducted = !future && status !== 'meeting_scheduled' || (sc === 'inflated_meeting');
    const confirmed = conducted && sc !== 'inflated_meeting' && rnd() < 0.85;
    const m = await db.one<{ id: number }>(
      `INSERT INTO meetings(org_id, user_id, lead_id, title, mode, scheduled_at, status, client_confirmed, confirmation_method, location)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [O, rep.id, lead.id, `${product} demo – ${company}`, pick(['in_person', 'video', 'video']), mAt, conducted ? 'conducted' : 'scheduled', confirmed,
        confirmed ? pick(['calendar_accept', 'email_reply']) : null, null]);
    if (conducted && sc !== 'inflated_meeting' && rnd() < 0.5) await db.query(`INSERT INTO check_ins(org_id, user_id, lead_id, meeting_id, place, checked_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [O, rep.id, lead.id, m!.id, `${company} office`, mAt]);
  }

  // follow-ups
  if (!['won', 'lost'].includes(status)) {
    const due = new Date(now + int(-6, 7) * DAY);
    const done = due.getTime() < now && rnd() < (rep.persona === 'inflator' ? 0.3 : rep.persona === 'star' ? 0.95 : 0.75);
    await db.query(`INSERT INTO follow_ups(org_id, lead_id, user_id, type, due_at, completed_at, outcome) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [O, lead.id, rep.id, pick(['call', 'email', 'whatsapp']), due, done ? due : null, done ? 'Spoke to client, next step agreed' : null]);
  }
  for (let i = 0; i < int(0, 2); i++) {
    const due = at(int(8, 60));
    await db.query(`INSERT INTO follow_ups(org_id, lead_id, user_id, type, due_at, completed_at, outcome) VALUES ($1,$2,$3,'call',$4,$5,'Completed')`,
      [O, lead.id, rep.id, due, rnd() < (rep.persona === 'inflator' ? 0.5 : 0.9) ? due : null]);
  }

  if (status === 'won') {
    const closed = new Date(Math.min(now - DAY, created.getTime() + int(12, 35) * DAY));
    await db.query(`UPDATE leads SET revenue = $1, closed_at = $2 WHERE id = $3`, [Math.round(value * (0.85 + rnd() * 0.15) / 1000) * 1000, closed, lead.id]);
  }
  if (status === 'lost') await db.query(`UPDATE leads SET lost_reason = $1, closed_at = $2 WHERE id = $3`, [pick(['Chose competitor', 'Budget not approved', 'Project postponed']), new Date(created.getTime() + 15 * DAY), lead.id]);
  return lead;
}

const STATUS_BY_SCENARIO: Record<string, string[]> = {
  strong: ['qualified', 'meeting_scheduled', 'proposal', 'negotiation', 'won', 'won', 'proposal'],
  moderate: ['contacted', 'qualified', 'contacted', 'lost'],
  weak: ['contacted', 'new', 'contacted'],
  negative: ['qualified', 'contacted', 'meeting_scheduled'],
  no_evidence: ['new', 'contacted', 'qualified'],
};
const MIX: Record<string, [string, number][]> = {
  star: [['strong', 0.6], ['moderate', 0.3], ['weak', 0.1]],
  steady: [['strong', 0.35], ['moderate', 0.35], ['weak', 0.2], ['no_evidence', 0.1]],
  optimist: [['strong', 0.25], ['moderate', 0.25], ['negative', 0.35], ['weak', 0.15]],
  inflator: [['strong', 0.15], ['moderate', 0.2], ['no_evidence', 0.5], ['weak', 0.15]],
};
const draw = (persona: string) => { let r = rnd(); for (const [s, p] of MIX[persona]) { if ((r -= p) <= 0) return s; } return MIX[persona][0][0]; };

console.log('Seeding leads, calls, meetings and transcripts…');
const allLeads: any[] = [];
for (const rep of reps) {
  const n = rep.persona === 'star' ? 16 : rep.persona === 'inflator' ? 14 : 12;
  for (let i = 0; i < n; i++) {
    const sc = draw(rep.persona);
    const daysAgo = int(8, 85);
    allLeads.push(await createLead(rep, { daysAgo, scenario: sc, status: pick(STATUS_BY_SCENARIO[sc]) }));
  }
}
// Recent genuine activity (last 7 days) for every rep
for (const rep of reps) for (let i = 0; i < (rep.persona === 'star' ? 3 : 2); i++) allLeads.push(await createLead(rep, { daysAgo: int(1, 6), scenario: pick(['strong', 'moderate']), status: pick(['contacted', 'qualified']) }));

// Patterns worth reviewing
const vikram = reps.find((r) => r.persona === 'inflator')!;
const arjun = reps.find((r) => r.persona === 'optimist')!;
for (let i = 0; i < 7; i++) allLeads.push(await createLead(vikram, { daysAgo: 2, scenario: 'no_evidence', status: pick(['new', 'contacted', 'qualified']) }));   // spike, no interactions
allLeads.push(await createLead(vikram, { daysAgo: 4, scenario: 'no_evidence', dupeOf: usedContacts[usedContacts.length - 3] }));                               // resubmitted customer
allLeads.push(await createLead(vikram, { daysAgo: 3, scenario: 'inflated_meeting', status: 'meeting_scheduled' }));                                             // meeting without corroboration
allLeads.push(await createLead(vikram, { daysAgo: 5, scenario: 'inflated_meeting', status: 'meeting_scheduled' }));
const other = reps.find((r) => r.name === 'Amit Verma')!;
allLeads.push(await createLead(other, { daysAgo: 1, scenario: 'weak', dupeOf: usedContacts[5] }));                                                               // cross-rep duplicate
for (let i = 0; i < 2; i++) allLeads.push(await createLead(arjun, { daysAgo: int(1, 6), scenario: 'negative', status: 'qualified' }));

// Daily reports (last 10 working days)
for (const rep of reps) {
  for (let d = 1; d <= 12; d++) {
    const day = new Date(now - d * DAY);
    if (day.getDay() === 0) continue;
    const date = day.toISOString().slice(0, 10);
    const logged = (await db.one<{ c: number; m: number; l: number }>(
      `SELECT (SELECT count(*)::int FROM calls WHERE user_id = $1 AND started_at::date = $2) AS c,
              (SELECT count(*)::int FROM meetings WHERE user_id = $1 AND status = 'conducted' AND scheduled_at::date = $2) AS m,
              (SELECT count(*)::int FROM leads WHERE assigned_to = $1 AND created_at::date = $2) AS l`, [rep.id, date]))!;
    const inflate = rep.persona === 'inflator' && d % 3 === 0;
    await db.query(`INSERT INTO daily_reports(org_id, user_id, report_date, calls_claimed, meetings_claimed, leads_claimed, summary, submitted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [O, rep.id, date, inflate ? logged.c + int(12, 20) : logged.c + int(0, 1), inflate ? logged.m + 3 : logged.m, logged.l, inflate ? 'Very productive day, many client meetings in Andheri and BKC.' : pick(['Follow-ups and demos as planned.', 'Prospecting calls and one demo.', 'Worked on proposals and follow-ups.']), new Date(day.getTime() + 19 * 3600e3)]);
  }
}

// Extra prospecting calls (not tied to leads) for call-volume realism
for (const rep of reps) {
  const n = rep.persona === 'inflator' ? 25 : int(40, 70);
  for (let i = 0; i < n; i++) {
    const st = pick(['connected', 'unanswered', 'unanswered', 'busy', 'connected']);
    const ph = `+91 9${int(100000000, 999999999)}`;
    await db.query(`INSERT INTO calls(org_id, user_id, direction, phone_number, phone_norm, started_at, duration_sec, status, source, provider, provider_call_id) VALUES ($1,$2,'outbound',$3,$4,$5,$6,$7,'telephony','exotel',$8)`,
      [O, rep.id, ph, normPhone(ph), at(int(0, 60)), st === 'connected' ? int(30, 300) : 0, st, `EX-P-${rep.id}-${i}`]);
  }
}

console.log(`Verifying ${allLeads.length} leads…`);
for (const l of allLeads) await ai.verify(l.id, null);

// Some manager decisions so the review trail has history
const items = await db.query(`SELECT r.id, r.lead_id, r.subject_user_id, l.verification_class FROM review_items r JOIN leads l ON l.id = r.lead_id WHERE r.status = 'pending' ORDER BY r.id`);
let k = 0;
for (const it of items) {
  if (k++ % 3 !== 0) continue;
  const mgr = managers[it.subject_user_id];
  const decision = it.verification_class === 'Potentially Misreported Lead' ? 'rejected' : it.verification_class === 'Duplicate Lead' ? 'rejected' : 'approved';
  const note = decision === 'approved' ? 'Spoke to the client directly; requirement confirmed.' : 'Conversation does not support the submitted details. Discussed with the salesperson.';
  await db.query(`UPDATE review_items SET status = $1, decided_at = now() - interval '2 days', decided_by = $2 WHERE id = $3`, [decision, mgr, it.id]);
  await db.query(`INSERT INTO review_notes(review_item_id, user_id, decision, note, created_at) VALUES ($1,$2,$3,$4, now() - interval '2 days')`, [it.id, mgr, decision, note]);
  await db.query(`UPDATE leads SET review_status = $1 WHERE id = $2`, [decision, it.lead_id]);
  await audit.log(O, mgr, decision === 'approved' ? 'review.approve' : 'review.reject', 'review_item', it.id, { lead_id: it.lead_id, note });
}

console.log('Running anomaly detection…');
const res = await anomalies.runAll(O);
await audit.log(O, admin, 'seed.completed', 'organization', O, { leads: allLeads.length, anomalies: res.created });
void auditor;

console.log(`\nSeed complete: ${reps.length} reps, ${allLeads.length} leads, ${res.created} anomalies.`);
console.log(`\nDemo logins (password for all: ${process.env.SEED_PASSWORD ? "the SEED_PASSWORD value" : PASSWORD})`);
console.log('  Super Admin   admin@vistaar.example');
console.log('  Auditor       auditor@vistaar.example');
console.log('  Sales Manager rohan.mehta@vistaar.example | anjali.deshpande@vistaar.example | karthik.iyer@vistaar.example');
console.log('  Sales Rep     priya.sharma@vistaar.example | vikram.joshi@vistaar.example | arjun.reddy@vistaar.example …');
await db.onModuleDestroy();
