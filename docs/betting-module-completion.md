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
