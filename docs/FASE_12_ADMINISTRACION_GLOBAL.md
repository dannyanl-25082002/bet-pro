# Fase 12 — Administración global de BetPro (instancia única)

## Decisión de arquitectura
BetPro es una sola casa de apuestas. No es un SaaS multiempresa: no existen tenants, organizaciones, sucursales, membresías empresariales ni expansión internacional dentro de esta fase.

## Alcance funcional
- Un superadministrador con control total de la plataforma.
- Administradores especializados y adicionales, creados y gestionados exclusivamente por el superadministrador.
- Roles y permisos granulares comprobados en el backend, no solo ocultando opciones en la interfaz.
- Áreas de gestión: usuarios, eventos/deportes/mercados/cuotas, apuestas/liquidaciones, depósitos/retiros, promociones, reportes, soporte, seguridad, auditoría y configuración global.
- Separación de responsabilidades financieras: nadie aprueba su propia solicitud; los retiros pueden exigir segunda aprobación según umbrales configurados.
- Registro de auditoría para altas, cambios de permisos, operaciones administrativas y decisiones financieras.
- Dashboard y reportes basados exclusivamente en registros reales. Una instalación nueva debe mostrar estados vacíos y ceros; no se insertan usuarios, apuestas, saldos, depósitos, retiros ni actividad ficticia.

## Configuración regional
La operación prevista se limita a Cuba, con CUP, America/Havana y es-CU. No se crean entidades por jurisdicción ni sucursales.

## Seguridad de inicialización
El primer superadministrador debe crearse mediante un procedimiento de bootstrap seguro, de un solo uso, sin credenciales predefinidas ni contraseñas almacenadas en el repositorio. La gestión de administradores no debe depender del endpoint genérico de usuarios ni permitir autoasignación de privilegios.

## Implementación incorporada en esta rama
- Esquema RBAC: roles, permisos, asignaciones usuario-rol y relaciones rol-permiso.
- Roles de sistema: superadministrador, administrador general, financiero, eventos y soporte.
- Permisos explícitos para usuarios, eventos, apuestas, finanzas, reportes, promociones, soporte, auditoría, configuración, seguridad y juego responsable.
- Middleware requirePermission consulta los permisos en PostgreSQL en cada solicitud.
- Endpoints administrativos de usuarios, finanzas, eventos, deportes, mercados, liquidaciones, reportes y promociones ya aplican permisos de dominio.
- Bootstrap de un solo uso para crear el primer superadministrador mediante el secreto de servidor SUPERADMIN_BOOTSTRAP_TOKEN (mínimo 32 caracteres), con bloqueo transaccional para evitar inicializaciones concurrentes.
- Gestión backend y frontend de personal: listar administradores, crear administradores, asignar roles, bloquear cuentas, crear roles personalizados y asignar permisos; solo el superadministrador puede acceder y debe tener MFA activado.
- Segunda aprobación de retiros de importe alto: el primer aprobador queda registrado y una persona distinta con permiso finance.withdrawals.second_approve debe completar la operación. El umbral se configura mediante un endpoint administrativo protegido para superadministrador, con respaldo de la variable WITHDRAWAL_SECOND_APPROVAL_THRESHOLD; el valor predeterminado 0 mantiene la función desactivada hasta configurarla.
- Los administradores existentes se asignan al rol general_admin al aplicar la migración; no se convierten automáticamente en superadministradores.

## Pendiente para cerrar la fase
- Interfaz frontend para que el superadministrador gestione administradores y asignaciones de roles.
- Pruebas automatizadas específicas para RBAC, bootstrap, roles personalizados, doble aprobación y concurrencia.
- Verificación final de CI sobre el último commit de esta rama; el último recorrido PostgreSQL detectó que el fixture de smoke no asignaba el nuevo rol RBAC al administrador de prueba. El fixture se corrigió, pero la corrección aún no ha sido ejecutada por CI.
- Pruebas automatizadas específicas de RBAC, bootstrap concurrente, escalada de privilegios y aprobaciones financieras.
- Revisar el resultado completo del CI y corregir cualquier fallo.

La migración 0014_admin_rbac es nueva y todavía no debe aplicarse a ninguna base de datos operativa. No se insertan usuarios, apuestas, saldos, depósitos, retiros ni actividad de demostración. No desplegar ni integrar esta rama hasta superar CI y revisión de seguridad.
