const store = require("../lib/store");
const handler = require("../netlify/functions/standings.js").handler;

// Cache Redis de 1h partilhada entre instancias. Antes era so memoria
// de cada instancia: cada arranque a frio fazia 6 pedidos ao
// football-data.org.
module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("standings-v1");
  if (cached && cached.at && Date.now() - cached.at < 3600e3) {
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(cached.data));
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
    await store.cacheSet("standings-v1", { at: Date.now(), data: fresh }, 86400);
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(fresh));
    return;
  }
  if (cached && cached.data) {
    // Falhou agora: serve a antiga e adia a proxima tentativa.
    await store.cacheSet("standings-v1", { at: Date.now(), data: cached.data }, 86400);
    res.setHeader("Cache-Control", "public, max-age=120, s-maxage=600, stale-while-revalidate=86400");
    res.end(JSON.stringify(cached.data));
    return;
  }
  res.statusCode = 503;
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({}));
};
