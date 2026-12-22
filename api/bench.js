// Temporary cost benchmark: runs one of the demo's real prompts once and reports token use.
// Protected by BENCH_TOKEN (Vercel env). The Anthropic key is never returned.
const prompts = require('../bench/prompts.json');
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = new URL(req.url, 'http://x').searchParams;
  if (!process.env.BENCH_TOKEN || q.get('t') !== process.env.BENCH_TOKEN) return res.status(404).json({ error: 'not found' });
  const i = parseInt(q.get('i')); const p = prompts[i];
  if (!p) return res.status(400).json({ error: 'bad index', count: prompts.length });
  const model = q.get('m') || MODEL;
  const t0 = Date.now();
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 16000, messages: [{ role: 'user', content: p.prompt }] }) });
  const j = await r.json().catch(() => ({}));
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  let ok = false; try { const t = text.slice(Math.min(...['{','['].map(c => text.indexOf(c)).filter(x => x >= 0)), Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1); JSON.parse(t); ok = true; } catch (e) {}
  res.status(200).json({ i, tab: p.tab, status: r.status, model: j.model, usage: j.usage, stop: j.stop_reason, json_ok: ok, out_chars: text.length, ms: Date.now() - t0, error: j.error && j.error.message });
};
