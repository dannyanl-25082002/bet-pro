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

**Regla de seguridad:** nunca se debe desactivar MFA mediante SQL directo, editar manualmente la tabla de MFA, compartir códigos de recuperación por correo/chat ni reutilizar el token de bootstrap. La recuperación no puede depender exclusivamente del correo de la cuenta afectada.

1. **Abrir incidente y contener:** registrar el incidente fuera de BetPro, identificar al administrador afectado y suspender temporalmente las operaciones administrativas/financieras si no existe otro superadministrador activo con MFA. No borrar ni modificar el historial.
2. **Verificación independiente:** dos responsables autorizados deben comprobar la identidad del titular mediante un canal presencial o previamente registrado, independiente de la cuenta comprometida. Documentar quién verificó, cuándo y con qué evidencia, sin guardar documentos sensibles en los logs de aplicación.
3. **Si existe otro superadministrador activo:** este bloquea la cuenta afectada desde el módulo de personal (revocando sus sesiones), crea o habilita un administrador sustituto con rol explícito, y exige que el sustituto configure MFA desde un dispositivo confiable. Un segundo responsable revisa el cambio y la auditoría antes de reabrir operaciones.
4. **Si no queda ningún superadministrador accesible:** mantener BetPro fuera de operación administrativa y financiera. No improvisar un cambio de base de datos ni un bypass. El equipo técnico debe preparar una herramienta de recuperación de un solo uso, revisada por dos personas, que valide la autorización fuera de banda, rote el secreto MFA, revoque todas las sesiones, registre el incidente en auditoría inmutable y se retire inmediatamente después. Esa herramienta debe probarse primero sobre una copia aislada y contar con respaldo verificado antes de ejecutarse.
5. **Restablecimiento:** iniciar sesión con el nuevo factor, generar y custodiar nuevos códigos de recuperación fuera de línea, revisar sesiones activas, rotar credenciales potencialmente expuestas y confirmar que existan al menos dos superadministradores activos con MFA.
6. **Cierre:** conservar el registro del incidente y la evidencia de aprobación, comprobar la conciliación financiera y reabrir las operaciones solo con autorización de los responsables.

**Limitación actual:** el flujo automático de recuperación para el escenario en que todos los superadministradores pierden MFA todavía no está implementado. El runbook define la respuesta segura, pero no sustituye esa herramienta. Por tanto, BetPro no debe operar con dinero real hasta implementar y probar ese mecanismo de break-glass en un entorno aislado.

El endpoint usa comparación de secreto en tiempo constante, bloqueo transaccional y comprueba que no exista ya un superadministrador. El endpoint no crea usuarios de demostración.

## Migraciones

- `0014_admin_rbac.sql`: tablas RBAC, catálogo de permisos y roles del sistema. Los administradores existentes reciben `general_admin`, nunca `super_admin`.
- `0015_withdrawal_dual_approval.sql`: primer y segundo aprobador y persistencia del requisito de segunda aprobación.

Estas migraciones pertenecen a la rama de la fase 12. No se han aplicado a una base operativa ni se deben aplicar manualmente antes de integrar y aprobar el cambio.

## Datos

La base operativa debe iniciar sin actividad inventada. No se insertan usuarios, apuestas, saldos, depósitos, retiros, promociones redimidas, estadísticas ni historiales ficticios. Los datos usados por CI pertenecen exclusivamente a bases efímeras de prueba y nunca deben copiarse a producción.

Los dashboards y reportes deben reflejar los registros existentes, incluidos estados vacíos y ceros cuando no hay actividad.

## Verificación

El workflow CI contiene:
- verificación estática, TypeScript, tests unitarios y compilaciones de API/frontend;
- construcción de Docker;
- recorrido de extremo a extremo con PostgreSQL real;
- prueba de reconocimiento de una base creada desde `database_init.sql`.

Los tests añadidos cubren la persistencia de la segunda aprobación ante cambios de umbral. El smoke de PostgreSQL comprueba bootstrap concurrente de un único superadministrador, MFA obligatorio en rutas administrativas, revocación de sesiones antiguas al activar MFA, prohibición de desactivar MFA al superadministrador, creación/edición de roles personalizados, carreras concurrentes de revocación/asignación de permisos y asignación de roles personalizados, protección concurrente del último superadministrador, permisos efectivos de navegación, autoaprobación financiera prohibida, primera/segunda aprobación con administradores distintos, auditoría de esas operaciones, reversión de una mutación cuando falla la inserción de auditoría y separación entre gestión de usuarios finales y cuentas administrativas.

## Estado de cierre

- Auditoría transaccional estricta en la gestión heredada de usuarios (crear, editar, eliminar, bloquear, desbloquear y restablecer contraseña), liquidación manual de apuestas y administración de eventos, deportes, ligas, equipos, mercados y cuotas. Si falla la escritura de auditoría, la transacción de negocio se revierte.
- Los cambios de configuración de métodos de pago y límites de apuestas también guardan su auditoría en la misma transacción.
- El smoke de PostgreSQL incluye inyección de fallo de auditoría para comprobar rollback y pruebas de concurrencia para permisos y asignaciones RBAC personalizadas.
- La recuperación MFA fuera de banda queda documentada. La herramienta break-glass para el caso extremo de pérdida de todos los superadministradores sigue siendo un requisito explícito previo a operar con dinero real.

La PR permanece abierta. No se ha fusionado con main, no se han aplicado migraciones a una base operativa y no se ha desplegado.
