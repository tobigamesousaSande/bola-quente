const store = require("./store");

// Resultados ao vivo via API-Football: 1 pedido de 15 em 15 min,
// so quando ha jogos a decorrer. Maximo ~48 pedidos num dia cheio.
async function liveScores() {
  if (!process.env.APIFOOTBALL_KEY) return {};
  const cached = await store.cacheGet("live-v1");
  if (cached && cached.at && Date.now() - cached.at < 15 * 60e3) return cached.data;
  const fail = async () => {
    // Cache negativa: guarda a tentativa falhada por 15 min, para nao
    // repetir o pedido em cada atualizacao quando a quota acaba.
    const data = cached && cached.data ? cached.data : {};
    await store.cacheSet("live-v1", { at: Date.now(), data }, 3600);
    return data;
  };
  try {
    const r = await fetch("https://v3.football.api-sports.io/fixtures?live=all", {
      headers: { "x-apisports-key": process.env.APIFOOTBALL_KEY },
    });
    if (!r.ok) return fail();
    const d = await r.json();
    if (d.errors && Object.keys(d.errors).length) return fail();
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
    return fail();
  }
}

module.exports = { liveScores };
