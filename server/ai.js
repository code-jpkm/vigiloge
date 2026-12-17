// Optional AI, switched on with ANTHROPIC_API_KEY in .env (ANTHROPIC_MODEL to choose the model).
//  - compares the photos of the load taken at loading with those at unloading, and says what looks different
//  - answers questions in your own words from your own data
// A person always decides: the AI only adds a note, or an alert for someone to check. Nothing is sent to the AI
// unless the key is set.
import { env } from './env.js';

export const aiReady = () => !!env('ANTHROPIC_API_KEY');
const MODEL = () => env('ANTHROPIC_MODEL', 'claude-sonnet-5-5');

async function claude({ system, content, maxTokens = 900 }) {
  if (!aiReady()) throw new Error('AI is not switched on. Put ANTHROPIC_API_KEY in .env.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, system, messages: [{ role: 'user', content }] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `AI service answered ${r.status}`);
    return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
  } finally { clearTimeout(timer); }
}

const jsonOut = (text) => {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
};

/** before / after: [{ mime, data: Buffer, slot }]. Returns { verdict: SAME|CHANGED|UNSURE, confidence, findings[] }. */
export async function comparePhotos({ before, after, material, plate }) {
  const img = (p) => ({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data.toString('base64') } });
  const content = [
    { type: 'text', text: `Photos of truck ${plate} carrying ${material}, taken at LOADING:` },
    ...before.map(img),
    { type: 'text', text: 'Photos of the same truck taken at UNLOADING, before tipping:' },
    ...after.map(img),
    { type: 'text', text: 'Compare the load. Is the heap lower, flattened, dug into or reshaped? Is the material different in colour, size or wetness? Is the tarpaulin, the body or the truck itself different? Angles and light will differ; ignore that. Answer only with JSON: {"verdict":"SAME"|"CHANGED"|"UNSURE","confidence":0-1,"findings":["short plain sentences"]}' },
  ];
  const text = await claude({ system: 'You check trucks for material stolen on the way. You compare photos carefully and say only what you can see. You never guess a person\'s identity.', content, maxTokens: 600 });
  const out = jsonOut(text) || {};
  const verdict = ['SAME', 'CHANGED', 'UNSURE'].includes(out.verdict) ? out.verdict : 'UNSURE';
  return { verdict, confidence: Math.max(0, Math.min(1, Number(out.confidence) || 0)), findings: (Array.isArray(out.findings) ? out.findings : []).map(String).slice(0, 6) };
}

/** A question in the user's own words, answered only from the facts given. */
export async function askData(question, facts) {
  const text = await claude({
    system: 'You answer questions for the owner and control room of a company that moves coal and iron ore by truck. Use ONLY the facts given (JSON). If the facts do not hold the answer, say so plainly and say which screen of Vigilode would show it. Answer in short, plain English. Numbers exactly as given. Never invent trucks, people or numbers.',
    content: [{ type: 'text', text: `Facts as of ${new Date().toISOString()}:\n${JSON.stringify(facts).slice(0, 60000)}\n\nQuestion: ${String(question).slice(0, 500)}` }],
    maxTokens: 700,
  });
  return text;
}
