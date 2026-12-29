"""Every competition the engine knows, and where its free data lives."""
FOOTBALL = {
    # code: (name, country, football-data kind, SportScore name, user-facing rank)
    "E0": ("Premier League", "England", "main", "english-premier-league", 1), "SP1": ("La Liga", "Spain", "main", "spanish-la-liga", 2),
    "I1": ("Serie A", "Italy", "main", "italian-serie-a", 3), "D1": ("Bundesliga", "Germany", "main", "bundesliga", 4),
    "F1": ("Ligue 1", "France", "main", "french-ligue-1", 5), "N1": ("Eredivisie", "Netherlands", "main", "netherlands-eredivisie", 7),
    "P1": ("Primeira Liga", "Portugal", "main", "portuguese-primeria-liga", 8), "E1": ("Championship", "England", "main", "english-football-league-championship", 6),
    "B1": ("Pro League", "Belgium", "main", "belgian-pro-league", 9), "T1": ("Super Lig", "Turkey", "main", "turkish-super-league", 10),
    "SC0": ("Premiership", "Scotland", "main", "scottish-premiership", 11), "G1": ("Super League", "Greece", "main", "greek-super-league", 12),
    "SP2": ("La Liga 2", "Spain", "main", "spanish-segunda-division", 13), "I2": ("Serie B", "Italy", "main", "italian-serie-b", 14),
    "D2": ("2. Bundesliga", "Germany", "main", "german-bundesliga-2", 15), "F2": ("Ligue 2", "France", "main", "french-ligue-2", 16),
    "E2": ("League One", "England", "main", "english-football-league-one", 17), "E3": ("League Two", "England", "main", "english-football-league-two", 18),
    "EC": ("National League", "England", "main", "english-national-league", 30), "SC1": ("Championship", "Scotland", "main", "scottish-championship", 31),
    "SC2": ("League One", "Scotland", "main", "scottish-league-one", 32), "SC3": ("League Two", "Scotland", "main", "scottish-league-two", 33),
    "BRA": ("Serie A", "Brazil", "BRA", "brazilian-serie-a", 19), "ARG": ("Liga Profesional", "Argentina", "ARG", "argentina-division-1", 20),
    "USA": ("MLS", "USA", "USA", "united-states-major-league-soccer", 21), "MEX": ("Liga MX", "Mexico", "MEX", "mexico-liga-mx", 22),
    "SWE": ("Allsvenskan", "Sweden", "SWE", "sweden-allsvenskan", 23), "NOR": ("Eliteserien", "Norway", "NOR", "norwegian-eliteserien", 24),
    "DEN": ("Superliga", "Denmark", "DNK", "danish-superliga", 25), "AUT": ("Bundesliga", "Austria", "AUT", "austrian-bundesliga", 26),
    "SUI": ("Super League", "Switzerland", "SWZ", "switzerland-super-league", 27), "JAP": ("J1 League", "Japan", "JPN", "japanese-j1-league", 28),
    "POL": ("Ekstraklasa", "Poland", "POL", "pko-bank-polski-ekstraklasa", 29), "IRL": ("Premier Division", "Ireland", "IRL", "ireland-premier-division", 34),
    "ROM": ("Liga 1", "Romania", "ROU", "romanian-super-liga", 35), "FIN": ("Veikkausliiga", "Finland", "FIN", "finnish-veikkausliiga", 36),
    "CHN": ("Super League", "China", "CHN", "chinese-football-super-league", 37), "RUS": ("Premier League", "Russia", "RUS", "russian-premier-league", 38),
}
BASKETBALL = {
    # code: (name, country, SportScore name, rank, months in season)
    "NBA": ("NBA", "USA", "national-basketball-association", 1, (10, 11, 12, 1, 2, 3, 4, 5, 6)),
    "WNBA": ("WNBA", "USA", "womens-national-basketball-association", 2, (5, 6, 7, 8, 9, 10)),
    "NCAAB": ("NCAA Men", "USA", "national-collegiate-athletic-association", 3, (11, 12, 1, 2, 3, 4)),
}
