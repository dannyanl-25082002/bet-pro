# Fase 5 — Auditoría de apuestas y liquidaciones

## Alcance
- Serializar el inicio de liquidación/cancelación por evento con bloqueo de fila.
- Congelar el primer marcador aceptado durante una liquidación reintentable; impedir reintentos con un marcador distinto.
- Exigir que el evento esté finalizado antes de resolver manualmente una selección.
- Exigir motivo en resoluciones manuales y en liquidaciones administrativas forzadas.
- Hacer atómica la actualización financiera y el cierre de selecciones pendientes en la liquidación manual.
- Registrar decisiones de liquidación en `bet_settlement_audit`, tabla append-only con clave idempotente, actor, entidad, resultado, marcador, motivo y metadatos.
- Exponer consulta paginada de auditoría solo para administradores mediante `GET /api/admin/settlement-audit`.

## Garantías y límites
- Los reintentos de una liquidación solo pueden continuar con el marcador inicial.
- Una cancelación no puede competir con una liquidación que ya está suspendida/en curso.
- Las decisiones manuales dejan rastro persistente; la tabla bloquea UPDATE, DELETE y TRUNCATE mediante triggers.
- La tabla no es una contabilidad de doble partida ni un sustituto de un proveedor externo de resultados.
- Un propietario/superusuario de PostgreSQL todavía puede deshabilitar triggers; la protección no equivale a almacenamiento WORM externo.
