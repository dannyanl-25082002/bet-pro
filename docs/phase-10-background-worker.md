# Fase 10 — ejecución y operación del worker

## Objetivo

Separar las tareas programadas del proceso HTTP para que una instancia dedicada pueda ejecutar la sincronización de SportScore y entregar el outbox de notificaciones, sin duplicar lógica de negocio ni tocar el flujo financiero.

## Procesos disponibles

- API: `pnpm --filter @workspace/api-server run start` (Render conserva este comando).
- Worker: `pnpm --filter @workspace/api-server run start:worker`.
- Ambos procesos usan el mismo código, la misma base PostgreSQL y los mismos mecanismos idempotentes existentes.
- El worker no inicia HTTP, no aplica migraciones y no ejecuta el bootstrap del superadministrador. La API sigue siendo responsable de migraciones y bootstrap.

## Configuración de despliegue

No se añade un servicio de worker al Blueprint automáticamente: la disponibilidad y el coste de Background Workers dependen del plan de Render y no deben cambiarse sin aprobación.

Cuando se autorice y exista una instancia worker persistente:

1. Crear el servicio worker desde el mismo repositorio y rama que la API.
2. Mantener el mismo directorio raíz y comando de compilación que la API.
3. Configurar como comando de inicio:
   `pnpm --filter @workspace/api-server run start:worker`
4. Compartir con la API las variables de conexión y configuración necesarias para PostgreSQL y SportScore. No copiar valores secretos a documentación ni al repositorio.
5. Configurar en la API `BACKGROUND_JOBS_ENABLED=false` únicamente después de confirmar que el worker está activo y saludable.
6. Mantener el worker con reinicio automático ante fallo y al menos una instancia activa.

Hasta completar esos pasos, la API conserva el comportamiento actual: ejecuta los trabajos en el proceso web. Esto evita desactivar tareas antes de que exista un worker.

## Intervalos

- SportScore: `SPORTS_SYNC_INTERVAL_MS`, por defecto 60 000 ms.
- Outbox: `NOTIFICATION_OUTBOX_INTERVAL_MS`, por defecto 15 000 ms.
- Apagado: `WORKER_SHUTDOWN_TIMEOUT_MS`, por defecto 30 000 ms; si una tarea no termina, el proceso sale con error para que el supervisor lo reinicie.
- Valores aceptados: enteros entre 5 000 y 3 600 000 ms. Un valor inválido vuelve al valor predeterminado.
- Las ejecuciones de cada tarea no se solapan dentro de la misma instancia.
- SportScore usa un advisory lock de sesión en PostgreSQL para impedir sincronizaciones simultáneas entre API y workers de distintas instancias. El lock se libera incluso si la sincronización falla.
- El outbox conserva `FOR UPDATE SKIP LOCKED` y leases en PostgreSQL para repartir filas entre procesos sin duplicar la creación de notificaciones.
- El outbox mantiene sus locks, deduplicación, reintentos y transacciones existentes; ejecutar dos workers no debe duplicar entregas.

## Operación y recuperación

- Supervisar los logs estructurados con `role=background-worker`, `task`, `completedAt`, los errores de sincronización y los lotes entregados. Los ticks completados actúan como heartbeat observable; una ausencia prolongada de heartbeats debe generar una alerta externa.
- Reiniciar el proceso tras fallo mediante la política de reinicio del proveedor.
- No ejecutar múltiples instancias de API con jobs habilitados junto a un worker dedicado: al activar el worker, deshabilitar los timers de la API.
- Los intervalos son frecuencia de sondeo, no una garantía de latencia máxima. En particular, un servicio suspendido no puede procesar tareas hasta volver a estar activo.
- La liquidación mantiene sus controles de finality, transacciones e idempotencia existentes; este worker no escribe saldos directamente.

## Verificación antes de activar en producción

- CI compila los dos entrypoints y comprueba que `dist/index.mjs` y `dist/worker.mjs` existen.
- CI arranca el worker contra PostgreSQL de integración, envía `SIGTERM` y verifica los logs de inicio y apagado completo.
- Ejecutar el worker contra PostgreSQL de pruebas y verificar inicio, sincronización, entrega de outbox y apagado SIGTERM.
- Confirmar que una única instancia posee los timers programados.
- Verificar recuperación tras reinicio y ausencia de notificaciones duplicadas.
- No cambiar la configuración de Render ni activar `BACKGROUND_JOBS_ENABLED=false` hasta completar las verificaciones y obtener autorización de despliegue.
