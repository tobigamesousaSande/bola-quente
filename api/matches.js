const { run } = require("../lib/model");
const store = require("../lib/store");

// Uma unica atualizacao de cada vez nesta instancia; as outras esperam
// pelo mesmo resultado em vez de dispararem pedidos duplicados.
const hasProb = (d) => Array.isArray(d) && d.some((m) => m && m.prob);
let refreshing = null;
function refresh(prev) {
  if (!refreshing) {
    refreshing = run()
      .then(async (fresh) => {
        // Guarda o resultado quando a atualizacao termina, mesmo que
        // quem pediu ja tenha recebido a cache antiga por timeout.
        // Uma versao degradada (sem probabilidades) nunca substitui
        // uma boa que ja esteja em cache.
        if (hasProb(fresh) || !hasProb(prev)) {
          await store.cacheSet("matches-v11", { at: Date.now(), data: fresh }, 86400);
        }
        return fresh;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

const CC = "public, max-age=30, s-maxage=60, stale-while-revalidate=3600";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("matches-v11");
  if (cached && cached.at && Date.now() - cached.at < 120000) {
    res.setHeader("Cache-Control", CC);
    res.end(JSON.stringify(cached.data));
    return;
  }
  if (cached && cached.data) {
    // Cache antiga: so uma instancia atualiza (fechadura no Redis),
    // as restantes servem ja a cache antiga. Sem efeito manada.
    const mine = await store.tryLock("matches", 30);
    if (!mine) {
      res.setHeader("Cache-Control", CC);
      res.end(JSON.stringify(cached.data));
      return;
    }
    try {
      const fresh = await Promise.race([
        refresh(cached.data),
        // 25s: com APIs lentas/429 a atualizacao passa dos 10s e a
        // cache antiga ficava presa (Leeds-Everton TIMED horas depois).
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 25000)),
      ]);
      res.setHeader("Cache-Control", CC);
      res.end(JSON.stringify(hasProb(fresh) || !hasProb(cached.data) ? fresh : cached.data));
    } catch (e) {
      res.setHeader("Cache-Control", CC);
      res.end(JSON.stringify(cached.data));
    }
    return;
  }
  // Sem cache nenhuma: se outra instancia ja esta a atualizar, espera
  // um pouco pelo resultado dela antes de duplicar o trabalho.
  const mine = await store.tryLock("matches", 30);
  if (!mine) {
    for (let i = 0; i < 8; i++) {
      await sleep(500);
      const c = await store.cacheGet("matches-v11");
      if (c && c.data) {
        res.setHeader("Cache-Control", CC);
        res.end(JSON.stringify(c.data));
        return;
      }
    }
  }
  try {
    const d = await refresh(null);
    res.setHeader("Cache-Control", CC);
    res.end(JSON.stringify(d));
  } catch (e) {
    console.error("api/matches:", e);
    res.statusCode = 502;
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "servico indisponivel" }));
  }
};
