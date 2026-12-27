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

## Estado de esta PR
Esta corrección elimina el diseño multiempresa y su migración no aplicada. No declara terminada la implementación de RBAC ni la separación de aprobaciones financieras: esas partes deben implementarse y probarse antes de cerrar la fase. No aplicar migraciones ni desplegar esta rama hasta que el CI y la revisión de seguridad estén verdes.
