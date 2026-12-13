import type { Segment } from '../ai/types.js';

/**
 * Speech-to-text adapter boundary. A provider takes recorded audio and returns
 * diarised segments (speaker label + timestamps). Plug in your approved vendor
 * (e.g. an Indian-English-capable STT with diarisation) by implementing
 * `SttProvider` and registering it below; until then, uploads must include the
 * transcript exported by the meeting/telephony tool, and audio-only uploads stay
 * in transcript_status = 'pending'.
 */
export interface SttProvider {
  name: string;
  transcribe(audio: Buffer, mime: string, opts: { repName: string; language?: string }): Promise<Segment[]>;
}

const providers: Record<string, SttProvider> = {};

export function registerSttProvider(p: SttProvider) {
  providers[p.name] = p;
}

export function sttProvider(): SttProvider | null {
  const name = process.env.STT_PROVIDER;
  return name ? providers[name] ?? null : null;
}
