module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  const key = process.env.APIFOOTBALL_KEY;
  if (!key) {
    res.end(JSON.stringify({ key: false }));
    return;
  }
  try {
    const r = await fetch(
      "https://v3.football.api-sports.io/fixtures?league=96&season=2025&from=2026-12-28&to=2027-01-10",
      { headers: { "x-apisports-key": key } }
    );
    const d = await r.json();
    res.end(
      JSON.stringify({
        key: true,
        status: r.status,
        results: d.results,
        errors: d.errors,
        first: (d.response || []).slice(0, 3).map((f) => ({
          date: f.fixture.date,
          home: f.teams.home.name,
          away: f.teams.away.name,
        })),
      })
    );
  } catch (e) {
    res.end(JSON.stringify({ key: true, error: String(e) }));
  }
};
