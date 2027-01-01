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

// Varios comandos num so pedido HTTP (pipeline do Upstash): poupa quota
// Redis quando guardamos/avaliamos dezenas de dicas de uma vez.
async function pipe(cmds) {
  if (!cmds.length) return [];
  const r = await fetch(URL_.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
  });
  if (!r.ok) throw new Error("redis " + r.status);
  return r.json();
}

exports.enabled = () => Boolean(URL_ && TOKEN);

// Guarda dicas de jogos ainda por comecar. Sobrescreve a versao anterior
// enquanto o jogo nao comeca (probabilidades e odds de mercado ficam as
// ultimas antes do apito); depois do inicio nunca mais e tocada, por isso
// o registo e mesmo pre-jogo. Antes era HSETNX e a primeira versao, muitas
// vezes sem odds, ficava para sempre e o lucro em unidades nunca acumulava.
exports.saveTips = async (matches) => {
  if (!exports.enabled()) return;
  // No maximo de 15 em 15 min, em pipeline (1 pedido HTTP). Sem isto eram
  // dezenas de comandos Redis em cada atualizacao, a comer a quota gratuita.
  try {
    const first = await cmd(["SET", "bq:tips:saved-at", String(Date.now()), "NX", "EX", "900"]);
    if (first !== "OK") return;
  } catch (e) { return; }
  const now = Date.now();
  const cmds = [];
  for (const m of matches) {
    if (!m.tips || Date.parse(m.utc) <= now) continue;
    const value = JSON.stringify({ utc: m.utc, home: m.home, away: m.away, tips: m.tips, prob: m.prob || null, odds: m.odds || null, edge: m.edge || null });
    cmds.push(["HSET", KEY, String(m.id), value]);
  }
  try { await pipe(cmds); } catch (e) {}
};

// Avalia as dicas guardadas e acumula o registo real.
// O resultado final fica guardado na propria dica: sem isto o registo so
// contava os jogos terminados dentro da janela atual (-3/+7 dias) e
// encolhia/resetava quando a janela avancava. "finished" deve trazer todos
// os resultados conhecidos (epoca inteira das ligas + tacas), para uma dica
// ser avaliada mesmo que ninguem visite o site durante dias.
const TARGET = 30; // jogos avaliados para o registo dizer alguma coisa
exports.record = async (finished, ok) => {
  if (!exports.enabled()) return null;
  let all;
  try { all = await cmd(["HGETALL", KEY]); } catch (e) { return null; }
  const byId = {};
  if (all) for (let i = 0; i < all.length; i += 2) {
    try { byId[all[i]] = JSON.parse(all[i + 1]); } catch (e) {}
  }
  // 1) Marcar resultados novos e persistir na hash.
  const updates = [];
  for (const m of finished || []) {
    const saved = byId[String(m.id)];
    if (!saved || saved.hs != null || m.hs == null || m.as == null) continue;
    saved.hs = m.hs; saved.as = m.as;
    updates.push(["HSET", KEY, String(m.id), JSON.stringify(saved)]);
  }
  if (updates.length) { try { await pipe(updates); } catch (e) {} }
  // 2) Retencao de 30 dias, depois de avaliar: nao apagar uma dica antiga
  // ainda por avaliar antes de tentar marcar o resultado dela.
  const stale = Object.keys(byId).filter((id) => {
    const t = Date.parse(byId[id].utc);
    return !t || Date.now() - t > 30 * 864e5;
  });
  if (stale.length) {
    try { await cmd(["HDEL", KEY, ...stale.slice(0, 500)]); } catch (e) {}
    stale.forEach((id) => delete byId[id]);
  }
  // 3) Agregar TODAS as dicas avaliadas guardadas (ultimos 30 dias).
  const rec = { days: 30, real: true, target: TARGET, hist: [], n: 0, pending: 0, cats: { Resultado: { n: 0, h: 0 }, Golos: { n: 0, h: 0 }, "Ambas marcam": { n: 0, h: 0 } }, hi: { n: 0, h: 0 } };
  for (const saved of Object.values(byId)) {
    if (saved.hs == null || saved.as == null) { rec.pending++; continue; }
    rec.n++;
    rec.hist.push({ home: saved.home, away: saved.away, hs: saved.hs, as: saved.as, utc: saved.utc, tips: saved.tips.map((t) => ({ k: t.k, t: t.t, p: t.p, hit: ok(t.c, saved.hs, saved.as) })) });
    for (const t of saved.tips) {
      if (!rec.cats[t.k]) continue;
      const hit = ok(t.c, saved.hs, saved.as);
      rec.cats[t.k].n++;
      if (hit) rec.cats[t.k].h++;
      if (t.p >= 70) { rec.hi.n++; if (hit) rec.hi.h++; }
    }
    if (saved.edge && saved.odds) {
      const res = saved.hs > saved.as ? 0 : saved.hs === saved.as ? 1 : 2;
      saved.edge.forEach((e, i) => {
        if (e >= 5 && saved.odds[i]) {
          rec.val = rec.val || { n: 0, h: 0, profit: 0 };
          rec.val.n++;
          if (i === res) { rec.val.h++; rec.val.profit += saved.odds[i] - 1; }
          else rec.val.profit -= 1;
        }
      });
    }
  }
  if (rec.val) rec.val.profit = Math.round(rec.val.profit * 100) / 100;
  rec.hist.sort((a, b) => (a.utc < b.utc ? 1 : -1));
  rec.hist = rec.hist.slice(0, 10);
  rec.missing = Math.max(0, TARGET - rec.n);
  // Devolve sempre o registo real (mesmo a zero): o cliente mostra-o a
  // acumular em vez do retrospectivo, sem inventar numeros.
  return rec;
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
