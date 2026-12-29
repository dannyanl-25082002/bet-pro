import { db, sportsTable, leaguesTable, teamsTable, eventsTable, marketsTable, oddsTable, usersTable, userPaymentBalancesTable, settingsTable } from "@workspace/db";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";

async function seed() {
  // Este seed crea datos ficticios y solo puede ejecutarse en bases explícitamente no productivas.
  // No existe un override que permita habilitarlo en producción.
  const seedEnvironment = process.env.NODE_ENV;
  if (seedEnvironment !== "development" && seedEnvironment !== "test") {
    console.error("Seed bloqueado: define NODE_ENV=development o NODE_ENV=test y usa una base de datos aislada. Para inicializar el superadministrador utiliza el bootstrap seguro.");
    process.exit(1);
  }
  console.log("Seeding database...");

  // Sports
  const insertedSports = await db.insert(sportsTable).values([
    { name: "Fútbol", slug: "futbol", icon: "⚽", isActive: true },
    { name: "Baloncesto", slug: "baloncesto", icon: "🏀", isActive: true },
    { name: "Béisbol", slug: "beisbol", icon: "⚾", isActive: true },
    { name: "Tenis", slug: "tenis", icon: "🎾", isActive: true },
    { name: "Voleibol", slug: "voleibol", icon: "🏐", isActive: true },
    { name: "Boxeo", slug: "boxeo", icon: "🥊", isActive: true },
    { name: "MMA", slug: "mma", icon: "🥋", isActive: true },
    { name: "Fórmula 1", slug: "formula1", icon: "🏎️", isActive: true },
  ]).returning().onConflictDoNothing();

  const sports = await db.select().from(sportsTable);
  console.log(`Created ${insertedSports.length} sports; ${sports.length} available`);

  // Las migraciones pueden haber insertado el catálogo antes del seed. Reutiliza
  // los registros existentes en lugar de abortar toda la preparación de CI.
  const futbol = sports.find(s => s.slug === "futbol");
  const baloncesto = sports.find(s => s.slug === "baloncesto");
  const beisbol = sports.find(s => s.slug === "beisbol");
  if (!futbol || !baloncesto || !beisbol) throw new Error("Faltan deportes base para completar el seed de pruebas");

  // Leagues
  const leagues = await db.insert(leaguesTable).values([
    { name: "Premier League", sportId: futbol.id, country: "Inglaterra", isActive: true },
    { name: "La Liga", sportId: futbol.id, country: "España", isActive: true },
    { name: "Serie A", sportId: futbol.id, country: "Italia", isActive: true },
    { name: "Bundesliga", sportId: futbol.id, country: "Alemania", isActive: true },
    { name: "Ligue 1", sportId: futbol.id, country: "Francia", isActive: true },
    { name: "Liga Cubana de Fútbol", sportId: futbol.id, country: "Cuba", isActive: true },
    { name: "NBA", sportId: baloncesto.id, country: "EE.UU.", isActive: true },
    { name: "Liga Cubana de Béisbol", sportId: beisbol.id, country: "Cuba", isActive: true },
  ]).returning();

  console.log(`Created ${leagues.length} leagues`);

  const [premierLeague, laLiga] = leagues;
  const nba = leagues.find(l => l.name === "NBA")!;

  // Teams
  const teams = await db.insert(teamsTable).values([
    // Premier League
    { name: "Manchester City", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    { name: "Arsenal", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    { name: "Liverpool", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    { name: "Chelsea", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    { name: "Tottenham", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    { name: "Manchester United", sportId: futbol.id, leagueId: premierLeague.id, country: "Inglaterra" },
    // La Liga
    { name: "Real Madrid", sportId: futbol.id, leagueId: laLiga.id, country: "España" },
    { name: "Barcelona", sportId: futbol.id, leagueId: laLiga.id, country: "España" },
    { name: "Atletico Madrid", sportId: futbol.id, leagueId: laLiga.id, country: "España" },
    { name: "Sevilla FC", sportId: futbol.id, leagueId: laLiga.id, country: "España" },
    // NBA
    { name: "Los Angeles Lakers", sportId: baloncesto.id, leagueId: nba.id, country: "EE.UU." },
    { name: "Golden State Warriors", sportId: baloncesto.id, leagueId: nba.id, country: "EE.UU." },
    { name: "Miami Heat", sportId: baloncesto.id, leagueId: nba.id, country: "EE.UU." },
    { name: "Boston Celtics", sportId: baloncesto.id, leagueId: nba.id, country: "EE.UU." },
  ]).returning();

  console.log(`Created ${teams.length} teams`);

  const mancity = teams.find(t => t.name === "Manchester City")!;
  const arsenal = teams.find(t => t.name === "Arsenal")!;
  const liverpool = teams.find(t => t.name === "Liverpool")!;
  const chelsea = teams.find(t => t.name === "Chelsea")!;
  const realMadrid = teams.find(t => t.name === "Real Madrid")!;
  const barcelona = teams.find(t => t.name === "Barcelona")!;
  const lakers = teams.find(t => t.name === "Los Angeles Lakers")!;
  const warriors = teams.find(t => t.name === "Golden State Warriors")!;

  // Events
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const dayAfter = new Date(now.getTime() + 48 * 60 * 60 * 1000);
  const inThreeDays = new Date(now.getTime() + 72 * 60 * 60 * 1000);
  const inOneHour = new Date(now.getTime() + 60 * 60 * 1000);
  const inTwoHours = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  const events = await db.insert(eventsTable).values([
    { sportId: futbol.id, leagueId: premierLeague.id, homeTeamId: mancity.id, awayTeamId: arsenal.id, startTime: inOneHour, status: "live" as const, homeScore: 1, awayScore: 0, isFeatured: true },
    { sportId: futbol.id, leagueId: premierLeague.id, homeTeamId: liverpool.id, awayTeamId: chelsea.id, startTime: inTwoHours, status: "live" as const, homeScore: 2, awayScore: 1, isFeatured: true },
    { sportId: futbol.id, leagueId: laLiga.id, homeTeamId: realMadrid.id, awayTeamId: barcelona.id, startTime: tomorrow, status: "upcoming" as const, isFeatured: true },
    { sportId: baloncesto.id, leagueId: nba.id, homeTeamId: lakers.id, awayTeamId: warriors.id, startTime: dayAfter, status: "upcoming" as const, isFeatured: true },
    { sportId: futbol.id, leagueId: premierLeague.id, homeTeamId: arsenal.id, awayTeamId: liverpool.id, startTime: inThreeDays, status: "upcoming" as const, isFeatured: false },
  ]).returning();

  console.log(`Created ${events.length} events`);

  // Markets and Odds
  for (const event of events) {
    const isFootball = event.sportId === futbol.id;
    const [market1] = await db.insert(marketsTable).values({ eventId: event.id, type: "winner", name: "Resultado Final", isActive: true }).returning();
    const [market2] = await db.insert(marketsTable).values({ eventId: event.id, type: "over_under", name: isFootball ? "Total Goles" : "Total Puntos", isActive: true }).returning();
    const [market3] = await db.insert(marketsTable).values({ eventId: event.id, type: "double_chance", name: "Doble Oportunidad", isActive: true }).returning();

    // Winner odds
    await db.insert(oddsTable).values([
      { marketId: market1.id, label: "Local", value: String((Math.random() * 2 + 1.2).toFixed(2)) },
      { marketId: market1.id, label: "Empate", value: String((Math.random() * 1.5 + 2.8).toFixed(2)) },
      { marketId: market1.id, label: "Visitante", value: String((Math.random() * 2 + 1.5).toFixed(2)) },
    ]);

    // Over/Under
    const overValue = isFootball ? "2.5" : "210.5";
    await db.insert(oddsTable).values([
      { marketId: market2.id, label: `Más de ${overValue}`, value: String((Math.random() * 0.5 + 1.7).toFixed(2)) },
      { marketId: market2.id, label: `Menos de ${overValue}`, value: String((Math.random() * 0.5 + 1.7).toFixed(2)) },
    ]);

    // Double Chance (football only)
    if (isFootball) {
      await db.insert(oddsTable).values([
        { marketId: market3.id, label: "Local o Empate", value: String((Math.random() * 0.3 + 1.2).toFixed(2)) },
        { marketId: market3.id, label: "Empate o Visitante", value: String((Math.random() * 0.5 + 1.4).toFixed(2)) },
        { marketId: market3.id, label: "Local o Visitante", value: String((Math.random() * 0.2 + 1.05).toFixed(2)) },
      ]);
    }
  }

  console.log("Markets and odds created");

  // Admin user: la contraseña viene de SEED_ADMIN_PASSWORD o se genera al azar y se muestra una sola vez.
  const generatedAdminPassword = process.env.SEED_ADMIN_PASSWORD ? null : crypto.randomBytes(12).toString("base64url");
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || generatedAdminPassword!;
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || "admin@betpro.cu").trim().toLowerCase();
  const passwordHash = await bcrypt.hash(adminPassword, 12);
  await db.insert(usersTable).values({
    name: "Administrador",
    username: "admin",
    email: adminEmail,
    phone: "5300000001",
    passwordHash,
    role: "admin" as const,
    status: "active" as const,
    emailVerifiedAt: new Date(),
  }).onConflictDoNothing();
  const seededUsers = await db.select().from(usersTable);
  const testUser = seededUsers.find(user => user.email === "juan@betpro.cu");
  if (testUser) {
    await db.insert(userPaymentBalancesTable).values({
      userId: testUser.id,
      method: "transfermovil",
      availableBalance: testUser.balance,
    }).onConflictDoNothing();
  }

  // Usuario de prueba: solo fuera de producción
  if (process.env.NODE_ENV !== "production") {
    const testHash = await bcrypt.hash("Test123!", 12);
    await db.insert(usersTable).values({
      name: "Juan García",
      username: "juangarcia",
      email: "juan@betpro.cu",
      phone: "5300000002",
      passwordHash: testHash,
      role: "user" as const,
      status: "active" as const,
      emailVerifiedAt: new Date(),
      balance: "500.00",
    }).onConflictDoNothing();
  }

  // Payment info
  await db.insert(settingsTable).values({
    key: "payment_info",
    value: JSON.stringify({
      transfermovil: { phone: "5356781234", holderName: "BetPro Cuba", bankName: "Banco Popular de Ahorro" },
      enzona: { phone: "5356781234", holderName: "BetPro Cuba" },
      saldoMovil: { phone: "5356781234", holderName: "BetPro Cuba", carrier: "ETECSA" },
    }),
  }).onConflictDoNothing();

  console.log("Admin and test users created");
  console.log("\nSeed complete!");
  console.log(`Admin: ${adminEmail}`);
  if (generatedAdminPassword) console.log(`Contraseña del admin (generada, guárdala ahora; no se vuelve a mostrar): ${generatedAdminPassword}`);
  if (process.env.NODE_ENV !== "production") console.log("Usuario de prueba (solo desarrollo): juan@betpro.cu / Test123!");
}

seed().catch(console.error);
