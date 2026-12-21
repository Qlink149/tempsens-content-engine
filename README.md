# Clara Content Engine · Tempsens demo

Raw text in, three briefs out, finished application note / LinkedIn carousel / product guide out, in Tempsens design.

- `index.html` – the whole front end (designs, claim check, PDF download).
- `api/generate.js` – server function that calls Claude. The key is read from the
  Vercel environment variable `ANTHROPIC_API_KEY` and never reaches the browser.

Set in Vercel → Project → Settings → Environment Variables:
- `ANTHROPIC_API_KEY` (Sensitive)
- optional `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`)
