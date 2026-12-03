// API prices per 1M tokens (USD), used to show what the tokens would have cost on the pay-per-token API. The owner can
// change any of them (Settings → API prices); a model with no price shows its tokens without a cost.
//   in: input (not cached), out: output (thinking included), cr: cache read, cw5 / cw1h: cache write (5 min / 1 hour).
//   long: the price above a request size (Claude Haiku 5.5 above 100K prompt tokens, OpenAI above 272K input tokens).
// Sources: Claude: Anthropic's docs (model table cached 2026-11-03; cache writes 1.25x / 2x input, reads as listed);
// OpenAI: developers.openai.com/api/docs/pricing (December 2026); Gemini: aistudio.google.com/docs/pricing (December 2026).
(function (root) {
  const SOURCES_DATE = '2026-12';
  function claude(inp, out, cr, long) { return Object.assign({ in: inp, out, cr, cw5: inp * 1.25, cw1h: inp * 2 }, long ? { long } : {}); }
  function openai(inp, cr, out, linp, lcr, lout) { return { in: inp, out, cr, cw5: inp, cw1h: inp, long: { in: linp, out: lout, cr: lcr, cw5: linp, cw1h: linp } }; }
  function gemini(inp, cr, out) { return { in: inp, out, cr, cw5: inp, cw1h: inp }; }
  const DEFAULTS = {
    'claude-fable-5-2': claude(8, 40, 0.20), 'claude-mythos-5-2': claude(8, 40, 0.20),
    'claude-fable-5-1': claude(10, 50, 0.25), 'claude-mythos-5-1': claude(10, 50, 0.25),
    'claude-fable-5': claude(10, 50, 1.00), 'claude-mythos-5': claude(10, 50, 1.00),
    'claude-opus-5-5': claude(4, 20, 0.20), 'claude-opus-5': claude(5, 25, 0.50),
    'claude-opus-4-8': claude(5, 25, 0.50), 'claude-opus-4-7': claude(5, 25, 0.50), 'claude-opus-4-6': claude(5, 25, 0.50),
    'claude-sonnet-5-5': claude(2, 10, 0.10), 'claude-sonnet-5': claude(2, 10, 0.20), 'claude-sonnet-4-6': claude(3, 15, 0.30),
    'claude-haiku-5-5': claude(0.10, 0.50, 0.01, { in: 0.50, out: 2.50, cr: 0.05, cw5: 0.625, cw1h: 1.00 }), 'claude-haiku-4-5': claude(1, 5, 0.10),
    'gpt-6.2-astra': openai(8, 0.40, 40, 16, 0.80, 60), 'gpt-6.2-sol': openai(2, 0.10, 10, 4, 0.20, 15),
    'gpt-6-astra': openai(10, 1.00, 50, 20, 2.00, 75), 'gpt-6.1-sol': openai(2, 0.10, 10, 4, 0.20, 15), 'gpt-6.1-terra': openai(1, 0.05, 5, 2, 0.10, 7.5),
    'gpt-6-luna': openai(0.10, 0.01, 0.50, 0.20, 0.02, 0.75), 'gpt-6-sol': openai(2, 0.20, 10, 4, 0.40, 15),
    'gpt-5.6-sol': openai(5, 0.50, 30, 10, 1.00, 45), 'gpt-5.6-terra': openai(2, 0.20, 12, 4, 0.40, 18), 'gpt-5.6-luna': openai(0.20, 0.02, 1.20, 0.40, 0.04, 1.80),
    'gpt-5.5': openai(5, 0.50, 30, 10, 1.00, 45),
    'gemini-4-neon': gemini(3, 0.15, 15), 'gemini-4-carbon': gemini(4, 0.20, 20), 'gemini-4-argon': gemini(4, 0.20, 20), 'gemini-4-hydrogen': gemini(1.5, 0.075, 7.5),
  };
  // The price key of a model id: Claude Code may add a date or [1m]; Antigravity adds the effort (-low … -xhigh).
  function keyOf(model) {
    let m = String(model || '').toLowerCase().replace(/\[.*?\]/g, '').replace(/-\d{8}$/, '');
    m = m.replace(/-(low|medium|high|xhigh|max)$/, '');
    return m;
  }
  function priceFor(model, overrides) {
    const k = keyOf(model);
    if (overrides && overrides[k]) return overrides[k];
    return DEFAULTS[k] || null;
  }
  // Cost in USD of usage {in, out, cr, cw5, cw1h} at a price (null when the model has no price).
  function cost(u, p) {
    if (!p) return null;
    return ((u.in || 0) * (p.in || 0) + (u.out || 0) * (p.out || 0) + (u.cr || 0) * (p.cr || 0) + (u.cw5 || 0) * (p.cw5 || 0) + (u.cw1h || 0) * (p.cw1h || 0)) / 1e6;
  }
  const api = { DEFAULTS, SOURCES_DATE, keyOf, priceFor, cost };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Prices = api;
})(typeof window !== 'undefined' ? window : globalThis);
