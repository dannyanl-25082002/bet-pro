# Fase 7 — Sesiones persistentes

## Alcance
- Cada autenticación completada crea una sesión independiente en PostgreSQL.
- Los access tokens y refresh tokens quedan vinculados a un UUID de sesión.
- Los refresh tokens se rotan en cada renovación; solo se almacena su SHA-256, nunca el token en claro.
- La sesión vence tras 7 días de inactividad y tiene un límite absoluto de 30 días; después requiere autenticación completa.
- Las sesiones expiradas se purgan de forma oportunista en lotes de hasta 100 tras 30 días adicionales; la auditoría se conserva.
- Los tokens consumidos se conservan como evidencia. Si uno se presenta de nuevo, se revoca la sesión/familia completa.
- La API permite listar sesiones activas, revocar un dispositivo o revocar todas las sesiones.
- La revocación se comprueba también al validar cada access token, por lo que surte efecto inmediatamente.
- El cambio/restablecimiento de contraseña y el bloqueo administrativo revocan sesiones.
- La auditoría de sesiones es append-only y bloquea UPDATE, DELETE y TRUNCATE.

## Migración y despliegue
La migración `0010_persistent_sessions.sql` crea las tablas de sesiones, historial de refresh tokens y auditoría. No se migran refresh tokens antiguos a sesiones: tras desplegar esta fase, los usuarios deberán iniciar sesión una vez para obtener tokens vinculados a una sesión persistente.

## Endpoints
- `GET /api/auth/sessions`: lista sesiones activas del usuario autenticado.
- `DELETE /api/auth/sessions/:sessionId`: revoca una sesión del mismo usuario.
- `DELETE /api/auth/sessions`: revoca todas las sesiones, incluida la actual.
- `POST /api/auth/refresh`: rota el refresh token y detecta reutilización.

## Límites
- La detección de reutilización revoca la sesión afectada; no revoca automáticamente las demás sesiones del usuario.
- No se almacenan direcciones IP en claro. Se conserva User-Agent limitado a 512 caracteres.
- La CSP se aborda en una fase posterior.
- No se habilitan pagos reales ni se realiza despliegue.
