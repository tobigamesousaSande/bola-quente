const store = require("./store");

// Resultados ao vivo via API-Football: 1 pedido de 10 em 10 min,
// só quando ha jogos a decorrer. Maximo ~36 pedidos num dia cheio.
async function liveScores() {
  if (!process.env.APIFOOTBALL_KEY) return {};
  const cached = await store.cacheGet("live-v1");
  if (cached && cached.at && Date.now() - cached.at < 10 * 60e3) return cached.data;
  try {
    const r = await fetch("https://v3.football.api-sports.io/fixtures?live=all", {
      headers: { "x-apisports-key": process.env.APIFOOTBALL_KEY },
    });
    if (!r.ok) return cached ? cached.data : {};
    const d = await r.json();
    const out = {};
    (d.response || []).forEach((f) => {
      out[f.teams.home.name + "|" + f.teams.away.name] = {
        hs: f.goals.home,
        as: f.goals.away,
        min: f.fixture.status.elapsed,
      };
    });
    await store.cacheSet("live-v1", { at: Date.now(), data: out }, 3600);
    return out;
  } catch (e) {
    return cached ? cached.data : {};
  }
}

module.exports = { liveScores };
