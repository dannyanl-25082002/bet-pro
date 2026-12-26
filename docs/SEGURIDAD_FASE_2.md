# Fase 2 — Seguridad y autenticación

## Cambios implementados

- El access token se mantiene únicamente en memoria del navegador; ya no se guarda en `localStorage`.
- El refresh token se entrega mediante cookie `HttpOnly`, `Secure` en producción, `SameSite=Lax`, limitada a `/api/auth` y con duración de siete días.
- El cliente envía cookies en las solicitudes API y restaura la sesión mediante `POST /api/auth/refresh`.
- Se añade `POST /api/auth/logout`: invalida los tokens existentes de la cuenta y elimina la cookie. Por ahora el cierre invalida todas las sesiones de esa cuenta.
- Los endpoints de autenticación envían `Cache-Control: no-store` y `Pragma: no-cache`.
- Se endurece la validación de claims JWT: identificador entero positivo, roles permitidos y propósito explícito para tokens 2FA.
- El desafío 2FA vuelve a comprobar en base de datos que el usuario sigue siendo administrador y está activo.
- El consumo de códigos de recuperación y TOTP 2FA se serializa con bloqueo de fila para evitar reutilización concurrente.
- Se validan estrictamente los orígenes configurados para CORS.
- Se añaden cabeceras defensivas HTTP y pruebas unitarias para claims y CORS.
- Se confirma que `.agents/memory/` y `payment-method-funds.md` no están versionados en el árbol actual de `main`.

## Riesgos pendientes que no deben darse por resueltos

1. El limitador de intentos sigue siendo local a cada proceso. Para varias instancias necesita un almacén compartido (por ejemplo, Redis o PostgreSQL).
2. Los refresh tokens siguen siendo JWT sin registro individual de sesiones en base de datos. No hay revocación por dispositivo ni rotación con detección fiable de reutilización; el cierre actual invalida todas las sesiones de la cuenta.
3. **Cerrado en fase 4:** `/api/auth/refresh` solo acepta el refresh token de la cookie HttpOnly; se retiró el modo de compatibilidad en el cuerpo.
4. La política CSP no se activa todavía: debe diseñarse y probarse contra los recursos reales del frontend para evitar bloquear la aplicación.

## Actualización — Fase 4\n\n- Los endpoints que crean o renuevan cookies (`register`, `login`, `refresh`, `logout` y `2fa/verify`) rechazan en producción solicitudes sin `Origin` y orígenes no incluidos en `CORS_ORIGINS` o `APP_URL`.\n- El refresh token ya no se acepta en el cuerpo de la solicitud. Los clientes deben enviar la cookie HttpOnly.\n\n## Configuración operativa

- En Render, mantener `NODE_ENV=production`, secretos JWT/SESSION fuertes y `CORS_ORIGINS` con el origen del frontend cuando se llame directamente a la API. Con el rewrite `/api/*`, el navegador opera en el mismo origen.
- `REQUIRE_ADMIN_2FA=true` debe activarse cuando todos los administradores hayan enrolado 2FA.
- No considerar esta fase una certificación de seguridad ni habilitar dinero real hasta cerrar los riesgos pendientes y verificar el despliegue real.
