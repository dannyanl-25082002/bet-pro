# Verificación antes de abrir al público

Este código se construyó sin poder ejecutarlo contra una base de datos real (solo corrieron los tests de lógica pura y las comprobaciones estáticas de `tools/check-static.cjs`). Esta guía es el recorrido que lo convierte en código verificado. Hazlo en orden; cada paso depende del anterior.

## 1. Instalar y compilar
```bash
pnpm install            # regenera pnpm-lock.yaml: súbelo al repo
node tools/check-static.cjs
pnpm run typecheck
pnpm --filter @workspace/api-server run test
pnpm --filter @workspace/api-server run build
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/betpro run build
```
Si `typecheck` da errores, **pégamelos tal cual** y los corrijo. Lo más probable: tipos del cliente generado (hay `as any` donde el cliente aún no conoce campos nuevos; corre el codegen de `@workspace/api-spec` y podrás quitarlos) y alguna firma de Drizzle.

## 2. Migraciones: los tres escenarios
Prueba cada uno con una base de desarrollo (no con producción):

| Escenario | Cómo prepararlo | Qué debe pasar al arrancar la API |
|---|---|---|
| Base vacía | `createdb betpro_a` | Aplica todas las migraciones; log "Migraciones al día" |
| Base creada con el SQL de inicio | `psql -f database_init.sql` en una base vacía | Aviso de línea base; aplica solo lo nuevo |
| Copia de tu base actual | `pg_dump` + `pg_restore` | Línea base; aplica las migraciones nuevas sin perder datos |

Para la tercera, revisa antes los posibles duplicados de depósitos (la migración trae el aviso `NOTICE` si no puede crear los índices únicos). Las cuentas que ya existían se marcan como correo verificado.

## 3. Recorrido automático
Con la API en marcha sobre una base de desarrollo con el seed cargado:
```bash
API_URL=http://localhost:3000 ADMIN_EMAIL=admin@betpro.cu ADMIN_PASSWORD='...' \
  pnpm --filter @workspace/scripts run smoke
```
Cubre registro, sesión, depósito (y su rechazo de duplicados), aprobación, apuesta (con sus rechazos), liquidación, resolución manual si hace falta, retiro, conciliación de saldos, administración de usuarios, revocación de sesiones, bloqueo y borrado protegido. **Liquida un evento real de la base**: no lo ejecutes contra producción. El CI ya lo ejecuta contra un Postgres temporal en cada push.

## 4. Lo que el recorrido automático no ve (hazlo a mano en el navegador)
- [ ] Registro: la casilla de mayoría de edad bloquea el botón; contraseñas débiles muestran el error.
- [ ] Correo: llega el mensaje de verificación (Resend configurado), el enlace abre `/verify-email` y el aviso amarillo desaparece.
- [ ] Depósito: sube una foto de celular de varios MB; debe comprimirse y enviarse.
- [ ] Admin > Depósitos: "Ver comprobante" carga la imagen y se puede ampliar.
- [ ] Admin > Eventos: crear un evento, añadir mercados con cuotas (1X2, Más/Menos, Hándicap), editar una cuota, bloquear un mercado, poner en vivo, liquidar con marcador y cancelar otro evento.
- [ ] Cupón: con "Aceptar cambios de cuota" desactivado, cambia una cuota desde admin y confirma que el cupón se actualiza y avisa; con la página de un evento abierta, las cuotas se refrescan solas cada 15 segundos.
- [ ] Admin > Controles: guardar la exposición máxima; apostar hasta superarla y ver el rechazo.
- [ ] Admin > Resolver: aparece una selección de un mercado "Personalizado" después de liquidar y se puede resolver.
- [ ] Admin > Usuarios: bloquear y ajustar saldo piden confirmación.
- [ ] Recuperar contraseña: llega el correo, el enlace abre la pantalla correcta y la contraseña nueva funciona; las sesiones anteriores se cierran.
- [ ] Cambiar contraseña desde el perfil: la sesión actual sigue abierta.
- [ ] Sesión: déjala abierta más de 15 minutos y comprueba que no te desconecta.
- [ ] Páginas `/terms`, `/privacy`, `/responsible-gaming` y el pie de página en móvil.
- [ ] Admin > Seguridad: activar 2FA; después probar `REQUIRE_ADMIN_2FA=true`.

## 5. Antes de abrir al público
- [ ] Revisión legal de términos, privacidad y juego responsable (y licencia si tu jurisdicción la exige).
- [ ] Resend: dominio verificado, `MAIL_FROM` y `APP_URL` definidos. Decide si activas `REQUIRE_EMAIL_VERIFICATION=true` (exige correo verificado para retirar).
- [ ] Render: URL real en el rewrite `/api/*`, plan de base de datos de pago, copias automáticas activas.
- [ ] Una restauración de prueba de una copia de seguridad, hecha de verdad.
- [ ] Monitor externo sobre `/api/readyz`.
- [ ] Admin creado con `create-admin` (contraseña de 12+ caracteres) y 2FA activado.
- [ ] `JWT_SECRET`, `JWT_REFRESH_SECRET`, `SESSION_SECRET` definidos (32+ caracteres); sin usuarios demo en la base.

## Si algo falla
Mándame: el comando que ejecutaste, el error completo y, si es de la API, las últimas líneas del log. Con eso lo puedo corregir sin adivinar.
