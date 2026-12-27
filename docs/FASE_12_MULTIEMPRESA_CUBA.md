# Fase 12 — Multiempresa con operación exclusiva en Cuba

## Alcance
- BetPro funcionará exclusivamente en Cuba durante esta etapa.
- País fijo: CU. Zona horaria: America/Havana. Idioma: es-CU. Moneda predeterminada: CUP.
- Varias empresas/operadores y sucursales pueden configurarse, pero todos pertenecen al ámbito cubano.
- Se añaden organizaciones, membresías con roles y sucursales.
- La migración conserva usuarios y registros existentes y los asocia al tenant BetPro Cuba sin reescribir saldos ni apuestas.

## Restricciones
- No se habilitan países extranjeros ni jurisdicciones adicionales.
- La moneda predeterminada es CUP; cualquier soporte de otra moneda requiere definición explícita y revisión posterior.
- Todas las organizaciones permanecen en modo demo: demo_only=true y real_money_enabled=false.
- Esta migración no convierte todavía las tablas de apuestas, carteras, depósitos, retiros y liquidaciones a tenant_id. Por tanto, no se debe afirmar aislamiento transaccional multiempresa completo ni permitir que múltiples operadores procesen dinero real.
- Antes de operar varias empresas independientemente, cada consulta y escritura transaccional deberá incorporar tenant_id y controles de aislamiento en base de datos, APIs, tareas y reportes.

## Depósitos y retiros
- Se conservan sin cambios los flujos existentes: el usuario crea una solicitud y el personal administrativo la revisa y aprueba o rechaza.
- No se integran pasarelas de pago ni procesamiento automático de depósitos o retiros.

## Migración
- 0014_multiempresa_cuba.sql.
- Aplicación pendiente de CI y revisión; no desplegar ni aplicar en producción.
