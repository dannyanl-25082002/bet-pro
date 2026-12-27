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

La activación de MFA revoca todas las sesiones existentes y exige un nuevo inicio de sesión con TOTP. El rol superadministrador no puede desactivar MFA mediante la API; la recuperación de pérdida del segundo factor debe seguir un procedimiento operativo fuera de banda, autorizado y auditado.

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

Los tests añadidos cubren la persistencia de la segunda aprobación ante cambios de umbral. El smoke de PostgreSQL comprueba bootstrap concurrente de un único superadministrador, MFA obligatorio en rutas administrativas, revocación de sesiones antiguas al activar MFA, prohibición de desactivar MFA al superadministrador, creación/edición de roles personalizados, protección concurrente del último superadministrador, permisos efectivos de navegación, autoaprobación financiera prohibida, primera/segunda aprobación con administradores distintos, auditoría de esas operaciones y separación entre gestión de usuarios finales y cuentas administrativas.

## Pendiente antes de cerrar la fase

- CI completamente verde sobre el último commit de la rama, incluyendo PostgreSQL real, base baseline y Docker.
- Añadir pruebas de carrera adicionales para asignación de permisos personalizados y bloqueo concurrente de administradores (además de la degradación concurrente del último superadministrador ya cubierta).
- Migrar las rutas administrativas heredadas de usuarios, eventos y liquidación de apuestas al mismo patrón de auditoría transaccional; esas rutas aún usan el helper best-effort que registra fallos en logs, pero no revierte el cambio de negocio.
- Revisión final de permisos de rutas y experiencia de navegación para cada rol.
- Verificar la configuración de entorno y el procedimiento de bootstrap en un entorno aislado antes de cualquier operación real.

La PR permanece abierta. No se ha fusionado con `main`, no se han aplicado migraciones a una base operativa y no se ha desplegado.
