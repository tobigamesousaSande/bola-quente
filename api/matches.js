const { run } = require("../lib/model");
const store = require("../lib/store");

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("matches-v10");
  if (cached && cached.at && Date.now() - cached.at < 120000) {
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
    res.end(JSON.stringify(cached.data));
    return;
  }
  if (cached && cached.data) {
    try {
      const fresh = await Promise.race([
        run(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
      ]);
      await store.cacheSet("matches-v10", { at: Date.now(), data: fresh }, 3600);
      res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
      res.end(JSON.stringify(fresh));
    } catch (e) {
      res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
      res.end(JSON.stringify(cached.data));
    }
    return;
  }
  try {
    const d = await run();
    await store.cacheSet("matches-v10", { at: Date.now(), data: d }, 3600);
    res.setHeader("Cache-Control", "public, max-age=30, s-maxage=60, stale-while-revalidate=3600");
    res.end(JSON.stringify(d));
  } catch (e) {
    res.statusCode = 502;
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: String(e) }));
  }
};
