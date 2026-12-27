# Fase 9 — Juego responsable y cumplimiento normativo

## Implementación

- Se mantienen los límites de apuesta diarios, semanales y mensuales existentes.
- Se añaden límites configurables de pérdidas y depósitos por día, semana y mes.
- Se añaden períodos de enfriamiento, autoexclusión temporal y autoexclusión permanente.
- Los límites y restricciones se aplican también en PostgreSQL mediante triggers, no solo en la interfaz/API. Los triggers serializan operaciones por cuenta bloqueando la fila del usuario.
- La auditoría de cambios de juego responsable es append-only.
- La API de usuario se expone en `/api/responsible-gaming`; el resumen administrativo está en `GET /api/responsible-gaming/admin/overview`. La cola de revisión de edad está en `GET /api/responsible-gaming/admin/age-verification/pending` y la acción de revisión en `POST /api/responsible-gaming/admin/users/:id/age-verification`.

## Reglas de protección

- Una autoexclusión activa no se puede cancelar ni acortar desde la cuenta.
- Una autoexclusión permanente no puede revertirse mediante la API.
- Un período de enfriamiento activo no se puede cancelar ni acortar.
- Los depósitos pendientes y aprobados cuentan para los límites de depósito, evitando que varias solicitudes simultáneas los eludan.
- Las pérdidas se calculan de forma conservadora sumando apuestas perdidas y apuestas pendientes como exposición máxima dentro del período correspondiente. El límite se vuelve a evaluar en el trigger PostgreSQL.

## Cumplimiento y límites

- El registro exige una declaración de mayoría de edad y aceptación de términos. En producción, la API bloquea apuestas y depósitos mientras `REQUIRE_AGE_VERIFICATION` no esté desactivado explícitamente y el usuario no tenga `age_verified_at`.
- Se incorpora una cola administrativa para revisar y registrar la verificación de edad. El administrador debe revisar la evidencia mediante el proceso KYC externo aplicable y dejar un motivo; la plataforma no almacena copias de documentos de identidad.
- La plataforma todavía necesita un proveedor/proceso KYC/edad apropiado para el territorio donde opere, revisión legal local, licencias, geolocalización y reglas de conservación de datos antes de operar comercialmente.
- No se declara certificación legal, regulatoria ni de juego responsable.
- No se habilitan pasarelas ni apuestas con dinero real.

## Migración y validación

- Migración `0011_responsible_gaming.sql`.
- Ejecutar CI completo, incluyendo PostgreSQL real, migración desde base vacía y desde `database_init.sql`, pruebas de límites y concurrencia antes de integrar.
