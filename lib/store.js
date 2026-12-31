// Registo real das dicas: guarda cada dica antes do jogo e avalia depois.
// Ativa-se sozinho quando existirem UPSTASH_REDIS_REST_URL e
// UPSTASH_REDIS_REST_TOKEN nas variaveis de ambiente da Vercel.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = "bq:tips";

async function cmd(args) {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error("redis " + r.status);
  return (await r.json()).result;
}

exports.enabled = () => Boolean(URL_ && TOKEN);

// Guarda dicas de jogos ainda por comecar. HSETNX: a primeira versao fica,
// nunca e substituida depois do apito inicial.
exports.saveTips = async (matches) => {
  if (!exports.enabled()) return;
  // No maximo uma vez por hora: sem isto eram dezenas de comandos
  // Redis em cada atualizacao, o dia todo, a comer a quota gratuita.
  try {
    const first = await cmd(["SET", "bq:tips:saved-at", String(Date.now()), "NX", "EX", "3600"]);
    if (first !== "OK") return;
  } catch (e) { return; }
  const now = Date.now();
  for (const m of matches) {
    if (!m.tips || Date.parse(m.utc) <= now) continue;
    const value = JSON.stringify({ utc: m.utc, home: m.home, away: m.away, tips: m.tips, prob: m.prob || null, odds: m.odds || null, edge: m.edge || null });
    try { await cmd(["HSETNX", KEY, String(m.id), value]); } catch (e) {}
  }
};

// Avalia as dicas guardadas contra os resultados finais conhecidos.
exports.record = async (finished, ok) => {
  if (!exports.enabled()) return null;
  let all;
  try { all = await cmd(["HGETALL", KEY]); } catch (e) { return null; }
  if (!all || !all.length) return null;
  const byId = {};
  for (let i = 0; i < all.length; i += 2) byId[all[i]] = all[i + 1];
  // Retencao: dicas com mais de 30 dias ja nao entram no registo
  // mostrado (janela de dias) e so fazem a hash crescer sem limite.
  const stale = [];
  for (const id of Object.keys(byId)) {
    try {
      const t = Date.parse(JSON.parse(byId[id]).utc);
      if (t && Date.now() - t > 30 * 864e5) stale.push(id);
    } catch (e) { stale.push(id); }
  }
  if (stale.length) {
    try { await cmd(["HDEL", KEY, ...stale.slice(0, 500)]); } catch (e) {}
    stale.forEach((id) => delete byId[id]);
  }
  const rec = { days: 0, real: true, hist: [], n: 0, cats: { Resultado: { n: 0, h: 0 }, Golos: { n: 0, h: 0 }, "Ambas marcam": { n: 0, h: 0 } }, hi: { n: 0, h: 0 } };
  for (const m of finished) {
    const raw = byId[String(m.id)];
    if (!raw || m.hs == null) continue;
    let saved;
    try { saved = JSON.parse(raw); } catch (e) { continue; }
    rec.n++;
    rec.hist.push({ home: saved.home, away: saved.away, hs: m.hs, as: m.as, utc: saved.utc, tips: saved.tips.map((t) => ({ k: t.k, t: t.t, p: t.p, hit: ok(t.c, m.hs, m.as) })) });
    for (const t of saved.tips) {
      const hit = ok(t.c, m.hs, m.as);
      rec.cats[t.k].n++;
      if (hit) rec.cats[t.k].h++;
      if (t.p >= 70) { rec.hi.n++; if (hit) rec.hi.h++; }
    }
    if (saved.edge && saved.odds) {
      const res = m.hs > m.as ? 0 : m.hs === m.as ? 1 : 2;
      saved.edge.forEach((e, i) => {
        if (e >= 5 && saved.odds[i]) {
          rec.val = rec.val || { n: 0, h: 0, profit: 0 };
          rec.val.n++;
          if (i === res) { rec.val.h++; rec.val.profit += saved.odds[i] - 1; }
          else rec.val.profit -= 1;
        }
      });
      if (rec.val) rec.val.profit = Math.round(rec.val.profit * 100) / 100;
    }
  }
  rec.hist.sort((a, b) => (a.utc < b.utc ? 1 : -1));
  rec.hist = rec.hist.slice(0, 10);
  return rec.n ? rec : null;
};

// Cache partilhada entre instancias (sobrevive a deploys e arranques a frio).
exports.cacheGet = async (key) => {
  if (!exports.enabled()) return null;
  try { const v = await cmd(["GET", "bq:cache:" + key]); return v ? JSON.parse(v) : null; } catch (e) { return null; }
};
// Fechadura simples no Redis: true se esta instancia ficou com ela.
// Se o Redis falhar, devolve true para nao bloquear o site.
exports.tryLock = async (key, ttlSec) => {
  if (!exports.enabled()) return true;
  try {
    const r = await cmd(["SET", "bq:lock:" + key, String(Date.now()), "NX", "EX", String(ttlSec)]);
    return r === "OK";
  } catch (e) { return true; }
};
exports.cacheSet = async (key, data, ttlSec) => {
  if (!exports.enabled()) return;
  try { await cmd(["SET", "bq:cache:" + key, JSON.stringify(data), "EX", String(ttlSec)]); } catch (e) {}
};
