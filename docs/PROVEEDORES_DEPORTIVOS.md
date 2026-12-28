# Evaluación de proveedores deportivos para BetPro

Actualizado: 28 de diciembre de 2026.

## Criterio de integración

BetPro es una plataforma de apuestas. Por tanto, no basta con que una API tenga un plan gratuito o permita aplicaciones comerciales en general. Antes de utilizar sus datos en eventos que aceptan apuestas se debe confirmar por escrito:

1. Que el uso en una plataforma de apuestas está permitido.
2. Que las competiciones y los territorios cubiertos pueden publicarse en el mercado objetivo.
3. Qué atribución, límites de caché y frecuencia de consulta exige el proveedor.
4. Que los resultados utilizados para mostrar eventos o apoyar la liquidación cuentan con una fuente de verificación independiente.
5. Que el adaptador está probado y que la credencial está guardada cifrada en backend.

## Candidatos evaluados

| Proveedor | Cobertura útil para BetPro | Plan gratuito | Estado |
|---|---|---|---|
| SportScore | Fútbol, baloncesto, tenis | ~10.000 llamadas/24 h/IP; atribución visible | Pendiente de aprobación expresa para apuestas y revisión de jurisdicción. No usar como única fuente financiera. |
| Realtime Sports API | Fútbol (23 competiciones), fútbol americano, baloncesto, béisbol, UFC/boxeo | 1.000 llamadas primer mes; luego 125/mes | No apto para decisiones de apuestas según sus FAQ. |
| API-Sports | Fútbol, baloncesto, béisbol, voleibol, MMA | 100 llamadas/día por API | Requiere autorización/licencias adicionales para publicación y uso en apuestas. |

Ninguno cubre por sí solo los seis deportes solicitados con una autorización gratuita clara para el uso previsto. La cobertura combinada tampoco resuelve las restricciones de licencia.

## Decisión técnica

- Ningún proveedor se crea, activa ni consulta automáticamente por defecto.
- Las cuotas y mercados siguen siendo exclusivamente manuales.
- El catálogo de candidatos sirve para planificación; no implica disponibilidad ni autorización.
- La habilitación exige aprobación comercial, autorización específica de uso en apuestas, revisión de jurisdicción, adaptador verificado y credencial configurada.
- No se modifica la base de datos, los eventos, los mercados, las cuotas, las apuestas ni los saldos en esta etapa.
- No se habilitan scraping, rotación de IP ni endpoints no documentados.

## Fuentes oficiales

- SportScore API y términos: https://sportscore.com/developers/ y https://sportscore.com/developers/terms/
- Realtime Sports API FAQ: https://www.realtimesportsapi.com/faq
- API-Sports términos: https://www.api-football.com/terms
