// Clara Content Engine for Tempsens: server-side AI call.
// The Anthropic key lives only in the Vercel environment variable ANTHROPIC_API_KEY.
// It is never sent to the browser, never logged, and never returned in a response.

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const MAX_PROMPT = 60000;          // characters (rules + task + raw text)
const MAX_TOKENS = 8000;           // longest answer: a full application note as JSON
const PER_IP_PER_HOUR = 40;        // simple abuse guard per server instance

// Only the engine's own three prompts are accepted, so the link cannot be used as a free chatbot.
const PREFIX = 'You are the content engine for Tempsens Instruments, a maker of temperature sensors, heaters and cables.\n';
const TASKS = ['\n\nTASK: Plan exactly 3 content briefs', '\n\nTASK: Write the final copy for this brief.'];

const hits = new Map();
function limited(ip) {
  const now = Date.now(), hour = 3600e3;
  const list = (hits.get(ip) || []).filter(t => now - t < hour);
  list.push(now); hits.set(ip, list);
  return list.length > PER_IP_PER_HOUR;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  // Same-site calls only: block other websites from using this backend from their pages.
  const origin = req.headers.origin || '';
  const host = req.headers.host || '';
  if (origin && !origin.endsWith('//' + host)) return res.status(403).json({ error: 'Not allowed.' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return res.status(429).json({ error: 'Too many requests. Try again in a while.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const prompt = body && typeof body.prompt === 'string' ? body.prompt : '';
  if (!prompt.startsWith(PREFIX) || !TASKS.some(t => prompt.includes(t))) return res.status(400).json({ error: 'Not an engine request.' });
  if (prompt.length > MAX_PROMPT) return res.status(413).json({ error: 'The raw text is too long for this demo. Use up to about 6,000 words.' });

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(500).json({ error: 'The AI key is not set up yet.' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, temperature: 0.4, messages: [{ role: 'user', content: prompt }] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      // log only the status and error type, never the key or the request headers
      console.error('anthropic', r.status, j && j.error && j.error.type);
      return res.status(r.status === 429 ? 429 : 502).json({ error: 'The AI did not answer. Try again.' });
    }
    const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    return res.status(200).json({ text });
  } catch (e) {
    console.error('fetch failed');
    return res.status(502).json({ error: 'The AI did not answer. Try again.' });
  }
};
