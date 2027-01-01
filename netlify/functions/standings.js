const L = { PPL: "Liga Portugal", PL: "Premier League", PD: "La Liga", SA: "Serie A", BL1: "Bundesliga", FL1: "Ligue 1" };
const H = { "X-Auth-Token": process.env.FOOTBALL_DATA_KEY || "" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Ultima tabela boa conhecida por liga, nesta instancia. Se um pedido
// falhar (ex.: 429 do plano gratuito), serve-se esta em vez de a liga
// desaparecer da resposta.
const lastGood = {};
const get = async (c, n = 0) => {
  const r = await fetch("https://api.football-data.org/v4/competitions/" + c + "/standings", { headers: H });
  if (r.status === 429 && n < 2) { await sleep(7000); return get(c, n + 1); }
  if (!r.ok) throw new Error(r.status);
  return r.json();
};
exports.handler = async () => {
  const out = {};
  // Sequencial, nao em paralelo: 6 pedidos ao mesmo tempo estouram o
  // limite por minuto do plano gratuito e uma liga (a Bundesliga, em
  // pausa de inverno) ficava fora da resposta em silencio.
  for (const c of Object.keys(L)) {
    try {
      const s = await get(c);
      const t = (s.standings.find((x) => x.type === "TOTAL") || s.standings[0]).table;
      if (!t || !t.length) throw new Error("empty");
      out[c] = { name: L[c], table: t.map((x) => ({ p: x.position, t: x.team.shortName || x.team.name, c: x.team.crest, j: x.playedGames, v: x.won, e: x.draw, d: x.lost, dg: x.goalDifference, pts: x.points })) };
      lastGood[c] = out[c];
    } catch (e) {
      console.error("standings", c, e && e.message);
      if (lastGood[c]) out[c] = lastGood[c];
    }
  }
  const ok = Object.keys(out).length > 0;
  return { statusCode: ok ? 200 : 503, headers: { "Content-Type": "application/json", "Cache-Control": ok ? "public, max-age=120, s-maxage=600, stale-while-revalidate=86400" : "no-store" }, body: JSON.stringify(out) };
};
