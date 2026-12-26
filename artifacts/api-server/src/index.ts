import app from "./app";
import { logger } from "./lib/logger";
import { runMigrations } from "./lib/migrate";
import { pool } from "@workspace/db";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function main() {
  // Las migraciones se aplican antes de escuchar: el servidor nunca atiende con un esquema desactualizado.
  if (process.env.RUN_MIGRATIONS !== "false") await runMigrations();

  const server = app.listen(port, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
  });

  // Render envía SIGTERM al desplegar: se deja de aceptar peticiones y se cierran las conexiones a la base.
  const shutdown = (signal: string) => {
    logger.info({ signal }, "Apagando servidor");
    const forceExit = setTimeout(() => process.exit(1), 10_000);
    forceExit.unref();
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Promesa rechazada sin manejar");
});

main().catch((err) => {
  logger.error({ err }, "No se pudo iniciar el servidor");
  process.exit(1);
});
