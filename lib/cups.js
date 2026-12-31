const store = require("./store");

// Competições extra via API-Football (plano grátis, 100 pedidos/dia).
// IDs: Taça de Portugal 96, Taça da Liga 97, Liga Europa 3, Conference 848,
// FA Cup 45, Copa del Rey 143, Coppa Italia 137, DFB Pokal 81, Coupe de France 66.
const LEAGUES = [
  [96, "Taça de Portugal"],
  [97, "Taça da Liga"],
  [3, "Liga Europa"],
  [848, "Liga Conference"],
  [45, "FA Cup"],
  [143, "Copa del Rey"],
  [137, "Coppa Italia"],
  [81, "DFB Pokal"],
  [66, "Coupe de France"],
];

const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);

// Nomes da API-Football -> nomes do site
const NAME = {
  "FC Porto": "Porto",
  "SL Benfica": "SL Benfica",
  "Sporting CP": "Sporting CP",
  "SC Braga": "Braga",
  "Vitoria Guimaraes": "Vitória SC",
  "Estrela": "Estrela da Amadora",
  "Gil Vicente": "Gil Vicente",
  "FC Famalicao": "Famalicão",
};
const norm = (n) => NAME[n] || n;

async function fetchLeague(id, name) {
  const key = process.env.APIFOOTBALL_KEY;
  if (!key) return [];
  const url =
    `https://v3.football.api-sports.io/fixtures?league=${id}&season=2026` +
    `&from=${day(-3)}&to=${day(10)}`;
  const r = await fetch(url, { headers: { "x-apisports-key": key } });
  if (!r.ok) return [];
  const d = await r.json();
  return (d.response || []).map((f) => ({
    id: "af" + f.fixture.id,
    utc: f.fixture.date,
    league: name,
    home: norm(f.teams.home.name),
    away: norm(f.teams.away.name),
    hc: f.teams.home.logo,
    ac: f.teams.away.logo,
    status:
      f.fixture.status.short === "FT" ||
      f.fixture.status.short === "AET" ||
      f.fixture.status.short === "PEN"
        ? "FINISHED"
        : f.fixture.status.short === "NS" || f.fixture.status.short === "TBD"
          ? "SCHEDULED"
          : "IN_PLAY",
    hs: f.goals.home,
    as: f.goals.away,
    cup: true,
  }));
}

// Cache de 6h no Redis: 9 ligas x 4 = 36 pedidos/dia, dentro dos 100.
async function cupMatches() {
  if (!process.env.APIFOOTBALL_KEY) return [];
  const cached = await store.cacheGet("cups-v1");
  if (cached && cached.at && Date.now() - cached.at < 6 * 3600e3) return cached.data;
  const all = [];
  for (const [id, name] of LEAGUES) {
    try {
      all.push(...(await fetchLeague(id, name)));
    } catch (e) {}
  }
  if (all.length || !cached) {
    await store.cacheSet("cups-v1", { at: Date.now(), data: all }, 86400);
    return all;
  }
  return cached.data;
}

module.exports = { cupMatches };
