const store = require("./store");

// Lesoes/castigos via API-Football gratuita, endpoint /injuries por data.
// O plano free bloqueia a epoca atual em pedidos league+season, mas os
// pedidos por data funcionam na janela curta (ontem/hoje/amanha), como ja
// acontece nas tacas. Pedimos so hoje e amanha, com cache de 12h:
// 2 datas x 2 vezes/dia = 4 pedidos/dia, dentro dos 100 gratuitos sem
// prejudicar tacas (~28/dia) nem resultados ao vivo (max. ~48/dia).
// Se o endpoint falhar (quota, janela, chave), devolve vazio e o modelo
// fica exatamente como estava. Cache negativa de 6h para nao repetir
// pedidos falhados a comer quota.
const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);

// Nomes da API-Football -> nomes do football-data (shortName), ja
// normalizados. Sem correspondencia, nao ha ajuste: nunca inventar.
const ALIAS = {
  "manchester united": "man united",
  "manchester city": "man city",
  "tottenham hotspur": "tottenham",
  "brighton": "brighton hove",
  "wolverhampton wanderers": "wolves",
  "nottingham forest": "nottingham",
  "newcastle united": "newcastle",
  "west ham united": "west ham",
  "leeds united": "leeds united",
  "paris saint germain": "psg",
  "bayern munich": "bayern",
  "borussia dortmund": "dortmund",
  "borussia monchengladbach": "m gladbach",
  "bayer leverkusen": "leverkusen",
    "atletico madrid": "atleti",
  "barcelona": "barca",
  "real betis": "betis",
  "athletic club": "athletic",
  "inter": "inter",
  "ac milan": "milan",
  "as roma": "roma",
  "sporting cp": "sporting cp",
  "fc porto": "porto",
  "sc braga": "braga",
  "vitoria guimaraes": "vitoria sc",
  "fc famalicao": "famalicao",
  "estrela": "amadora",
  "estrela da amadora": "amadora",
  "eintracht frankfurt": "frankfurt",
  "werder bremen": "bremen",
  "hamburger sv": "hsv",
  "olympique lyonnais": "olympique lyon",
  "lyon": "olympique lyon",
  "rennes": "stade rennais",
  "celta vigo": "celta",
  "racing santander": "santander",
  "deportivo la coruna": "deportivo",
  "coventry": "coventry city",
  "ipswich": "ipswich town",
  "hull": "hull city",
  "academico viseu": "acad viseu",
  "estoril": "estoril praia",
};
const norm = (n) => {
  const base = String(n || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(fc|sc|cf|afc|cd|rc|sco|calcio|club|de|the|\d+)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ALIAS[base] || base;
};

// Devolve { covered: Set de datas UTC, counts: { "data|equipa": peso } }.
// Peso: baixa confirmada = 1, duvida (Questionable) = 0.5.
async function injuryCounts() {
  const empty = { covered: new Set(), counts: {} };
  if (!process.env.APIFOOTBALL_KEY) return empty;
  const cached = await store.cacheGet("inj-v1");
  if (cached && cached.at && Date.now() - cached.at < 12 * 3600e3) {
    return { covered: new Set(cached.data.covered || []), counts: cached.data.counts || {} };
  }
  const err = await store.cacheGet("inj-err");
  if (err && err.at && Date.now() - err.at < 6 * 3600e3) {
    return cached && cached.data
      ? { covered: new Set(cached.data.covered || []), counts: cached.data.counts || {} }
      : empty;
  }
  const counts = {};
  const covered = [];
  let failed = false;
  for (const o of [0, 1]) {
    const date = day(o);
    try {
      const r = await fetch(`https://v3.football.api-sports.io/injuries?date=${date}`, {
        headers: { "x-apisports-key": process.env.APIFOOTBALL_KEY },
      });
      if (!r.ok) throw new Error("api-football " + r.status);
      const d = await r.json();
      if (d.errors && Object.keys(d.errors).length) throw new Error("api-football injuries");
      const seen = new Set();
      (d.response || []).forEach((x) => {
        const team = x.team && x.team.name;
        const player = x.player && (x.player.id || x.player.name);
        if (!team || !player) return;
        const key = date + "|" + norm(team);
        const uniq = key + "|" + player;
        if (seen.has(uniq)) return;
        seen.add(uniq);
        const w = /question/i.test(x.type || "") ? 0.5 : 1;
        counts[key] = (counts[key] || 0) + w;
      });
      covered.push(date);
    } catch (e) { failed = true; }
  }
  if (!covered.length) {
    await store.cacheSet("inj-err", { at: Date.now() }, 6 * 3600);
    return cached && cached.data
      ? { covered: new Set(cached.data.covered || []), counts: cached.data.counts || {} }
      : empty;
  }
  if (failed) await store.cacheSet("inj-err", { at: Date.now() }, 3600);
  const data = { covered, counts };
  await store.cacheSet("inj-v1", { at: Date.now(), data }, 86400);
  return { covered: new Set(covered), counts };
}

// Baixas ponderadas de um jogo, ou null se a data nao esta coberta.
function forMatch(inj, utc, home, away) {
  if (!inj || !inj.covered.size) return null;
  const date = String(utc || "").slice(0, 10);
  if (!inj.covered.has(date)) return null;
  return [inj.counts[date + "|" + norm(home)] || 0, inj.counts[date + "|" + norm(away)] || 0];
}

module.exports = { injuryCounts, forMatch, norm };
