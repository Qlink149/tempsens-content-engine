// Clara Content Engine for Tempsens: server-side AI call.
// The Anthropic key lives only in the Vercel environment variable ANTHROPIC_API_KEY.
// It is never sent to the browser, never logged, and never returned in a response.

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const FALLBACK_MODELS = ['claude-sonnet-5-5', 'claude-sonnet-5', 'claude-sonnet-4-5'];
const MAX_PROMPT = 60000;          // characters (rules + task + raw text)
const MAX_TOKENS = 16000;          // room for a full application note as JSON, so answers are never cut off
const PER_IP_PER_HOUR = 150;       // abuse guard per server instance, generous for live demos
const DEADLINE_MS = 280000;        // stay inside the 300 s function limit

// Only the engine's own prompts are accepted, so the link cannot be used as a free chatbot.
const PREFIX = 'You are the content engine for Tempsens Instruments, a maker of temperature sensors, heaters and cables.\n';
const TASKS = ['\n\nTASK: Plan exactly 3 content briefs', '\n\nTASK: Write the final copy for this brief.'];

const hits = new Map();
function limited(ip) {
  const now = Date.now(), hour = 3600e3;
  const list = (hits.get(ip) || []).filter(t => now - t < hour);
  list.push(now); hits.set(ip, list);
  return list.length > PER_IP_PER_HOUR;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Pull the JSON out of the model's answer (it may wrap it in a code fence or a sentence).
function parseJson(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = t.indexOf('{'), b = t.indexOf('[');
  const start = a < 0 ? b : b < 0 ? a : Math.min(a, b);
  if (start < 0) throw new Error('no json');
  const end = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  t = t.slice(start, end + 1);
  try { return JSON.parse(t); } catch (e) {
    // common small slips: trailing commas, smart quotes around keys
    return JSON.parse(t.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"'));
  }
}

async function callClaude(key, model, prompt, withTemp) {
  const payload = { model, max_tokens: MAX_TOKENS, messages: [{ role: 'user', content: prompt }] };
  if (withTemp) payload.temperature = 0.4;
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(payload),
  });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  // Same-site calls only: other websites cannot use this backend from their pages.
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

  const started = Date.now();
  const models = [...new Set([MODEL, ...FALLBACK_MODELS])];
  let m = 0, withTemp = false, tries = 0, lastErr = 'The AI did not answer. Try again.';

  while (tries < 6 && Date.now() - started < DEADLINE_MS) {
    tries++;
    let r, j;
    try { ({ r, j } = await callClaude(key, models[m], prompt, withTemp)); }
    catch (e) { console.error('fetch failed, retrying'); await sleep(1500 * tries); continue; }

    if (r.ok) {
      const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      const u = j.usage || {};
      // Token use per AI call, for cost tracking (no prompt text, no key).
      console.log(JSON.stringify({ usage: true, model: j.model || models[m], task: prompt.includes(TASKS[0]) ? 'briefs' : prompt.includes('5-slide LinkedIn') ? 'carousel' : prompt.includes("product guide design") ? 'guide' : 'note', try: tries, input: u.input_tokens || 0, output: u.output_tokens || 0, stop: j.stop_reason }));
      if (j.stop_reason === 'max_tokens') { console.error('answer cut off at max_tokens, retrying'); continue; }
      try { return res.status(200).json({ text, json: parseJson(text), usage: { input: u.input_tokens || 0, output: u.output_tokens || 0, model: j.model || models[m], tries } }); }
      catch (e) { console.error('answer was not valid JSON, retrying'); continue; }
    }

    // Anthropic error messages never contain the key, so they are safe to log.
    const msg = String((j && j.error && j.error.message) || '');
    console.error('anthropic', r.status, models[m], j && j.error && j.error.type, msg.slice(0, 200));
    if (/credit balance|billing|purchase credits/i.test(msg)) return res.status(402).json({ error: 'The Claude account has no credit left. Add credit in the Anthropic console, then try again.' });
    if (r.status === 401 || r.status === 403) return res.status(500).json({ error: 'The Claude API key was not accepted. Check the key in Vercel.' });
    if (/temperature/i.test(msg)) { withTemp = false; continue; }
    if ((r.status === 404 || /model/i.test(msg)) && m < models.length - 1) { m++; continue; }
    if ([429, 500, 502, 503, 504, 529].includes(r.status)) { lastErr = 'The AI is busy right now. Try again in a moment.'; await sleep(2000 * tries); continue; }
    return res.status(502).json({ error: lastErr });
  }
  return res.status(502).json({ error: lastErr });
};
