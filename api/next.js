const store = require("../lib/store");

const C = ["PPL", "PL", "PD", "SA", "BL1", "FL1", "CL"];
const B = "https://api.football-data.org/v4";
const H = { "X-Auth-Token": process.env.FOOTBALL_DATA_KEY || "" };
const day = (o) => new Date(Date.now() + o * 864e5).toISOString().slice(0, 10);

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const cached = await store.cacheGet("next-v3");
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
        [line.home, line.away].forEach((t) => {
          if (!out[t]) out[t] = line;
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
        if (!out[t] || g.utc < out[t].utc) out[t] = g;
      });
    });
    await store.cacheSet("next-v3", { at: Date.now(), data: out }, 86400);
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
