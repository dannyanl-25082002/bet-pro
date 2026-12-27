# Fase 8 — CSP y seguridad del frontend

## Cambios

- El servicio estático de Render envía una Content Security Policy aplicada (no solo Report-Only).
- La política bloquea scripts inline y `unsafe-eval`, plugins, iframes, formularios fuera del origen, cambios de base URL y recursos no declarados.
- `connect-src 'self'` funciona con el rewrite `/api/*` del frontend hacia la API; el navegador no necesita conectarse directamente al hostname de la API.
- Se permiten imágenes HTTPS porque los eventos y proveedores de datos pueden entregar escudos/logotipos remotos. Esta excepción queda limitada a imágenes; no habilita conexiones, scripts, estilos ni fuentes externas.
- Los estilos CSS se sirven desde el propio origen. Se permite `style-src-attr 'unsafe-inline'` para los atributos de estilo generados por componentes React/Radix y animaciones; no se permite JavaScript inline.
- Se eliminó la descarga de Google Fonts y se usa una pila tipográfica del sistema.
- Se retiró el overlay de errores de Replit del config del frontend y se quitó `allowedHosts: true` en Vite/preview.
- La API JSON envía una CSP propia con `default-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'` y `form-action 'none'`.
- CI valida las directivas CSP, la configuración de Vite, la ausencia de fuentes externas y sinks HTML peligrosos en el código frontend.

## Validación y límites

- La política se configura en `render.yaml`; Render la aplica cuando se despliega el servicio estático. El cambio de configuración por sí solo no demuestra las cabeceras del dominio ya desplegado.
- Las imágenes remotas HTTPS permanecen permitidas para preservar escudos y recursos deportivos. Se podrá reducir a hosts concretos cuando el inventario de proveedores de imágenes sea estable.
- `style-src-attr 'unsafe-inline'` es una excepción deliberada para estilos dinámicos; no habilita scripts.
- La política debe verificarse en el navegador contra el dominio real después del despliegue, revisando la consola y los reportes CSP. No se ha desplegado ni se ha ejecutado una prueba de navegador contra producción en esta fase.
