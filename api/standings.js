const store = require("../lib/store");
const handler = require("../netlify/functions/standings.js").handler;

const LEAGUES = ["PPL", "PL", "PD", "SA", "BL1", "FL1"];
const KEY = "standings-v2";

// Cache Redis de 1h partilhada entre instancias. Antes era so memoria
// de cada instancia: cada arranque a frio fazia 6 pedidos ao
// football-data.org.
module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet(KEY);
  const cachedData = (cached && cached.data) || {};
  const complete = (d) => LEAGUES.every((c) => d[c] && d[c].table && d[c].table.length);
  if (cached && cached.at && Date.now() - cached.at < 3600e3 && complete(cachedData)) {
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(cachedData));
    return;
  }
  let fresh = null;
  try {
    const r = await handler({ queryStringParameters: req.query || {} });
    if (r.statusCode === 200) fresh = JSON.parse(r.body);
  } catch (e) {
    console.error("api/standings:", e);
  }
  if (fresh && Object.keys(fresh).length) {
    // Funde com a ultima tabela boa conhecida: uma liga que falhe
    // agora nao desaparece da resposta.
    const merged = { ...cachedData, ...fresh };
    // Resposta incompleta nao fica presa 1h em cache: volta a tentar
    // dentro de 1 minuto.
    const at = complete(merged) ? Date.now() : Date.now() - 3600e3 + 60e3;
    await store.cacheSet(KEY, { at, data: merged }, 86400);
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(merged));
    return;
  }
  if (Object.keys(cachedData).length) {
    // Falhou agora: serve a antiga e adia a proxima tentativa.
    await store.cacheSet(KEY, { at: Date.now(), data: cachedData }, 86400);
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(cachedData));
    return;
  }
  res.statusCode = 503;
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({}));
};
