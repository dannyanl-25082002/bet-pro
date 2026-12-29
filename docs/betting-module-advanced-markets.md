# Ampliación del módulo de apuestas

Esta ampliación se integra en el módulo existente de BetPro; no crea una segunda cartera, un segundo historial ni tablas financieras paralelas.

## Combinadas del mismo partido

El boleto conserva el modo normal y añade el modo «Mismo partido». El modo normal conserva la regla de una selección por evento. El modo de partido permite varias selecciones del mismo evento, pero exige que todas pertenezcan al mismo evento y pasa por una validación adicional del servidor.

La API mantiene `POST /api/bets` y el tipo de apuesta `combined`. El cliente envía `combinationMode: "same_event"`; el backend vuelve a consultar las cuotas, mercados y eventos desde la base de datos y no confía en los identificadores de evento enviados por el navegador. Las selecciones incompatibles se rechazan antes de reservar saldo. La cuota combinada sigue calculándose en el backend con el motor monetario existente.

## Grupos de mercados

Los grupos de fútbol son una capa de presentación sobre los tipos de mercado existentes. Los tipos adicionales admitidos por la API se registran en `artifacts/api-server/src/routes/markets.ts` y sus plantillas administrativas en `artifacts/betpro/src/lib/market-templates.ts`.

Los mercados de córners, tarjetas, periodos, combinaciones y estadísticas de jugadores quedan marcados para liquidación manual hasta que BetPro disponga de datos oficiales suficientes y reglas de liquidación verificadas. No se inventan estadísticas ni se liquidan con el marcador final de goles.

## Pruebas

Las pruebas de `artifacts/api-server/src/lib/bet-combination.test.ts` cubren combinadas compatibles, eventos distintos, selecciones del mismo mercado y contradicciones Sí/No. Se ejecutan con el comando de pruebas del paquete API.

## Pendiente de esta ampliación

Combo del Día y compartir/recuperar tickets mediante código requieren persistencia, endpoints, autorización y políticas de privacidad adicionales. No se incorporan con datos de demostración en la base real. Los grupos que dependen de estadísticas de jugadores/córners requieren además un proveedor que entregue esos datos y una política de suspensión cuando falten.
