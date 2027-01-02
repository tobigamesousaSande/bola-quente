const store = require("./store");
const odds = require("./odds");
const cups = require("./cups");
const live = require("./live");
const injuries = require("./injuries");
const C = ["PPL", "PL", "PD", "SA", "BL1", "FL1", "CL"];
const B = "https://api.football-data.org/v4";
const H = { "X-Auth-Token": process.env.FOOTBALL_DATA_KEY || "" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cache = {};
const cached = async (key, ttl, fn) => {
  const now = Date.now();
  if (cache[key] && now - cache[key].at < ttl) return cache[key].data;
  const data = await fn();
  cache[key] = { at: now, data };
  return data;
};
const j = async (u, n = 0) => {
  const r = await fetch(B + u, { headers: H });
  if (r.status === 429 && n < 2) { await sleep(7000); return j(u, n + 1); }
  if (!r.ok) throw new Error(r.status);
  return r.json();
};
const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);
const FA = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const po = (l, k) => Math.exp(-l) * Math.pow(l, k) / FA[k];
const cl = (x, a, b) => Math.min(b, Math.max(a, x));
const ok = (c, h, a) => ({ "1": h > a, "2": a > h, "1X": h >= a, "X2": a >= h, "o1.5": h + a > 1, "o2.5": h + a > 2, "o3.5": h + a > 3, "u2.5": h + a < 3, "u3.5": h + a < 4, y: h > 0 && a > 0, n: !(h > 0 && a > 0) })[c];
const add = (S, m) => {
  const a = S.t[m.h] || (S.t[m.h] = { gf: 0, ga: 0, n: 0, l: [], hgf: 0, hga: 0, hn: 0, agf: 0, aga: 0, an: 0 });
  const b = S.t[m.a] || (S.t[m.a] = { gf: 0, ga: 0, n: 0, l: [], hgf: 0, hga: 0, hn: 0, agf: 0, aga: 0, an: 0 });
  a.gf += m.hs; a.ga += m.as; a.n++; a.l.push([m.hs, m.as]);
  a.hgf += m.hs; a.hga += m.as; a.hn++;
  b.gf += m.as; b.ga += m.hs; b.n++; b.l.push([m.as, m.hs]);
  b.agf += m.as; b.aga += m.hs; b.an++;
  S.hg += m.hs; S.ag += m.as; S.n++;
};
const predict = (S, h, a, hn, an, inj) => {
  const A = S.t[h], D = S.t[a];
  if (!A || !D || A.n < 3 || D.n < 3 || S.n < 10) return null;
  const aH = S.hg / S.n, aA = S.ag / S.n, g = (aH + aA) / 2, K = 4;
  const att = (t) => (t.gf + K * g) / (t.n + K) / g, def = (t) => (t.ga + K * g) / (t.n + K) / g;
  // Forca separada casa/fora, misturada 50/50 com a geral para nao exagerar
  // com amostras pequenas.
  const attH = (t) => 0.5 * att(t) + 0.5 * ((t.hgf + K * aH) / (t.hn + K) / aH);
  const defH = (t) => 0.5 * def(t) + 0.5 * ((t.hga + K * aA) / (t.hn + K) / aA);
  const attA = (t) => 0.5 * att(t) + 0.5 * ((t.agf + K * aA) / (t.an + K) / aA);
  const defA = (t) => 0.5 * def(t) + 0.5 * ((t.aga + K * aH) / (t.an + K) / aH);
  const fo = (t, i) => {
    const l = t.l.slice(-5); if (l.length < 3) return 1;
    const x = l.reduce((s, v) => s + v[i], 0) / l.length, base = (i ? t.ga : t.gf) / t.n;
    return cl(1 + 0.25 * ((x + 0.3) / (base + 0.3) - 1), 0.85, 1.15);
  };
  let lh = cl(aH * attH(A) * fo(A, 0) * defA(D) * fo(D, 1), 0.3, 3.5);
  let la = cl(aA * attA(D) * fo(D, 0) * defH(A) * fo(A, 1), 0.3, 3.5);
  // Baixas (lesoes/castigos, so hoje/amanha via API gratuita): ajuste
  // pequeno e conservador. Cada baixa tira ~1.2% ao ataque da propria
  // equipa e da ~0.8% ao ataque adversario, com teto. As odds das casas
  // ja refletem isto, por isso nada de ajustes grandes.
  if (inj) {
    lh = cl(lh * cl(1 - 0.012 * inj[0] + 0.008 * inj[1], 0.93, 1.04), 0.3, 3.5);
    la = cl(la * cl(1 - 0.012 * inj[1] + 0.008 * inj[0], 0.93, 1.04), 0.3, 3.5);
  }
  let p1 = 0, px = 0, p2 = 0, o15 = 0, o25 = 0, o35 = 0, bt = 0, tot = 0;
  for (let i = 0; i <= 8; i++) for (let k = 0; k <= 8; k++) {
    let p = po(lh, i) * po(la, k);
    const rho = -0.1;
    if (i === 0 && k === 0) p *= 1 - lh * la * rho;
    else if (i === 0 && k === 1) p *= 1 + lh * rho;
    else if (i === 1 && k === 0) p *= 1 + la * rho;
    else if (i === 1 && k === 1) p *= 1 - rho;
    tot += p;
    if (i > k) p1 += p; else if (i === k) px += p; else p2 += p;
    if (i + k > 1) o15 += p; if (i + k > 2) o25 += p; if (i + k > 3) o35 += p;
    if (i > 0 && k > 0) bt += p;
  }
  p1 /= tot; px /= tot; p2 /= tot; o15 /= tot; o25 /= tot; o35 /= tot; bt /= tot;
  // Calibracao: o modelo cru e confiante demais. Encolher o 1X2 em
  // direcao as taxas base (casa ~45%, empate ~26%, fora ~29%).
  p1 = 0.7 * p1 + 0.3 * 0.45; px = 0.7 * px + 0.3 * 0.26; p2 = 0.7 * p2 + 0.3 * 0.29;
  const ps = p1 + px + p2; p1 /= ps; px /= ps; p2 /= ps;
  const w = Math.max(p1, p2), r = (x) => Math.round(x * 100);
  let res;
  if (w >= 0.5) res = p1 >= p2 ? ["1", "Vitória do " + hn, p1] : ["2", "Vitória do " + an, p2];
  else res = p1 >= p2 ? ["1X", "Dupla hipótese 1X (" + hn + " ou empate)", p1 + px] : ["X2", "Dupla hipótese X2 (empate ou " + an + ")", p2 + px];
  const G = [["o1.5", "Mais de 1.5 golos", o15], ["o2.5", "Mais de 2.5 golos", o25], ["o3.5", "Mais de 3.5 golos", o35], ["u2.5", "Menos de 2.5 golos", 1 - o25], ["u3.5", "Menos de 3.5 golos", 1 - o35]];
  const gl = G.filter((x) => x[2] >= 0.58 && x[2] <= 0.82).sort((x, y) => y[2] - x[2])[0] || G.slice().sort((x, y) => y[2] - x[2])[0];
  const bb = bt >= 0.5 ? ["y", "Sim", bt] : ["n", "Não", 1 - bt];
  return {
    prob: [p1 * 100, px * 100, p2 * 100], xg: [lh, la], goals: { o15: r(o15), o25: r(o25), o35: r(o35) }, btts: r(bt),
    tips: [{ k: "Resultado", c: res[0], t: res[1], p: r(res[2]) }, { k: "Golos", c: gl[0], t: gl[1], p: r(gl[2]) }, { k: "Ambas marcam", c: bb[0], t: bb[1], p: r(bb[2]) }],
  };
};
const form = (t) => (t ? t.l.slice(-5).map((v) => (v[0] > v[1] ? "V" : v[0] < v[1] ? "D" : "E")).join("") : "");
const p2 = (n) => String(n).padStart(2, "0");
exports.run = async () => {
  const win = await j(`/matches?competitions=${C.join(",")}&dateFrom=${day(-3)}&dateTo=${day(7)}`);
  let inj = null;
  try { inj = await injuries.injuryCounts(); } catch (e) {}
  const since = Date.now() - 14 * 864e5;
  const rec = { days: 14, n: 0, cats: { Resultado: { n: 0, h: 0 }, Golos: { n: 0, h: 0 }, "Ambas marcam": { n: 0, h: 0 } }, hi: { n: 0, h: 0 } };
  const ST = {}, FIN = {};
  await Promise.all(C.map(async (c) => {
    try {
      const d = await cached("fin2:" + c, 3600e3, async () => {
        // Cache com timestamp e validade longa: se a API falhar (429),
        // usa a ultima versao boa em vez de deixar a liga sem
        // probabilidades nem ultimos jogos.
        const hit = await store.cacheGet("fin2:" + c);
        const stale = hit && hit.data ? hit.data : hit;
        if (hit && hit.at && Date.now() - hit.at < 6 * 3600e3) return hit.data;
        try {
          const fresh = await j(`/competitions/${c}/matches?status=FINISHED`);
          await store.cacheSet("fin2:" + c, { at: Date.now(), data: fresh }, 7 * 86400);
          return fresh;
        } catch (e) {
          if (stale) return stale;
          throw e;
        }
      });
      const F = d.matches.filter((x) => x.score.fullTime.home != null).map((x) => ({ id: x.id, utc: x.utcDate, h: x.homeTeam.id, a: x.awayTeam.id, hn: x.homeTeam.shortName || x.homeTeam.name, an: x.awayTeam.shortName || x.awayTeam.name, hs: x.score.fullTime.home, as: x.score.fullTime.away })).sort((a, b) => (a.utc < b.utc ? -1 : 1));
      const S = { t: {}, hg: 0, ag: 0, n: 0 };
      F.forEach((m) => {
        if (Date.parse(m.utc) >= since) {
          const p = predict(S, m.h, m.a, m.hn, m.an);
          if (p) {
            rec.n++;
            p.tips.forEach((t) => { const hit = ok(t.c, m.hs, m.as); rec.cats[t.k].n++; if (hit) rec.cats[t.k].h++; if (t.p >= 70) { rec.hi.n++; if (hit) rec.hi.h++; } });
          }
        }
        add(S, m);
      });
      ST[c] = S; FIN[c] = F;
    } catch (e) {}
  }));
  const ALLF = Object.values(FIN).flat().sort((a, b) => (a.utc < b.utc ? -1 : 1));
  const out = win.matches.map((x) => {
    const c = x.competition.code, S = ST[c], h = x.homeTeam.id, a = x.awayTeam.id;
    const hn = x.homeTeam.shortName || x.homeTeam.name, an = x.awayTeam.shortName || x.awayTeam.name;
    const injC = injuries.forMatch(inj, x.utcDate, hn, an);
    const md = (S && predict(S, h, a, hn, an, injC)) || {};
    const F = FIN[c] || []; let h2h = ""; const h2hl = [], rh = [], ra = [];
    for (let i = ALLF.length - 1; i >= 0 && h2hl.length < 5; i--) {
      const m = ALLF[i];
      const line0 = `${m.hn} ${m.hs}–${m.as} ${m.an}`;
      if ((m.h === h && m.a === a) || (m.h === a && m.a === h)) {
        if (!h2h) { const d = new Date(m.utc); h2h = `${line0} (${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)})`; }
        h2hl.push(line0);
      }
    }
    for (let i = F.length - 1; i >= 0; i--) {
      const m = F[i];
      const line = `${m.hn} ${m.hs}–${m.as} ${m.an}`;
      if (rh.length < 5 && (m.h === h || m.a === h)) rh.push(line);
      if (ra.length < 5 && (m.h === a || m.a === a)) ra.push(line);
      if (h2hl.length >= 5 && rh.length >= 5 && ra.length >= 5) break;
    }
    // A janela pode vir atrasada (jogo terminado ainda TIMED); se o
    // resultado ja esta nos terminados da liga, manda esse.
    const fin = F.find((m) => m.id === x.id);
    return { id: x.id, comp: x.competition.name, utc: x.utcDate, status: fin ? "FINISHED" : x.status, minute: x.minute || null, hc: x.homeTeam.crest || null, ac: x.awayTeam.crest || null, home: hn, away: an, hs: fin ? fin.hs : x.score.fullTime.home, as: fin ? fin.as : x.score.fullTime.away, prob: md.prob || null, xg: md.xg || null, goals: md.goals || null, btts: md.btts != null ? md.btts : null, tips: md.tips || null, fh: form(S && S.t[h]), fa: form(S && S.t[a]), h2h, h2hl, rh, ra, inj: injC && (injC[0] || injC[1]) ? injC : null };
  });
  if (process.env.ODDS_API_KEY) {
    for (const m of out) {
      if (m.status === "FINISHED" || !m.prob) continue;
      const o = await odds.forMatch(m.comp, m.home, m.away);
      if (o && o.h) {
        const implied = [100 / o.h, o.d ? 100 / o.d : 0, o.a ? 100 / o.a : 0];
        const sum = implied[0] + implied[1] + implied[2];
        m.odds = [o.h, o.d, o.a].map((x) => (x ? Math.round(x * 100) / 100 : null));
        m.edge = m.prob.map((p, i) => Math.round(p - (implied[i] / sum) * 100));
      }
    }
  }
  try {
    const extra = await cups.cupMatches();
    const seen = new Set(out.map((m) => m.home + "|" + m.away + "|" + m.utc.slice(0, 10)));
    // nome -> forca, para prever jogos de taca entre equipas das ligas
    const byName = {};
    Object.entries(ST).filter(([c]) => c !== "CL").forEach(([c, S]) => {
      (FIN[c] || []).forEach((m) => {
        byName[m.hn] = { S, id: m.h, F: FIN[c] };
        byName[m.an] = { S, id: m.a, F: FIN[c] };
      });
    });
    extra.forEach((m) => {
      if (seen.has(m.home + "|" + m.away + "|" + m.utc.slice(0, 10))) return;
      const H = byName[m.home], A = byName[m.away];
      if (H && A && H.S === A.S) {
        const injC = injuries.forMatch(inj, m.utc, m.home, m.away);
        const md = predict(H.S, H.id, A.id, m.home, m.away, injC);
        if (injC && (injC[0] || injC[1])) m.inj = injC;
        if (md) {
          m.prob = md.prob; m.xg = md.xg; m.goals = md.goals; m.btts = md.btts; m.tips = md.tips;
          m.fh = form(H.S.t[H.id]); m.fa = form(A.S.t[A.id]);
          m.rh = []; m.ra = []; m.h2hl = [];
          for (let i = H.F.length - 1; i >= 0; i--) {
            const x = H.F[i], line = `${x.hn} ${x.hs}–${x.as} ${x.an}`;
            if (m.rh.length < 5 && (x.h === H.id || x.a === H.id)) m.rh.push(line);
            if (m.ra.length < 5 && (x.h === A.id || x.a === A.id)) m.ra.push(line);
            if (m.h2hl.length < 5 && ((x.h === H.id && x.a === A.id) || (x.h === A.id && x.a === H.id))) m.h2hl.push(line);
          }
        }
      }
      out.push(m);
    });
    const crest = {};
    out.forEach((m) => {
      if (m.hc) crest[m.home] = m.hc;
      if (m.ac) crest[m.away] = m.ac;
    });
    out.forEach((m) => {
      if (!m.hc && crest[m.home]) m.hc = crest[m.home];
      if (!m.ac && crest[m.away]) m.ac = crest[m.away];
    });
    out.sort((a, b) => (a.utc < b.utc ? -1 : 1));
  } catch (e) {}
  try {
    const now = Date.now();
    const playing = out.some((m) => {
      const s = Date.parse(m.utc);
      return m.status !== "FINISHED" && s <= now && now - s < 3 * 3600e3;
    });
    if (playing) {
      const scores = await live.liveScores();
      const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      const byKey = {};
      Object.entries(scores).forEach(([k, v]) => {
        const [h, a] = k.split("|");
        byKey[norm(h) + "|" + norm(a)] = v;
      });
      out.forEach((m) => {
        const hit = byKey[norm(m.home) + "|" + norm(m.away)];
        if (hit && m.status !== "FINISHED") {
          m.hs = hit.hs; m.as = hit.as; m.minute = hit.min; m.status = "IN_PLAY";
        }
      });
    }
  } catch (e) {}
  // Guardar dicas (ligas + tacas, so jogos por comecar) e avaliar o registo
  // real com TODOS os resultados conhecidos da epoca, nao so os da janela:
  // assim o registo acumula e nao reseta quando a janela avanca.
  try { await store.saveTips(out); } catch (e) {}
  let real = null;
  try {
    const finishedAll = ALLF.concat(out.filter((m) => m.status === "FINISHED"));
    real = await store.record(finishedAll, ok);
  } catch (e) {}
  out.sort((a, b) => (a.utc < b.utc ? -1 : 1));
  if (out.length) out[0].rec = real || rec;
  return out;
};
