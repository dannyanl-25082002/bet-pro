import express, { type Express, type ErrorRequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { recordHttpRequest } from "./lib/http-metrics";
import { API_CONTENT_SECURITY_POLICY, parseAllowedOrigins } from "./lib/security";

const app: Express = express();

// Detrás del proxy de Render, req.ip debe ser la IP real del cliente; si no, el límite de intentos
// sería uno solo compartido por todos los usuarios. TRUST_PROXY = número de proxies de confianza (0 = ninguno).
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY ?? "1", 10);
if (Number.isFinite(trustProxyHops) && trustProxyHops > 0) app.set("trust proxy", trustProxyHops);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return { statusCode: res.statusCode };
      },
    },
  }),
);
app.use((req, res, next) => {
  if (typeof req.id === "string" || typeof req.id === "number") {
    res.setHeader("X-Request-Id", String(req.id));
  }
  const startedAt = process.hrtime.bigint();
  res.once("finish", () => {
    const routePath = typeof req.route?.path === "string"
      ? `${req.baseUrl}${req.route.path}`
      : "unmatched";
    if (routePath !== "/api/metrics" && routePath !== "/api/healthz" && routePath !== "/api/readyz") {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      recordHttpRequest(req.method, routePath, res.statusCode, durationMs);
    }
  });
  next();
});
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("Content-Security-Policy", API_CONTENT_SECURITY_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
});

// En producción el navegador llega por el mismo origen (rewrite del frontend); solo se permiten los orígenes de CORS_ORIGINS.
const configuredOrigins = parseAllowedOrigins(process.env.CORS_ORIGINS);
const allowedOrigins = process.env.NODE_ENV === "production"
  ? configuredOrigins.filter(origin => origin.startsWith("https://"))
  : configuredOrigins;
const corsOptions = allowedOrigins.length > 0
  ? { origin: allowedOrigins, credentials: true }
  : process.env.NODE_ENV === "production"
    ? { origin: false, credentials: true }
    : undefined;
app.use(cors(corsOptions));
// Los comprobantes de depósito llegan como data URL (imagen comprimida en el cliente): este es el único
// endpoint con un límite mayor. El resto de la API conserva el límite por defecto (100 kb).
app.use("/api/deposits", express.json({ limit: "1.5mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use("/api", router);

// Errores de parseo y de tamaño del cuerpo en JSON (por defecto Express respondería con HTML).
const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "La solicitud es demasiado grande" });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "JSON no válido" });
  req.log?.error(err);
  return res.status(500).json({ error: "Error interno" });
};
app.use(errorHandler);

export default app;
