# Fase 12 — estabilización y preparación operativa para Cuba

## Alcance

Esta fase sustituye la antigua propuesta de multiempresa y expansión internacional. BetPro mantiene un único operador y su alcance operativo actual se limita a Cuba. No se incorporan tenants, nuevas jurisdicciones ni pasarelas de pago.

El objetivo es reforzar la estabilidad de la API y de los procesos de fondo, proteger la integridad de las operaciones existentes y mejorar las verificaciones automatizadas antes de cualquier despliegue.

## Cambios de esta entrega

### Apagado ordenado de la API

- Las tareas programadas de sincronización SportScore y entrega del notification outbox se ejecutan como máximo una vez por tipo dentro del proceso API; los ticks que coinciden reutilizan la promesa activa en lugar de solaparse.
- Al recibir SIGTERM o SIGINT, la API deja de aceptar trabajo programado y comienza el drenaje HTTP.
- Después de cerrar las conexiones HTTP activas, espera las tareas SportScore y outbox que ya estaban en curso.
- Solo después de terminar esas tareas cierra el pool PostgreSQL.
- Se conserva el límite de apagado existente mediante SHUTDOWN_TIMEOUT_MS. Si una tarea queda bloqueada más allá del límite, el proceso termina con error para que el supervisor lo recupere.

### Verificación CI

- El flujo de integración ahora conserva el PID de la API.
- Después del recorrido de extremo a extremo y la prueba de recuperación MFA, CI envía SIGTERM, espera la salida del proceso y comprueba los logs de inicio y finalización del apagado ordenado.
- La prueba usa PostgreSQL efímero de CI; no accede a la base real.

## Límites de seguridad y operación

- No se modifican saldos, apuestas, depósitos, retiros ni registros financieros existentes.
- No se cambian secretos, variables de entorno ni configuración de Render o Neon.
- No se activa ni desactiva el worker dedicado ni se cambia BACKGROUND_JOBS_ENABLED.
- La API conserva el comportamiento actual hasta que el despliegue gradual del worker sea aprobado y verificado por separado.
- SportScore continúa siendo fuente de resultados y estados, no de cuotas ni de movimientos de fondos.

## Criterios de aceptación de la fase

1. Tipos TypeScript, tests unitarios y compilación de API/worker en verde.
2. Integración PostgreSQL completa en verde.
3. El worker completa sus tareas y registra apagado ordenado.
4. La API termina su apagado ordenado sin cerrar PostgreSQL antes de que terminen sus tareas de fondo.
5. La construcción Docker queda en verde.
6. La revisión del PR no detecta cambios que alteren el flujo financiero o amplíen el alcance fuera de Cuba.

## Pendiente antes de producción

CI no sustituye la verificación del entorno real. Antes de considerar esta fase lista para operación, habrá que revisar por separado el estado de los servicios, los heartbeats del worker, la salud de PostgreSQL, la recuperación tras reinicio y los logs recientes. Cualquier cambio o despliegue en Render/Neon requiere autorización explícita y no forma parte de esta entrega.
