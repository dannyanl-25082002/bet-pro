# Estado de cierre del módulo de apuestas

Esta entrega amplía el módulo BetPro existente. No constituye una segunda plataforma ni habilita automáticamente eventos, mercados o cuotas.

## Incluido en esta entrega

- Se conserva el catálogo actual de deportes. La gestión de competiciones del proveedor se incorpora para fútbol, baloncesto y tenis, que son los deportes cubiertos por el feed SportScore integrado.
- Metadatos de evento opcionales: jornada, fase, recinto y detalles específicos.
- Búsqueda y paginación de competiciones en servidor.
- Conteo de eventos apostables por liga: próximos/en vivo con mercado activo, no bloqueado y cuota activa válida.
- Cuenta regresiva de inicio en el detalle de evento.
- Compartir tickets con códigos aleatorios de 16 caracteres hexadecimales, vencimiento a 30 días y vista pública de solo lectura. La vista no expone titular, correo, saldo, importe apostado ni datos financieros.
- La migración está registrada en el journal de Drizzle y es idempotente.

## Capacidades ya presentes que se conservan

- Apuestas simples, combinadas entre eventos y combinadas del mismo partido.
- Validación de incompatibilidades en combinadas del mismo evento.
- Cuotas introducidas manualmente por el operador.
- Catálogo público condicionado a mercados/cuotas válidos.
- Suspensión de eventos finalizados/cancelados para revisión administrativa, sin liquidación automática ciega.
- Mercados que dependen de datos estadísticos no disponibles permanecen sujetos a resolución manual.

## Pendiente para considerar completo el prompt original

1. **Combo del Día administrable:** falta una entidad/flujo de administración para que el personal seleccione y publique una combinación curada, con validación de vigencia y cuotas.
2. **WebSocket real:** la actualización actual usa polling. Hace falta canal WebSocket autenticado, reconexión, control de suscripciones y fallback.
3. **Reglas por deporte:** falta una sección editorial completa y revisada por deporte; no se deben presentar reglas federativas no verificadas como oficiales.
4. **Liquidación ampliada:** mitades, córners, tarjetas y estadísticas individuales requieren resultados desglosados y verificables. Hasta tenerlos, esos mercados deben seguir manuales.
5. **Cobertura de ligas/proveedores:** los 16 deportes son categorías de catálogo, no una afirmación de que exista un proveedor gratuito y autorizado para todos.

## Operación

- Aplicar la migración 0022 en el entorno objetivo antes de usar compartir tickets y los nuevos metadatos. La migración no añade deportes ni crea ligas ficticias.
- No desplegar ni modificar la base de producción como parte de esta PR.
- No crear fixtures ni cuotas de demostración en datos reales.

## Funcionalidades añadidas en esta rama

### Combo del Día
Migration `0023_daily_combos.sql`.
- `GET /api/daily-combos/today`: devuelve el combo publicado para la fecha local de Cuba; lo oculta si alguna selección dejó de ser válida.
- `GET /api/daily-combos/admin`: lista combos para personal con permiso `events.manage`.
- `POST /api/daily-combos/admin`: guarda un borrador con 2–10 selecciones de eventos distintos. El backend valida evento, mercado, cuota y disponibilidad.
- `PATCH /api/daily-combos/admin/:id`: publica, devuelve a borrador o archiva. Publicar vuelve a validar las selecciones.
- El administrador lo gestiona desde Eventos. En portada se puede cargar al cupón existente. No crea apuestas ni mueve saldo; el envío normal vuelve a validar precios y disponibilidad.

### Liquidación con estadísticas verificadas
El endpoint existente `POST /api/events/:id/settle` acepta un objeto `statistics` opcional:
- Marcadores al descanso y segundo tiempo.
- Córners totales y por equipo.
- Tarjetas totales, amarillas y rojas por equipo.
- Estadísticas individuales con `playerStats: [{ player, stat, value }]`.
Los mercados solo se resuelven cuando el dato requerido está presente y coincide con el tipo/selección. Sin datos, líneas no soportadas o etiquetas ambiguas, se mantiene resolución manual. Las estadísticas aceptadas se guardan con el evento; un reintento no puede sustituirlas por un conjunto distinto. El panel de liquidación administrativa incluye un campo JSON para introducir estadísticas verificadas.

### Canal WebSocket de eventos en vivo
Endpoint público de solo lectura: `/api/ws/live` (usar `wss` en HTTPS).
- Envía un snapshot al conectar y cada 15 segundos mientras existan clientes.
- Incluye únicamente eventos live que tienen al menos un mercado y cuota publicables.
- Publica marcador, datos del evento y cuotas activas.
- Refresca los fixtures seleccionados del proveedor, pero no usa el proveedor para fijar cuotas ni liquidar apuestas.
- El frontend reconecta con backoff y refresca consultas REST. REST sigue siendo la fuente de verdad.

## Migración y despliegue
La migración 0023 se incluye en el repositorio, pero no se ha aplicado a Neon. Esta rama tampoco se ha desplegado en Render. No modifica saldos, transacciones, apuestas ni tickets existentes. La aplicación de migraciones y el despliegue requieren autorización operativa independiente.
