const store = require("./store");

// Competições extra via API-Football (plano grátis, 100 pedidos/dia).
// O plano grátis só deixa pedir por data, por isso pedimos dia a dia
// e filtramos as ligas que interessam.
const LEAGUES = {
  96: "Taça de Portugal",
  97: "Taça da Liga",
  3: "Liga Europa",
  848: "Liga Conference",
  45: "FA Cup",
  143: "Copa del Rey",
  137: "Coppa Italia",
  81: "DFB Pokal",
  66: "Coupe de France",
};

const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);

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

async function fetchDay(o) {
  const key = process.env.APIFOOTBALL_KEY;
  const r = await fetch(`https://v3.football.api-sports.io/fixtures?date=${day(o)}`, {
    headers: { "x-apisports-key": key },
  });
  if (!r.ok) return [];
  const d = await r.json();
  return (d.response || [])
    .filter((f) => LEAGUES[f.league.id])
    .map((f) => ({
      id: "af" + f.fixture.id,
      utc: f.fixture.date,
      league: LEAGUES[f.league.id],
      comp: LEAGUES[f.league.id],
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

// 14 dias x 2 vezes por dia = 28 pedidos/dia, dentro dos 100.
async function cupMatches() {
  if (!process.env.APIFOOTBALL_KEY) return [];
  const cached = await store.cacheGet("cups-v4");
  if (cached && cached.at && Date.now() - cached.at < 12 * 3600e3) return cached.data;
  const all = [];
  for (let o = -3; o <= 10; o++) {
    try {
      all.push(...(await fetchDay(o)));
    } catch (e) {}
  }
  // O plano grátis só dá ontem/hoje/amanhã. Jogos grandes confirmados à mão,
  // para terem cartão completo antes de entrarem na janela gratuita.
  const manual = [
    { id: "manual-pb", utc: "2027-01-05T20:15:00Z", league: "Taça da Liga", comp: "Taça da Liga", home: "Porto", away: "SL Benfica", status: "SCHEDULED", hs: null, as: null, cup: true },
    { id: "manual-sf", utc: "2027-01-06T20:15:00Z", league: "Taça da Liga", comp: "Taça da Liga", home: "Sporting CP", away: "Famalicão", status: "SCHEDULED", hs: null, as: null, cup: true },
    { id: "manual-gb", utc: "2027-01-03T18:00:00Z", league: "Taça de Portugal", comp: "Taça de Portugal", home: "Gil Vicente", away: "Braga", status: "SCHEDULED", hs: null, as: null, cup: true },
  ];
  manual.forEach((g) => {
    if (new Date(g.utc) < new Date()) return;
    if (!all.some((m) => m.home === g.home && m.away === g.away)) all.push(g);
  });
  if (all.length || !cached) {
    await store.cacheSet("cups-v4", { at: Date.now(), data: all }, 86400);
    return all;
  }
  return cached.data;
}

module.exports = { cupMatches };
