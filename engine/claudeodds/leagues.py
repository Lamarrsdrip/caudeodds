"""Every competition the engine knows, and where its free data lives."""
FOOTBALL = {
    # code: (name, country, football-data kind, ESPN slug, user-facing rank)
    "E0": ("Premier League", "England", "main", "eng.1", 1), "SP1": ("La Liga", "Spain", "main", "esp.1", 2),
    "I1": ("Serie A", "Italy", "main", "ita.1", 3), "D1": ("Bundesliga", "Germany", "main", "ger.1", 4),
    "F1": ("Ligue 1", "France", "main", "fra.1", 5), "N1": ("Eredivisie", "Netherlands", "main", "ned.1", 7),
    "P1": ("Primeira Liga", "Portugal", "main", "por.1", 8), "E1": ("Championship", "England", "main", "eng.2", 6),
    "B1": ("Pro League", "Belgium", "main", "bel.1", 9), "T1": ("Super Lig", "Turkey", "main", "tur.1", 10),
    "SC0": ("Premiership", "Scotland", "main", "sco.1", 11), "G1": ("Super League", "Greece", "main", "gre.1", 12),
    "SP2": ("La Liga 2", "Spain", "main", "esp.2", 13), "I2": ("Serie B", "Italy", "main", "ita.2", 14),
    "D2": ("2. Bundesliga", "Germany", "main", "ger.2", 15), "F2": ("Ligue 2", "France", "main", "fra.2", 16),
    "E2": ("League One", "England", "main", "eng.3", 17), "E3": ("League Two", "England", "main", "eng.4", 18),
    "EC": ("National League", "England", "main", "eng.5", 30), "SC1": ("Championship", "Scotland", "main", "sco.2", 31),
    "SC2": ("League One", "Scotland", "main", None, 32), "SC3": ("League Two", "Scotland", "main", None, 33),
    "BRA": ("Serie A", "Brazil", "BRA", "bra.1", 19), "ARG": ("Liga Profesional", "Argentina", "ARG", "arg.1", 20),
    "USA": ("MLS", "USA", "USA", "usa.1", 21), "MEX": ("Liga MX", "Mexico", "MEX", "mex.1", 22),
    "SWE": ("Allsvenskan", "Sweden", "SWE", "swe.1", 23), "NOR": ("Eliteserien", "Norway", "NOR", "nor.1", 24),
    "DEN": ("Superliga", "Denmark", "DNK", "den.1", 25), "AUT": ("Bundesliga", "Austria", "AUT", "aut.1", 26),
    "SUI": ("Super League", "Switzerland", "SWZ", None, 27), "JAP": ("J1 League", "Japan", "JPN", "jpn.1", 28),
    "POL": ("Ekstraklasa", "Poland", "POL", None, 29), "IRL": ("Premier Division", "Ireland", "IRL", "irl.1", 34),
    "ROM": ("Liga 1", "Romania", "ROU", "rou.1", 35), "FIN": ("Veikkausliiga", "Finland", "FIN", None, 36),
    "CHN": ("Super League", "China", "CHN", "chn.1", 37), "RUS": ("Premier League", "Russia", "RUS", "rus.1", 38),
}
BASKETBALL = {
    # code: (name, country, ESPN slug, rank, extra query, months in season)
    "NBA": ("NBA", "USA", "nba", 1, "", (10, 11, 12, 1, 2, 3, 4, 5, 6)),
    "WNBA": ("WNBA", "USA", "wnba", 2, "", (5, 6, 7, 8, 9, 10)),
    "NCAAB": ("NCAA Men", "USA", "mens-college-basketball", 3, "&groups=50", (11, 12, 1, 2, 3, 4)),
}
