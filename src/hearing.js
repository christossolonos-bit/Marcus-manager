// Hearing: speech -> text for voice calls, with free models.
//  1. Nemotron Nano Omni on NVIDIA's free endpoint (it accepts audio; about a second per sentence)
//  2. Real Lyra's local "ears" (faster-whisper on the GPU), if it happens to be running
import { recordModel } from './usage.js';

const OMNI = () => process.env.HEARING_MODEL || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
const EARS = () => process.env.EARS_URL || 'http://127.0.0.1:8772/transcribe';
let omniRestUntil = 0;

/** 16-bit mono PCM -> WAV file bytes. */
function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
/** 48 kHz -> 16 kHz (averaging each 3 samples): a third of the size, plenty for speech. */
function to16k(pcm48) {
  const n = Math.floor(pcm48.length / 6), out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) out.writeInt16LE(Math.round((pcm48.readInt16LE(i * 6) + pcm48.readInt16LE(i * 6 + 2) + pcm48.readInt16LE(i * 6 + 4)) / 3), i * 2);
  return out;
}
/** How loud the clip is (0..1): very quiet clips are just noise. */
export function loudness(pcm) {
  let sum = 0; const n = pcm.length / 2;
  for (let i = 0; i < pcm.length; i += 2) { const v = pcm.readInt16LE(i) / 32768; sum += v * v; }
  return Math.sqrt(sum / Math.max(1, n));
}

// Speech models sometimes "hear" these in silence or noise.
const PHANTOM = /^(thank you\.?|thanks for watching!?|you|bye\.?|\.+|\[.*\]|\(.*\))$/i;
const clean = (t) => String(t || '').replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();

/** Turns 48 kHz mono 16-bit PCM into text. Returns '' when nothing clear was said. */
export async function hear(pcm48, { agentId } = {}) {
  if (Date.now() >= omniRestUntil && process.env.NVIDIA_API_KEY) {
    try {
      const res = await fetch(`${(process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${process.env.NVIDIA_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: OMNI(), max_tokens: 200, temperature: 0, chat_template_kwargs: { enable_thinking: false },
          messages: [{ role: 'user', content: [
            { type: 'input_audio', input_audio: { data: wav(to16k(pcm48), 16000).toString('base64'), format: 'wav' } },
            { type: 'text', text: 'Transcribe exactly what is said in this audio, in the language spoken. Reply with only the words. If nothing clear is said, reply with nothing.' },
          ] }],
        }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
      const j = await res.json();
      const text = clean(j.choices?.[0]?.message?.content);
      recordModel({ id: `nvidia:${OMNI()}`, agentId, ok: true, tokens: { prompt: j.usage?.prompt_tokens || 0, completion: j.usage?.completion_tokens || 0 } });
      return PHANTOM.test(text) ? '' : text;
    } catch (e) {
      recordModel({ id: `nvidia:${OMNI()}`, agentId, ok: false });
      omniRestUntil = Date.now() + 60000; // rest a minute, use the backup meanwhile
      console.warn('[hearing] Nano Omni failed:', e.message);
    }
  }
  try {
    const res = await fetch(EARS(), { method: 'POST', body: pcm48, headers: { 'Content-Type': 'application/octet-stream' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`ears ${res.status}`);
    const text = clean((await res.json()).text);
    return PHANTOM.test(text) ? '' : text;
  } catch {
    return '';
  }
}
