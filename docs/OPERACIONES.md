# BetPro: guía de operación

## Antes del primer despliegue
1. Define en Render (API): `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET` (el blueprint los genera), `APP_URL`, `RESEND_API_KEY`, `MAIL_FROM`.
2. Comprueba que el rewrite `/api/*` de `render.yaml` apunta a la URL real de tu API.
3. Despliega. La API aplica las migraciones sola al arrancar; mira el log y confirma "Migraciones al día".
4. Crea el administrador: `ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @workspace/scripts run create-admin` (contraseña de 12+ caracteres).
5. Entra al panel > Seguridad y activa el 2FA de cada admin. Después puedes definir `REQUIRE_ADMIN_2FA=true`.
6. Panel > Pagos: carga las cuentas donde los usuarios deben transferir. Panel > Controles: revisa apuesta mínima/máxima, ganancia máxima y exposición por evento.
7. Pasa los textos de `/terms`, `/privacy` y `/responsible-gaming` por revisión legal.

## Correo electrónico
- Resend envía: recuperación de contraseña, verificación de correo, aviso de cambio de correo y avisos de depósitos, retiros y ajustes de saldo resueltos.
- Con `REQUIRE_EMAIL_VERIFICATION=true` solo retiran las cuentas con el correo verificado. Actívalo cuando Resend ya funcione; si no, los usuarios nunca podrán verificar y quedarán bloqueados para retirar. Las cuentas anteriores a esta función se marcan como verificadas.

## Copias de seguridad
- La base gratuita de Render **caduca a los 30 días** y no tiene copias fiables: usa un plan de pago con copias automáticas.
- Además, haz una copia propia cada día fuera de Render: `pg_dump "$DATABASE_URL" -Fc -f betpro-$(date +%F).dump` (por ejemplo, en un cron o en GitHub Actions) y guárdala en otro proveedor.
- **Prueba la restauración** al menos una vez antes de abrir al público: `pg_restore -d <base_nueva> betpro-AAAA-MM-DD.dump`.

## Monitoreo
- Salud del proceso: `GET /api/healthz`. Salud con base de datos: `GET /api/readyz` (devuelve 503 si la base no responde). Apunta un monitor externo (UptimeRobot, Better Stack) a `/api/readyz`.
- Revisa los logs de Render buscando `"level":50` (errores). Los eventos de seguridad útiles: intentos de login limitados (429) y errores de migración al arrancar.
- Plan gratuito de Render: el servicio se duerme tras 15 minutos sin tráfico; no sirve para producción.

## Rutina diaria
- **Depósitos y retiros pendientes**: revísalos varias veces al día. El usuario ve su solicitud "en revisión" hasta que la apruebas o rechazas.
- **Resolver** (menú de admin): después de liquidar eventos, revisa las selecciones que el sistema no pudo decidir (mercados especiales o etiquetas ambiguas). Las apuestas con selecciones pendientes no se pagan hasta que las resuelvas.
- **Cancelar un evento** reembolsa las apuestas pendientes; no lo uses para corregir un marcador (usa la liquidación).

## Conciliación de saldos
Estas consultas deberían devolver cero filas. Si devuelven algo, investiga antes de aprobar más movimientos.
```sql
-- El saldo total del usuario debe coincidir con la suma de sus saldos por método de pago
SELECT u.id, u.balance, COALESCE(SUM(b.available_balance), 0) AS por_metodo
FROM users u LEFT JOIN user_payment_balances b ON b.user_id = u.id
GROUP BY u.id HAVING u.balance <> COALESCE(SUM(b.available_balance), 0);

-- Lo retenido del usuario debe coincidir con lo retenido por método
SELECT u.id, u.retained_balance, COALESCE(SUM(b.retained_balance), 0) AS por_metodo
FROM users u LEFT JOIN user_payment_balances b ON b.user_id = u.id
GROUP BY u.id HAVING u.retained_balance <> COALESCE(SUM(b.retained_balance), 0);

-- Apuestas pendientes de eventos ya cerrados (deberían estar esperando resolución manual)
SELECT DISTINCT b.id FROM bets b
JOIN bet_selections s ON s.bet_id = b.id AND s.status = 'pending'
JOIN events e ON e.id = s.event_id AND e.status IN ('finished', 'cancelled')
WHERE b.status = 'pending';
```

## Rotar secretos
- Cambiar `JWT_SECRET` o `JWT_REFRESH_SECRET` cierra todas las sesiones (los usuarios vuelven a iniciar sesión).
- **No cambies `SESSION_SECRET` a la ligera**: cifra los secretos del 2FA; si cambia, todos los admins tendrán que reconfigurar el 2FA.

## Si algo falla al desplegar
- "La base de datos tiene un esquema antiguo e incompleto": la base se creó con un SQL viejo. Respáldala y recréala con las migraciones.
- Servidor que no arranca por secretos: define las tres variables de secreto (mínimo 32 caracteres).
- Para arrancar sin migrar (emergencia): `RUN_MIGRATIONS=false`.
