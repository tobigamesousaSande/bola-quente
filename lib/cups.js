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
  "GIL Vicente": "Gil Vicente",
  "FC Famalicao": "Famalicão",
};
const norm = (n) => NAME[n] || n;

// Erros de quota/chave contam como falha. Erros de data fora da janela
// gratuita sao esperados (o plano so da ontem/hoje/amanha) e ignoram-se.
const quotaError = (d) =>
  d && d.errors && Object.entries(d.errors).some(([k, v]) => /request|rate|limit|quota|token/i.test(k + " " + v));

async function fetchDay(o) {
  const key = process.env.APIFOOTBALL_KEY;
  const r = await fetch(`https://v3.football.api-sports.io/fixtures?date=${day(o)}`, {
    headers: { "x-apisports-key": key },
  });
  if (!r.ok) throw new Error("api-football " + r.status);
  const d = await r.json();
  if (quotaError(d)) throw new Error("api-football quota");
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
  const cached = await store.cacheGet("cups-v6");
  if (cached && cached.at && Date.now() - cached.at < 12 * 3600e3) return cached.data;
  // Cache negativa: se a API falhou ha menos de 1h, nao repetir os
  // 14 pedidos ja a seguir. Serve a cache antiga (ou so os manuais).
  const err = await store.cacheGet("cups-err");
  const manualOnly = () => (cached && cached.data ? cached.data : withManual([]));
  if (err && err.at && Date.now() - err.at < 3600e3) return manualOnly();
  const all = [];
  let failed = false;
  for (let o = -3; o <= 10; o++) {
    try {
      all.push(...(await fetchDay(o)));
    } catch (e) { failed = true; }
  }
  if (failed && !all.length) {
    await store.cacheSet("cups-err", { at: Date.now() }, 3600);
    return manualOnly();
  }
  const out = withManual(all);
  await store.cacheSet("cups-v6", { at: Date.now(), data: out }, 86400);
  return out;
}

// O plano gratis so da ontem/hoje/amanha. Jogos grandes confirmados a mao,
// para terem cartao completo antes de entrarem na janela gratuita.
// Emblemas guardados no proprio registo (URLs reais do football-data,
// os mesmos da tabela): o preenchimento a partir de outros jogos falha
// quando a equipa nao tem jogo de liga na janela (ex.: pausa de inverno).
const CREST = (id) => `https://crests.football-data.org/${id}.png`;
function withManual(all) {
  const manual = [
    { id: "manual-pb", utc: "2027-01-05T20:15:00Z", league: "Taça da Liga", comp: "Taça da Liga", home: "Porto", away: "SL Benfica", hc: CREST(503), ac: CREST(1903), status: "SCHEDULED", hs: null, as: null, cup: true },
    { id: "manual-sf", utc: "2027-01-06T20:15:00Z", league: "Taça da Liga", comp: "Taça da Liga", home: "Sporting CP", away: "Famalicão", hc: CREST(498), ac: CREST(5531), status: "SCHEDULED", hs: null, as: null, cup: true },
    { id: "manual-gb", utc: "2027-01-03T18:00:00Z", league: "Taça de Portugal", comp: "Taça de Portugal", home: "Gil Vicente", away: "Braga", hc: CREST(5533), ac: CREST(5613), status: "SCHEDULED", hs: null, as: null, cup: true },
  ];
  manual.forEach((g) => {
    if (new Date(g.utc) < new Date()) return;
    if (!all.some((m) => m.home === g.home && m.away === g.away)) all.push(g);
  });
  return all;
}

module.exports = { cupMatches };
