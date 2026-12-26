# Qué cambió respecto al zip original

Resumen por áreas. El detalle de uso está en `docs/VERIFICACION.md` (cómo probarlo) y `docs/OPERACIONES.md` (cómo operarlo).

## Seguridad y sesión
- Secretos obligatorios en producción (el servidor no arranca sin ellos); credenciales demo públicas eliminadas; el seed se bloquea en producción y hay `create-admin`.
- El token temporal de 2FA ya no sirve como sesión (se saltaba el segundo factor).
- Sesión de 15 min con renovación automática; usuarios bloqueados pierden acceso al instante; cambio o restablecimiento de contraseña cierra las otras sesiones.
- Límite de intentos por IP y por cuenta (con `trust proxy`); cabeceras de seguridad; CORS cerrado en producción; 2FA de admin exigible con `REQUIRE_ADMIN_2FA`.
- Verificación de correo, cambio de correo con contraseña y aviso al correo anterior; recuperación de contraseña por email (Resend).

## Dinero y apuestas
- No se puede apostar en eventos cerrados o ya iniciados; el servidor decide el evento a partir de la cuota; confirmación de cuotas (409 `ODDS_CHANGED`); exposición máxima por evento.
- Cuotas y pagos con aritmética exacta en centavos (lo mostrado = lo guardado = lo pagado).
- Liquidación reintentable, cancelación con reembolso, y resolución manual de mercados que el sistema no sabe decidir (nada se reembolsa en silencio).
- Depósitos y retiros validados, sin referencias duplicadas, comprobantes comprimidos en el cliente; avisos por correo al resolverse.
- Autoexclusión que no se puede levantar antes de tiempo; límites de apuesta calculados en SQL.

## Panel de administración
- Gestión de eventos: crear, mercados y cuotas con plantillas, poner en vivo, suspender, liquidar y cancelar. Pantalla "Resolver" para selecciones manuales.
- Listados y reportes paginados en SQL; comprobantes bajo demanda; confirmaciones en bloqueos y ajustes de saldo; protecciones para no quedarse sin administradores.

## Base de datos y despliegue
- Migraciones 0002 a 0004 (índices, restricciones, revocación de sesiones, aceptación de términos, verificación de correo); la API migra al arrancar y reconoce bases creadas con push o con `database_init.sql`.
- `render.yaml` corregido (frontend estático, build, variables); `.env.example`; CI con Postgres real (`.github/workflows/ci.yml`); `tools/check-static.cjs` y `scripts/src/smoke.ts`.

## Frontend
- Páginas legales y casilla de mayoría de edad; cuotas que se refrescan solas y sincronizan el cupón; estados de error con reintento; aviso de correo sin verificar.
