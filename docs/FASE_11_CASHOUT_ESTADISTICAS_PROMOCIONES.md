# Fase 11 — Cash Out, estadísticas y promociones

## Cash Out

- POST /api/bets/:id/cashout/quote crea una cotización vinculada al usuario y a la apuesta, válida durante 15 segundos.
- POST /api/bets/:id/cashout acepta la cotización una sola vez. La clave Idempotency-Key es obligatoria.
- La cotización se calcula con la ganancia potencial almacenada, las cuotas actuales de las selecciones pendientes y neutraliza las cuotas originales de selecciones anuladas. Las selecciones ya ganadas permanecen incorporadas en la ganancia potencial almacenada. Esto evita sobrevalorar combinadas parcialmente liquidadas. Se aplica un margen configurable mediante CASHOUT_MARGIN_BPS (por defecto 800 puntos básicos; máximo 3000).
- Las solicitudes de cotización están limitadas por cuenta a 20 por minuto mediante el limitador compartido PostgreSQL; el bloqueo devuelve HTTP 429 y Retry-After.
- La aceptación comprueba la huella y el tipo de la clave de idempotencia; una clave asociada a otra operación o payload no se puede reutilizar.
- La ejecución vuelve a comprobar cuotas, mercados, eventos y saldo dentro de una transacción PostgreSQL. Marca la apuesta como cashed_out, cierra sus selecciones pendientes, libera el saldo retenido y acredita el importe ofrecido.
- Se registra la operación bet_cashout en el registro financiero inmutable y un movimiento de tipo adjustment.
- Si el mercado deja de estar disponible, la cotización vence o cambia el importe, la operación se rechaza y debe solicitarse una cotización nueva.

La cotización es un cálculo interno de la plataforma de demostración, no una oferta de un proveedor de trading en tiempo real. Antes de operar comercialmente debe validarse el modelo de precios, límites, reglas deportivas y tratamiento de apuestas parcialmente resueltas.

## Estadísticas

GET /api/bets/stats?from=<ISO>&to=<ISO> ejecuta agregaciones en PostgreSQL sin cargar todas las apuestas en memoria. Devuelve totales por estado, volumen apostado, pagos de apuestas ganadas, pagos por Cash Out y win rate. El win rate usa únicamente apuestas decididas (ganadas + perdidas); excluye pendientes, anuladas y Cash Out. El rango es opcional y to es exclusivo.

Los informes administrativos y el dashboard incluyen los pagos de Cash Out al calcular el total pagado y el resultado de la plataforma.

## Promociones

- El administrador puede crear campañas de mejora de ganancia potencial con código, porcentaje, vigencia, límite global y límite por usuario.
- El administrador puede pausar o reactivar una campaña desde el panel de promociones.
- Los usuarios ven las campañas activas y pueden introducir el código en el boleto antes de apostar.
- La validación, reserva del uso y asociación con la apuesta se realizan dentro de la misma transacción que registra la apuesta.
- La promoción incrementa potential_win, no el saldo ni el importe apostado. Al liquidar una apuesta ganadora, el backend recupera el porcentaje de la redención asociada a esa apuesta y aplica la mejora al pago base con redondeo exacto a centavos. El mismo importe se acredita en cartera, historial y registro financiero; la liquidación no depende de que la campaña siga activa ni de cambios posteriores en su configuración.
- El porcentaje está limitado a 100%; los límites de ganancia de la plataforma siguen aplicándose después de la mejora.

No se implementan bonos de efectivo, créditos retirables, rollover ni conversión de puntos. La promoción de esta fase es exclusivamente una mejora de ganancia potencial aplicada a una apuesta elegible.

## Migración

Aplicar las migraciones 0012_cashout_promotions.sql y 0013_cashout_idempotency_type.sql después de la migración 0011. La migración 0013 amplía la restricción de financial_request_idempotency para aceptar bet, withdrawal y cashout; no modifica la migración histórica 0007 y es compatible con bases que ya la aplicaron. El journal Drizzle queda actualizado al índice 13.

## Verificación requerida

1. Ejecutar typecheck y build de API y frontend.
2. Ejecutar pruebas unitarias de cálculo de Cash Out.
3. Aplicar las migraciones 0012 y 0013 sobre PostgreSQL limpio y sobre una base que ya tenga aplicadas las migraciones 0000–0012; comprobar que la restricción acepta cashout y sigue rechazando tipos desconocidos.
4. Probar cotización vencida, mercado bloqueado, cuota cambiada, apuesta liquidada, fondos inconsistentes y doble aceptación concurrente.
5. Probar claves promocionales inválidas, vigencia, límite global, límite por usuario, reintento idempotente y límite de ganancia máxima.
6. Verificar que cashouts y promociones no alteren el importe apostado ni permitan retirar fondos retenidos indebidamente.

## Límites operativos

La fase no habilita apuestas con dinero real. No se realizó despliegue ni se aplicó la migración a una base de producción. La operación comercial requiere revisión independiente de las reglas de Cash Out, las promociones, el cumplimiento regulatorio y los controles financieros.

## Ajustes de revisión de la fase

- El resumen administrativo expone por separado los pagos de apuestas ganadas y los importes abonados mediante Cash Out, manteniendo el total pagado agregado para conciliación.
- Los informes por periodo atribuyen los premios y Cash Out a la fecha de liquidación (`settled_at`), no a la fecha original de creación de la apuesta. El volumen apostado continúa agrupándose por fecha de creación.
- El panel administrativo consume la estructura real de `/api/reports/summary` y `/api/reports/finances`; muestra depósitos, retiros, apuestas, premios y Cash Out en tarjetas y gráfico.
- El panel «Mis Apuestas» presenta también apuestas pendientes, Cash Out realizados, volumen apostado e importe total cobrado por Cash Out. El win rate mantiene la definición documentada: solo ganadas frente a perdidas.
