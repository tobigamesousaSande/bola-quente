const store = require("../lib/store");

const C = ["PPL", "PL", "PD", "SA", "BL1", "FL1", "CL"];
const B = "https://api.football-data.org/v4";
const H = { "X-Auth-Token": process.env.FOOTBALL_DATA_KEY || "" };
const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);

const LEAGUE = {
  PPL: "Liga Portugal",
  PL: "Premier League",
  PD: "La Liga",
  SA: "Serie A",
  BL1: "Bundesliga",
  FL1: "Ligue 1",
};

// Ultimos 5 jogos de cada equipa a partir dos resultados da epoca
// inteira, nao so da janela de 7 dias: numa pausa (ex. Bundesliga no
// inverno) a janela nao tem jogos terminados e a pagina da equipa
// ficava sem forma nem ultimos jogos. Reutiliza a cache "fin2:" que o
// modelo ja mantem; so vai a fonte (sequencial, com retry no 429) se
// a cache estiver fria. Cada jogo leva data e competicao para a
// pagina da equipa o poder juntar, por data, aos jogos de taca e
// europeias terminados que ja vem em /api/matches (sem pedidos novos).
async function recentByTeam() {
  const out = {};
  for (const c of C.filter((x) => x !== "CL")) {
    try {
      let d = await store.cacheGet("fin2:" + c);
      if (!d || !d.matches) {
        for (let i = 0; i < 3; i++) {
          const r = await fetch(`${B}/competitions/${c}/matches?status=FINISHED`, { headers: H });
          if (r.status === 429) { await new Promise((res) => setTimeout(res, 8000)); continue; }
          if (!r.ok) throw new Error(r.status);
          d = await r.json();
          break;
        }
        if (!d || !d.matches) continue;
        await store.cacheSet("fin2:" + c, d, 6 * 3600);
      }
      const F = d.matches
        .filter((x) => x.score && x.score.fullTime && x.score.fullTime.home != null)
        .sort((a, b) => (a.utcDate < b.utcDate ? 1 : -1));
      F.forEach((x) => {
        const hn = x.homeTeam.shortName || x.homeTeam.name;
        const an = x.awayTeam.shortName || x.awayTeam.name;
        const game = {
          utc: x.utcDate,
          home: hn,
          away: an,
          hs: x.score.fullTime.home,
          as: x.score.fullTime.away,
          comp: LEAGUE[c] || c,
        };
        [hn, an].forEach((t) => {
          const list = (out[t] = out[t] || []);
          if (list.length < 5) list.push(game);
        });
      });
    } catch (e) {}
  }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("next-v6");
  if (cached && cached.at && Date.now() - cached.at < 6 * 3600e3) {
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");
    res.end(JSON.stringify(cached.data));
    return;
  }
  try {
    let r;
    for (let i = 0; i < 3; i++) {
      r = await fetch(
        `${B}/matches?competitions=${C.join(",")}&dateFrom=${day(0)}&dateTo=${day(10)}`,
        { headers: H }
      );
      if (r.status !== 429) break;
      await new Promise((res) => setTimeout(res, 8000));
    }
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    const out = {};
    (d.matches || [])
      .filter((m) => m.status !== "FINISHED" && m.status !== "CANCELLED")
      .sort((a, b) => (a.utcDate < b.utcDate ? -1 : 1))
      .forEach((m) => {
        const line = {
          utc: m.utcDate,
          home: m.homeTeam.shortName || m.homeTeam.name,
          away: m.awayTeam.shortName || m.awayTeam.name,
          league: m.competition.name,
        };
        // Calendario completo da janela de 10 dias por equipa, nao so
        // o jogo seguinte (pagina da equipa mostra todos).
        [line.home, line.away].forEach((t) => {
          (out[t] = out[t] || []).push(line);
        });
      });
    // Taça da Liga: a fonte gratuita não a tem. Jogos confirmados à mão.
    const manual = [
      { utc: "2027-01-05T20:15:00Z", home: "Porto", away: "SL Benfica", league: "Taça da Liga" },
      { utc: "2027-01-06T20:15:00Z", home: "Sporting CP", away: "Famalicão", league: "Taça da Liga" },
      { utc: "2027-01-03T15:30:00Z", home: "Farense", away: "Académica", league: "Taça de Portugal" },
      { utc: "2027-01-03T18:00:00Z", home: "Gil Vicente", away: "Braga", league: "Taça de Portugal" },
    ];
    manual.forEach((g) => {
      if (new Date(g.utc) < new Date()) return;
      [g.home, g.away].forEach((t) => {
        const list = (out[t] = out[t] || []);
        const dup = list.some((x) => x.home === g.home && x.away === g.away && x.utc.slice(0, 10) === g.utc.slice(0, 10));
        if (!dup) list.push(g);
      });
    });
    Object.values(out).forEach((list) => {
      list.sort((a, b) => (a.utc < b.utc ? -1 : 1));
      list.splice(8);
    });
    out._recent = await recentByTeam();
    await store.cacheSet("next-v6", { at: Date.now(), data: out }, 86400);
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");
    res.end(JSON.stringify(out));
  } catch (e) {
    if (cached && cached.data) {
      res.end(JSON.stringify(cached.data));
      return;
    }
    console.error("api/next:", e);
    res.statusCode = 502;
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ error: "servico indisponivel" }));
  }
};
