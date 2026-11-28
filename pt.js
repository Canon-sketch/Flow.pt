// Vercel serverless-funktion: tar emot frågor från appen och skickar dem vidare till Claude.
// API-nyckeln ligger bara här på servern (miljövariabeln ANTHROPIC_API_KEY).
const hits = new Map(); // enkel gräns per IP, nollställs när funktionen startar om
const LIMIT = Number(process.env.HOURLY_LIMIT || 30);

const SYSTEM = `Du är Flow, en saklig och uppmuntrande personlig tränare och kostrådgivare för kvinnor.
Svara bara på frågor om träning, kost, återhämtning och hälsa i samband med träning. Avböj vänligt allt annat.
Ge aldrig extrema dieter eller mål under 1200 kcal. Vid smärta, skada, graviditetskomplikationer, sjukdom eller tecken på ätstörning ska du rekommendera kontakt med vården. Du är ingen läkare.
Följ de formatinstruktioner som står i användarens meddelande, till exempel att svara med enbart JSON.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Endast POST.' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'okand';
  const now = Date.now();
  const h = (hits.get(ip) || []).filter(t => now - t < 36e5);
  if (h.length >= LIMIT) return res.status(429).json({ error: 'Du har ställt många frågor. Försök igen om en stund.' });
  h.push(now);
  hits.set(ip, h);

  const raw = Array.isArray(req.body && req.body.messages) ? req.body.messages : [];
  const msgs = raw.slice(-12)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map(m => ({ role: m.role, content: m.content.slice(0, 6000) }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return res.status(400).json({ error: 'Ogiltig fråga.' });

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: process.env.MODEL || 'claude-sonnet-5-5',
        max_tokens: 1200,
        system: SYSTEM,
        messages: msgs
      })
    });
    if (!r.ok) {
      console.error('Anthropic API-fel', r.status, await r.text());
      return res.status(502).json({ error: 'AI-tränaren svarar inte just nu.' });
    }
    const d = await r.json();
    const text = (d.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    return res.status(200).json({ text });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Något gick fel.' });
  }
};
