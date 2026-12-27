# Fase 10 — Infraestructura, observabilidad y despliegue

## Alcance implementado

- Health checks separados: `/api/healthz` (liveness, sin dependencia de PostgreSQL) y `/api/readyz` (readiness, consulta PostgreSQL y rechaza tráfico durante el apagado).
- Apagado gradual ante `SIGTERM`/`SIGINT`: deja de estar listo, cierra el listener HTTP, cierra conexiones keep-alive inactivas y termina el pool PostgreSQL. El timeout es configurable y acotado.
- Logs JSON estructurados con Pino; `X-Request-Id` correlaciona la respuesta con el log. No se registran cuerpos ni credenciales.
- Métricas Prometheus de solicitudes y latencia por ruta Express normalizada, clase de estado y método. El endpoint `/api/metrics` devuelve 404 salvo que exista `METRICS_TOKEN` de al menos 32 caracteres y se envíe como Bearer token. No se incluyen IDs, query strings ni datos personales en etiquetas.
- Dockerfile reproducible para la API y Compose local con PostgreSQL persistente y health checks.
- Render Blueprint mantiene frontend estático y API Node; su health check usa readiness para no enrutar a una instancia sin DB disponible.
- CI construye la imagen Docker además de mantener typecheck, tests y los flujos PostgreSQL reales.

## Ejecución local con Docker

```bash
docker compose up --build
```

API: `http://localhost:3000`; liveness: `/api/healthz`; readiness: `/api/readyz`. La base local usa un volumen Docker. Las credenciales incluidas en Compose son exclusivamente locales y no deben reutilizarse fuera del equipo.

Para detener: `docker compose down`. Para borrar también los datos locales de PostgreSQL: `docker compose down -v`.

## Configuración operativa

| Variable | Uso |
|---|---|
| `LOG_LEVEL` | Nivel Pino; por defecto `info`. |
| `SHUTDOWN_TIMEOUT_MS` | Tiempo máximo para drenar solicitudes y cerrar PostgreSQL; 1–120 segundos. |
| `METRICS_TOKEN` | Token opcional de al menos 32 caracteres para consultar `/api/metrics`. Mantenerlo como secreto. |
| `TRUST_PROXY` | Saltos de proxy confiables; ajustar al proveedor real. |
| `RUN_MIGRATIONS` | Migraciones antes de escuchar; por defecto activadas. |

## Límites y precauciones

- Las métricas son agregadas en memoria por instancia: se reinician al reiniciar y no sustituyen un backend histórico de métricas ni un agregador multi-instancia.
- No se incluye un proveedor externo de alertas, APM o almacenamiento de logs. El despliegue puede exportar los logs JSON a la plataforma elegida.
- El Compose local es para desarrollo y pruebas; no es una configuración de producción ni incluye TLS, backups gestionados, alta disponibilidad o secretos externos.
- No se ejecutó un despliegue ni se creó infraestructura. La configuración Render existente conserva el plan de base de datos ya definido; revisar su caducidad y backups antes de cualquier operación real.
- BetPro continúa siendo una demo. No habilitar apuestas con dinero real sin auditoría independiente, controles regulatorios, KYC efectivo, licencias y revisión de seguridad.
