// Comparacao com odds de mercado (The Odds API, plano gratuito).
// Ativa apenas com ODDS_API_KEY nas variaveis da Vercel.
// 500 creditos/mes: 1 pedido por liga a cada 6h = ~7*4*30 = 840, demais.
// Por isso: cache de 12h e so ligas com jogos proximos.
const store = require("./store");

const SPORTS = {
  "Premier League": "soccer_epl",
  "Primeira Liga": "soccer_portugal_primeira_liga",
  "Primera Division": "soccer_spain_la_liga",
  "Serie A": "soccer_italy_serie_a",
  "Bundesliga": "soccer_germany_bundesliga",
  "Ligue 1": "soccer_france_ligue_one",
  "UEFA Champions League": "soccer_uefa_champs_league",
};

const norm = (s) =>
  String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(fc|cf|sc|ac|afc|club|de|the)\b/g, "").replace(/[^a-z0-9]/g, "");

async function leagueOdds(comp) {
  const key = process.env.ODDS_API_KEY;
  const sport = SPORTS[comp];
  if (!key || !sport) return null;
  const cached = await store.cacheGet("odds:" + sport);
  if (cached) return cached;
  // Cache negativa: se esta liga falhou ha menos de 1h, nao repetir.
  const err = await store.cacheGet("odds-err:" + sport);
  if (err && err.at && Date.now() - err.at < 3600e3) return null;
  const fail = async () => {
    await store.cacheSet("odds-err:" + sport, { at: Date.now() }, 3600);
    return null;
  };
  const url = `https://api.the-odds-api.com/v4/sports/${sport}/odds/?apiKey=${key}&regions=eu&markets=h2h&oddsFormat=decimal`;
  let r;
  try { r = await fetch(url); } catch (e) { return fail(); }
  if (!r.ok) return fail();
  const data = await r.json();
  if (!Array.isArray(data)) return fail();
  const out = {};
  for (const ev of data) {
    const prices = { home: [], draw: [], away: [] };
    for (const bk of ev.bookmakers || []) {
      for (const mk of bk.markets || []) {
        if (mk.key !== "h2h") continue;
        for (const o of mk.outcomes) {
          if (o.name === ev.home_team) prices.home.push(o.price);
          else if (o.name === ev.away_team) prices.away.push(o.price);
          else prices.draw.push(o.price);
        }
      }
    }
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    out[norm(ev.home_team) + "|" + norm(ev.away_team)] = {
      h: avg(prices.home), d: avg(prices.draw), a: avg(prices.away),
    };
  }
  await store.cacheSet("odds:" + sport, out, 12 * 3600);
  return out;
}

// Devolve {h,d,a} odds medias ou null. Nunca lanca.
exports.forMatch = async (comp, home, away) => {
  try {
    const all = await leagueOdds(comp);
    if (!all) return null;
    return all[norm(home) + "|" + norm(away)] || null;
  } catch (e) {
    return null;
  }
};
