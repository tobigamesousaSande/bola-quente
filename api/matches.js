const { run } = require("../lib/model");
const store = require("../lib/store");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("matches");
  if (cached) {
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
    res.end(JSON.stringify(cached));
    run().then((d) => store.cacheSet("matches", d, 3600)).catch(() => {});
    return;
  }
  try {
    const d = await run();
    await store.cacheSet("matches", d, 3600);
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
    res.end(JSON.stringify(d));
  } catch (e) {
    res.statusCode = 502;
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: String(e) }));
  }
};
