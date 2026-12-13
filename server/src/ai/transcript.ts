import type { Segment } from './types.js';

/**
 * Parses transcripts in the common export formats produced by meeting tools and
 * speech-to-text providers:
 *   [00:01:23] Rep (Priya): We can do that.
 *   00:12 Client: Sounds good
 *   Rep: Hello            (no timestamps -> estimated from word count)
 * Also accepts WebVTT cues with "<v Speaker>" voice tags.
 *
 * Speaker -> role resolution: explicit "Rep"/"Client"/"Customer"/"Agent" labels,
 * otherwise the rep's name (case-insensitive) marks the rep; everybody else is the client.
 */
export function parseTranscript(raw: string, repName?: string): Segment[] {
  const text = raw.replace(/\r/g, '');
  const lines = text.includes('WEBVTT') ? vttToLines(text) : text.split('\n');
  const segs: Segment[] = [];
  let clock = 0;
  const repFirst = (repName ?? '').split(' ')[0]?.toLowerCase();

  for (const line0 of lines) {
    const line = line0.trim();
    if (!line) continue;
    const m = line.match(/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s*[-–]?\s*([^:]{1,40}):\s*(.+)$/) ?? line.match(/^()([^:]{1,40}):\s*(.+)$/);
    if (!m) {
      if (segs.length) segs[segs.length - 1].text += ' ' + line; // continuation line
      continue;
    }
    const [, ts, speakerRaw, body] = m;
    const start = ts ? toSec(ts) : clock;
    const speaker = speakerRaw.trim();
    const sl = speaker.toLowerCase();
    let role: Segment['speaker_role'] = 'unknown';
    if (/\b(rep|agent|sales|executive|salesperson|me)\b/.test(sl) || (repFirst && sl.includes(repFirst))) role = 'rep';
    else if (/\b(client|customer|prospect|caller|buyer)\b/.test(sl)) role = 'client';
    const nameInParens = speaker.match(/\(([^)]+)\)/)?.[1];
    const words = body.split(/\s+/).length;
    clock = start + Math.max(2, Math.round(words / 2.5)); // ~150 wpm
    if (segs.length && segs[segs.length - 1].end_sec == null) segs[segs.length - 1].end_sec = start;
    segs.push({ seq: segs.length + 1, speaker_role: role, speaker_name: nameInParens ?? speaker, start_sec: start, end_sec: null, text: body.trim() });
  }
  if (segs.length) segs[segs.length - 1].end_sec = clock;
  // Unlabelled speakers: the first unknown speaker who isn't the rep is the client.
  for (const s of segs) if (s.speaker_role === 'unknown') s.speaker_role = 'client';
  return segs;
}

function toSec(ts: string) {
  return ts.split(':').map(Number).reduce((acc, n) => acc * 60 + n, 0);
}

function vttToLines(vtt: string): string[] {
  const out: string[] = [];
  const blocks = vtt.split(/\n\n+/);
  for (const b of blocks) {
    const time = b.match(/(\d{2}:\d{2}(?::\d{2})?)\.\d{3}\s+-->/);
    const voice = b.match(/<v\s+([^>]+)>([\s\S]*?)(?:<\/v>|$)/);
    if (time && voice) out.push(`[${time[1]}] ${voice[1].trim()}: ${voice[2].replace(/\n/g, ' ').trim()}`);
  }
  return out;
}

export const fmtTs = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
