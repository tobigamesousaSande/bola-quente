const store = require("../lib/store");
const handler = require("../netlify/functions/news.js").handler;

// Cache Redis de 15 min: sem isto, cada pedido buscava 4 feeds RSS
// ao Google e um bot podia fazer o Google bloquear os pedidos.
module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("news-v1");
  if (cached && cached.at && Date.now() - cached.at < 15 * 60e3) {
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900");
    res.end(JSON.stringify(cached.data));
    return;
  }
  let fresh = null;
  try {
    const r = await handler({ queryStringParameters: req.query || {} });
    if (r.statusCode === 200) fresh = JSON.parse(r.body);
  } catch (e) {
    console.error("api/news:", e);
  }
  if (fresh && fresh.length) {
    await store.cacheSet("news-v1", { at: Date.now(), data: fresh }, 3600);
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900");
    res.end(JSON.stringify(fresh));
    return;
  }
  // Feeds falharam ou vieram vazios: serve o que havia e marca a
  // tentativa, para nao repetir ja a seguir (cache negativa).
  const data = cached && cached.data ? cached.data : [];
  await store.cacheSet("news-v1", { at: Date.now(), data }, 3600);
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900");
  res.end(JSON.stringify(data));
};
