# Fase 9 — Juego responsable y cumplimiento normativo

## Implementación

- Se mantienen los límites de apuesta diarios, semanales y mensuales existentes.
- Se añaden límites configurables de pérdidas y depósitos por día, semana y mes.
- Se añaden períodos de enfriamiento, autoexclusión temporal y autoexclusión permanente.
- Los límites y restricciones se aplican también en PostgreSQL mediante triggers, no solo en la interfaz/API. Los triggers serializan operaciones por cuenta bloqueando la fila del usuario.
- La auditoría de cambios de juego responsable es append-only.
- La API de usuario se expone en `/api/responsible-gaming`; el resumen administrativo está en `GET /api/responsible-gaming/admin/overview`.

## Reglas de protección

- Una autoexclusión activa no se puede cancelar ni acortar desde la cuenta.
- Una autoexclusión permanente no puede revertirse mediante la API.
- Un período de enfriamiento activo no se puede cancelar ni acortar.
- Los depósitos pendientes y aprobados cuentan para los límites de depósito, evitando que varias solicitudes simultáneas los eludan.
- Las pérdidas se calculan sobre apuestas liquidadas como perdidas dentro del período correspondiente. El límite se evalúa de forma conservadora antes de aceptar una nueva apuesta.

## Cumplimiento y límites

- El registro existente exige que el usuario declare ser mayor de 18 años y acepte términos; eso es una declaración, no una verificación documental de identidad/edad.
- La plataforma todavía necesita un proveedor/proceso KYC/edad apropiado para el territorio donde opere, revisión legal local, licencias, geolocalización y reglas de conservación de datos antes de operar comercialmente.
- No se declara certificación legal, regulatoria ni de juego responsable.
- No se habilitan pasarelas ni apuestas con dinero real.

## Migración y validación

- Migración `0011_responsible_gaming.sql`.
- Ejecutar CI completo, incluyendo PostgreSQL real, migración desde base vacía y desde `database_init.sql`, pruebas de límites y concurrencia antes de integrar.
