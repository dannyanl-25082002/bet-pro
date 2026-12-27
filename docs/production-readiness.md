# Preparación operativa de producción — BetPro

## Alcance y límites operativos

BetPro es una única casa de apuestas para Cuba. La moneda operativa es CUP, la zona horaria es `America/Havana` y la interfaz está destinada a `es-CU`. Los depósitos y retiros son solicitudes que revisa y aprueba personal autorizado. Este sistema no procesa pagos automáticamente ni conecta pasarelas. No crear usuarios, saldos, apuestas, comprobantes ni transacciones ficticias.

La confirmación del usuario sobre las autorizaciones legales no sustituye la verificación documental que corresponda al operador, proveedor de infraestructura y jurisdicción.

## Configuración de infraestructura

- El blueprint `render.yaml` crea únicamente los servicios web. No crea una base gratuita de Render con caducidad de 30 días.
- Configura manualmente `DATABASE_URL` con una instancia PostgreSQL persistente que tenga política de backups y restauración verificable. El blueprint no selecciona un plan ni genera gastos.
- No desplegar con una base temporal o de prueba. No conectar una base que contenga datos ajenos a BetPro.
- Antes de producción, limita el acceso de red a PostgreSQL y exige TLS cuando el proveedor lo soporte.
- Mantén el repositorio privado si el código no debe ser público. La visibilidad actual del repositorio no se cambia automáticamente con esta PR.
- Protege `main` desde GitHub Settings → Branches: exigir PR, al menos una aprobación independiente, checks obligatorios, resolver conversaciones y bloquear force-push/deletion. La API de código no sustituye esa configuración del repositorio.

## Secretos

Genera secretos aleatorios independientes (mínimo 32 bytes) en un gestor de secretos; nunca los guardes en Git, tickets o logs:

- `JWT_SECRET`
- `JWT_REFRESH_SECRET`
- `SESSION_SECRET`
- `MFA_ENCRYPTION_KEY` (clave dedicada para cifrar nuevos secretos TOTP)
- `SUPERADMIN_BOOTSTRAP_TOKEN` (solo para inicialización de un superadministrador)
- `RESEND_API_KEY` y `MAIL_FROM`, si se habilita correo.

Configura también `APP_URL`, `CORS_ORIGINS` y `DATABASE_URL` con dominios reales. No uses dominios de ejemplo.

### Rotación compatible de MFA

Los secretos TOTP ya almacenados se cifraban con una clave derivada de `SESSION_SECRET` (o, en instalaciones antiguas, de `JWT_SECRET`). La implementación nueva cifra los secretos nuevos con `MFA_ENCRYPTION_KEY` y conserva lectura de la clave legacy para no bloquear las cuentas existentes. No elimines ni cambies `SESSION_SECRET` hasta completar una rotación planificada. Tras configurar la clave dedicada, fuerza a los administradores a volver a configurar MFA progresivamente y verifica el descifrado de las cuentas existentes antes de retirar la compatibilidad legacy. La clave debe respaldarse de forma segura; perderla puede impedir recuperar MFA.

### Bootstrap inicial

1. Configura un `SUPERADMIN_BOOTSTRAP_TOKEN` aleatorio de al menos 32 bytes en el gestor de secretos.
2. Ejecuta el bootstrap una sola vez con los datos reales del responsable autorizado mediante `POST /api/admin/bootstrap/super-admin` y el encabezado `X-Superadmin-Bootstrap-Token`.
3. Configura MFA del superadministrador y confirma inicio de sesión.
4. Elimina/rota inmediatamente el token de bootstrap del entorno. El endpoint no debe permanecer habilitado con un secreto reutilizable.
5. Crea los demás administradores desde el panel del superadministrador. En producción se exige MFA para todo administrador (`REQUIRE_ADMIN_2FA=true`).

No se crean credenciales por defecto ni se incluyen contraseñas en documentación.

## Migraciones y base de datos

- La API aplica migraciones pendientes antes de empezar a escuchar, bajo bloqueo advisory de PostgreSQL. Si una migración falla, el proceso no debe atender tráfico.
- `RUN_MIGRATIONS=true` está configurado en el blueprint. Antes de actualizar, toma un backup consistente y comprueba que puede restaurarse. Ejecuta el despliegue en una ventana controlada y revisa logs y readiness.
- No ejecutes `database_init.sql` encima de una base existente. Es un artefacto de inicialización histórica, no un mecanismo de actualización de una base operativa.
- Para una base ya existente, compara el historial `drizzle.__drizzle_migrations` con `lib/db/drizzle/meta/_journal.json`; no marques migraciones como aplicadas ni uses `drizzle-kit push` sin revisión del esquema real.
- Después de migrar, verifica tablas, índices, constraints y triggers de las migraciones 0014–0016. No borres historial ni datos financieros para “arreglar” diferencias.

## Finanzas y métodos de pago

- Los métodos disponibles para nuevas operaciones son Transfermóvil, EnZona y saldo móvil. Crypto se rechaza en nuevas solicitudes y la configuración administrativa fuerza `enabled=false`.
- El enum histórico `crypto` permanece en la base para no destruir registros antiguos. No borres depósitos, retiros ni saldos históricos. Cualquier saldo legado en ese método requiere conciliación manual documentada antes de cualquier ajuste.
- La aplicación registra solicitudes y reserva/libera saldos mediante operaciones financieras auditadas; la confirmación del pago externo sigue siendo una tarea humana. No añadas webhooks de cobro ni ejecuciones automáticas.
- Activa el umbral de segunda aprobación de retiros con un importe CUP definido por el superadministrador antes de operar. El valor cero desactiva la segunda aprobación automática.
- Ejecuta conciliación financiera de solo lectura y resuelve diferencias mediante un procedimiento aprobado, nunca mediante reparación silenciosa.

## Backups, restauración y continuidad

Antes de producción:
1. Configura backups automáticos y retención acordes al riesgo financiero.
2. Define RPO/RTO con el operador y documenta responsables de guardia.
3. Realiza una restauración completa en un entorno aislado usando un backup reciente.
4. Comprueba conteos e integridad de ledger, solicitudes, apuestas, liquidaciones, auditoría, sesiones, roles y MFA.
5. Registra evidencia de la prueba, duración y diferencias; no uses datos ficticios en producción.
6. Programa pruebas periódicas y conserva backups cifrados fuera del proveedor principal.

## Observabilidad y seguridad operativa

- Verifica `/api/healthz` y `/api/readyz`, logs estructurados, request IDs y métricas protegidas.
- Configura alertas para errores 5xx, reinicios, fallos de migración, DB saturada, crecimiento de latencia, rechazos de login, bloqueos de cuentas y discrepancias financieras.
- Restringe `/api/metrics` con `METRICS_TOKEN` si se habilita.
- Revisa los administradores, roles, permisos y sesiones periódicamente; aplica mínimo privilegio y dos personas distintas para aprobaciones dobles.
- Ejecuta el procedimiento break-glass MFA en un entorno no productivo y verifica la custodia separada de las dos autorizaciones.
- Rota secretos con procedimiento documentado; nunca compartas secretos en conversaciones o logs.

## Verificaciones locales y CI

Desde la raíz del monorepo:

```bash
pnpm install --frozen-lockfile
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/api-server test
pnpm --filter @workspace/api-server run build
```

Además, exige los jobs existentes de CI con PostgreSQL real y Docker. No desactives ni rebajes pruebas para conseguir un resultado verde.

## Puerta de salida a producción

Esta PR corrige configuración y validaciones de código, pero no ejecuta despliegues, crea bases, contrata planes, cambia la visibilidad del repositorio ni modifica las reglas de protección de `main`. No se debe declarar BetPro listo para operar con dinero real hasta completar y documentar: infraestructura persistente, secretos, bootstrap real, MFA, backups/restauración, pruebas E2E PostgreSQL, revisión de permisos, conciliación y aprobación operativa.
