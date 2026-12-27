# Fase 12 — Administración global de BetPro (instancia única)

## Decisión de arquitectura

BetPro es una sola casa de apuestas. No es un SaaS multiempresa: no hay tenants, organizaciones, sucursales, membresías empresariales ni expansión internacional en el alcance.

La operación prevista es Cuba, en CUP, zona horaria `America/Havana` y locale `es-CU`. No se crean registros comerciales o financieros ficticios.

## Funciones administrativas

- Superadministrador: control global, creación de administradores, asignación de roles, configuración y auditoría.
- Administrador general.
- Administrador financiero.
- Administrador de eventos.
- Soporte.
- Roles personalizados con permisos explícitos; la gestión de privilegios de administrador permanece reservada al superadministrador.

Las comprobaciones se hacen en el backend contra PostgreSQL en cada solicitud. Las rutas genéricas de usuarios solo exponen y gestionan cuentas de usuario final; bloquear, desbloquear, restablecer contraseñas o cambiar roles de administradores queda reservado al módulo de personal del superadministrador. La navegación del panel consulta los permisos efectivos y muestra únicamente las áreas autorizadas, manteniendo la protección real en backend.

## Permisos y áreas protegidas

El catálogo RBAC incluye permisos para dashboard, usuarios, eventos/deportes/ligas/equipos/mercados/cuotas, apuestas/liquidaciones, depósitos, retiros, ajustes manuales de saldo, segunda aprobación financiera, reportes, promociones, soporte, auditoría, configuración, seguridad y juego responsable.

Los endpoints de creación/edición de ligas y equipos también requieren `events.manage`. Los ajustes manuales de saldo requieren el permiso independiente `finance.balance.adjust`; no se hereda por tener únicamente permiso para revisar retiros.

## Separación de funciones financieras

- Un administrador no puede aprobar su propio depósito ni su propio retiro.
- Un administrador no puede ajustar su propio saldo.
- Las acciones financieras usan transacciones, claves de idempotencia y registro de operaciones.
- Los retiros iguales o superiores al umbral configurado requieren dos administradores distintos. El primer aprobador queda registrado y el segundo debe tener `finance.withdrawals.second_approve`.
- La necesidad de segunda aprobación queda persistida en el retiro. Cambiar el umbral después de la primera aprobación no elimina el requisito.
- La decisión de aprobación y la modificación del umbral se serializan mediante un bloqueo transaccional común para evitar carreras.
- El umbral se configura en CUP mediante el endpoint administrativo protegido para superadministrador. Cero desactiva el requisito para solicitudes nuevas; no revoca una segunda aprobación ya registrada.

## Inicialización del superadministrador

El primer superadministrador se crea una sola vez mediante:

`POST /api/admin/bootstrap/super-admin`

Requisitos:
1. Configurar `SUPERADMIN_BOOTSTRAP_TOKEN` en el entorno del servidor con un secreto aleatorio de al menos 32 caracteres.
2. Enviar el secreto en el encabezado `X-Superadmin-Bootstrap-Token`.
3. Enviar los datos reales del primer administrador y aceptar los términos. No hay credenciales predeterminadas ni usuarios precreados.
4. Iniciar sesión y configurar MFA. El superadministrador no puede acceder a las funciones de administración global hasta que MFA esté habilitado.
5. Retirar el secreto de bootstrap del entorno después de inicializar la cuenta.

La activación de MFA revoca todas las sesiones existentes y exige un nuevo inicio de sesión con TOTP. El rol superadministrador no puede desactivar MFA mediante la API.

### Recuperación MFA fuera de banda (break-glass)

La recuperación técnica está implementada como CLI local, no como endpoint HTTP: `pnpm --filter @workspace/scripts run recover-superadmin-mfa`. No crea usuarios, no asigna roles y no puede recuperar una cuenta bloqueada o sin el rol `super_admin`.

**Controles obligatorios**
- Dos responsables distintos, identificados por `BREAK_GLASS_APPROVER_1_ID` y `BREAK_GLASS_APPROVER_2_ID`.
- Cada responsable recibe una credencial aleatoria independiente de al menos 256 bits. Solo se configura su SHA-256 en `BREAK_GLASS_APPROVER_1_TOKEN_SHA256` y `BREAK_GLASS_APPROVER_2_TOKEN_SHA256`; el valor original se custodia por separado y cada responsable lo introduce en la terminal local con entrada oculta.
- Las dos credenciales se consumen dentro de la misma transacción de recuperación. Sus hashes quedan registrados como únicos en PostgreSQL y no se pueden reutilizar. Después de cada uso deben rotarse ambos valores en el gestor de secretos.
- La herramienta exige TTY interactiva, justificación del incidente, cuenta administrativa activa con MFA ya habilitado y un nuevo TOTP comprobado antes de modificar la base.
- No existe ruta web, API pública, bypass de login ni desactivación temporal de MFA.

**Preparación de las dos autorizaciones**

Generar tokens independientes fuera del repositorio y de la máquina de la aplicación, por ejemplo con `openssl rand -base64 32` convertido a Base64URL. Calcular el SHA-256 exacto de cada token y configurar únicamente los hashes y los identificadores de los responsables en el entorno seguro de la estación de recuperación. Entregar cada token directamente a su responsable por un canal separado. No guardar tokens, hashes ni evidencias sensibles en Git, tickets o logs.

**Ejecución operativa**

1. Abrir incidente y obtener autorización documentada de dos responsables independientes. Verificar identidad por un canal presencial o previamente registrado que no dependa de la cuenta bloqueada.
2. Hacer y verificar un respaldo reciente de PostgreSQL. Ejecutar desde una estación administrativa confiable, con terminal local, conectividad restringida a la base correcta y las mismas variables de cifrado de la aplicación (`SESSION_SECRET`, además de `JWT_SECRET` y `JWT_REFRESH_SECRET` si se ejecuta con `NODE_ENV=production`).
3. Configurar `DATABASE_URL`, los identificadores de responsables y los hashes SHA-256 de sus tokens de un solo uso. Ejecutar `pnpm --filter @workspace/scripts run recover-superadmin-mfa`.
4. Introducir el ID del superadministrador afectado y una justificación de 20–500 caracteres. Cada responsable introduce su propio token cuando la herramienta lo solicita; la entrada se enmascara y no se imprime.
5. La herramienta muestra temporalmente el nuevo secreto/URI TOTP. Configurarlo en el dispositivo autenticador aprobado y escribir el código vigente. Si la comprobación falla, no se modifica la cuenta ni se consumen las autorizaciones.
6. Tras validar el TOTP, una sola transacción consume las dos autorizaciones, sustituye el secreto MFA cifrado, genera diez códigos de recuperación nuevos, invalida todas las sesiones y los tokens anteriores, y escribe el incidente. Los eventos y hashes de autorización son append-only.
7. Guardar los diez códigos de recuperación fuera de línea. Rotar inmediatamente los dos tokens de autorización en el gestor de secretos. El superadministrador inicia sesión con el nuevo factor; dos responsables revisan el incidente y la auditoría antes de reabrir operaciones administrativas/financieras.

**Atomicidad y límites:** si falla cualquier escritura, se revierte la operación completa y no se consumen los tokens. Si la salida con los códigos de recuperación se pierde después del commit, el nuevo TOTP sigue activo; se debe abrir otro incidente y obtener dos autorizaciones nuevas para repetir la rotación. La herramienta no sustituye la verificación de identidad ni la autorización humana.


## Migraciones

- `0014_admin_rbac.sql`: tablas RBAC, catálogo de permisos y roles del sistema. Los administradores existentes reciben `general_admin`, nunca `super_admin`.
- `0015_withdrawal_dual_approval.sql`: primer y segundo aprobador y persistencia del requisito de segunda aprobación.
- `0016_admin_mfa_break_glass.sql`: registro append-only de incidentes de recuperación MFA y consumo único de autorizaciones.

Estas migraciones pertenecen a la rama de la fase 12. No se han aplicado a una base operativa ni se deben aplicar manualmente antes de integrar y aprobar el cambio.

## Datos

La base operativa debe iniciar sin actividad inventada. No se insertan usuarios, apuestas, saldos, depósitos, retiros, promociones redimidas, estadísticas ni historiales ficticios. Los datos usados por CI pertenecen exclusivamente a bases efímeras de prueba y nunca deben copiarse a producción.

Los dashboards y reportes deben reflejar los registros existentes, incluidos estados vacíos y ceros cuando no hay actividad.

## Verificación

El workflow CI contiene:
- verificación estática, TypeScript, tests unitarios y compilaciones de API/frontend;
- construcción de Docker;
- recorrido de extremo a extremo con PostgreSQL real;
- prueba de reconocimiento de una base creada desde `database_init.sql`;
- prueba de integración PostgreSQL para recuperación MFA: rechazo de credenciales inválidas, carrera concurrente con exactamente un ganador, revocación de sesiones, persistencia del incidente, hashes de autorización, rechazo de replay e inmutabilidad.

Los tests añadidos cubren la persistencia de la segunda aprobación ante cambios de umbral. El smoke de PostgreSQL comprueba bootstrap concurrente de un único superadministrador, MFA obligatorio en rutas administrativas, revocación de sesiones antiguas al activar MFA, prohibición de desactivar MFA al superadministrador, creación/edición de roles personalizados, carreras concurrentes de revocación/asignación de permisos y asignación de roles personalizados, protección concurrente del último superadministrador, permisos efectivos de navegación, autoaprobación financiera prohibida, primera/segunda aprobación con administradores distintos, auditoría de esas operaciones, reversión de una mutación cuando falla la inserción de auditoría y separación entre gestión de usuarios finales y cuentas administrativas.

## Estado de cierre

- Auditoría transaccional estricta en la gestión heredada de usuarios (crear, editar, eliminar, bloquear, desbloquear y restablecer contraseña), liquidación manual de apuestas y administración de eventos, deportes, ligas, equipos, mercados y cuotas. Si falla la escritura de auditoría, la transacción de negocio se revierte.
- Los cambios de configuración de métodos de pago y límites de apuestas también guardan su auditoría en la misma transacción.
- El smoke de PostgreSQL incluye inyección de fallo de auditoría para comprobar rollback y pruebas de concurrencia para permisos y asignaciones RBAC personalizadas.
- La herramienta local de recuperación MFA de dos personas está implementada y cuenta con prueba de integración PostgreSQL. La operación real requiere configurar por separado las dos credenciales, sus hashes, la clave de cifrado y los procedimientos de custodia.

La PR permanece abierta. No se ha fusionado con main, no se han aplicado migraciones a una base operativa y no se ha desplegado.
