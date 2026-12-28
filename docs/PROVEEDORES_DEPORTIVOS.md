# Evaluación e integración de proveedores deportivos para BetPro

Actualizado: 28 de diciembre de 2026.

## Criterio de integración

BetPro es una plataforma de apuestas. Antes de usar datos externos en eventos que aceptan apuestas hay que confirmar las condiciones comerciales, territoriales y de competición. Las cuotas y mercados permanecen bajo control manual del equipo.

## Candidatos evaluados

| Proveedor | Cobertura útil para BetPro | Plan gratuito | Estado |
|---|---|---|---|
| SportScore | Fútbol, baloncesto, tenis | ~10.000 llamadas/24 h/IP; caché upstream de 60 s; atribución visible obligatoria | Integrado como fuente informativa de marcadores recientes/en vivo. No se usa para crear cuotas, aceptar apuestas ni liquidar resultados. |
| Realtime Sports API | Fútbol, fútbol americano, baloncesto, béisbol, UFC/boxeo | 1.000 llamadas el primer mes; luego 125/mes | Bloqueado para decisiones de apuestas según sus FAQ. |
| API-Sports | Fútbol, baloncesto, béisbol, voleibol, MMA | 100 llamadas/día por API | Requiere licencia/autorización escrita aplicable a publicación comercial y apuestas. |

SportScore no cubre béisbol, voleibol ni MMA/boxeo. Ningún proveedor gratuito examinado cubre por sí solo los seis deportes con permisos suficientes. La autorización de operación en Cuba es una declaración del usuario; no sustituye licencias de datos o derechos de competición que pudieran ser exigibles.

## Adaptador SportScore implementado

- Endpoint de lectura: `GET /api/providers/sportscore/matches?sport=football|basketball|tennis&limit=1..50`.
- Consulta oficial `GET https://sportscore.com/api/widget/matches/`; no requiere API key.
- Normaliza identificador, participantes, marcador, estado, fecha y competición. Descarta filas incompletas y no importa cuotas ni datos de liquidación.
- Cache en memoria del backend durante 60 segundos; el backend solicita el máximo documentado de 50 registros y reutiliza la respuesta para evitar que una consulta pequeña reduzca la caché de otros usuarios.
- La interfaz consulta al abrir la página de cada deporte compatible y refresca como máximo cada 60 segundos. No hay cron ni polling en segundo plano.
- Cada bloque que muestra datos SportScore incluye el enlace visible “Powered by SportScore”.
- El feed es informativo y separado de los eventos BetPro. No crea ni modifica eventos, mercados, cuotas, apuestas, saldos o liquidaciones. Los resultados externos no se usan como fuente única para decisiones financieras.
- Béisbol, voleibol y MMA/boxeo siguen sin proveedor habilitado.

## Seguridad y límites

- No se guarda una credencial para SportScore: su API pública no requiere clave.
- No se habilitan scraping, rotación de IP ni endpoints no documentados.
- Errores upstream responden con error controlado y no afectan los eventos existentes.
- Esta fase no modifica el esquema ni ejecuta migraciones en Neon y no modifica Render.

## Fuentes

- SportScore Developer Portal: https://sportscore.com/developers/
- SportScore términos: https://sportscore.com/developers/terms/
- Realtime Sports API FAQ: https://www.realtimesportsapi.com/faq
- API-Sports términos: https://www.api-football.com/terms
