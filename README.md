# Turnea 🗓️

**Los turnos de tu equipo, sin perseguir a nadie por WhatsApp.**

App para encargados de tiendas, hospitales, residencias, restaurantes… que hoy organizan los turnos a mano o por WhatsApp.
Nace de «Programación de sonido» (la app de la iglesia), convertida en un producto para cualquier equipo.

## Qué hace

**Encargado** (con cuenta):
- **Crea su equipo** en un minuto (registro abierto; cada negocio ve solo sus datos).
- **Turnos con horario**: Mañana 9–15, Tarde 15–21, Noche 22–6 (cruza la medianoche)… con los días en que hay ese turno y cuántas personas hacen falta.
- **Personas** del equipo con puesto, móvil y horas máximas por semana. **No necesitan cuenta**: cada una recibe un enlace privado por WhatsApp.
- **Planificar**: por cada día y turno ve quién marcó que puede, asigna con un toque y ve el contador `2/3`. Avisos (`!`) de ausencias, turnos que se solapan y exceso de horas.
- **Recordatorio por WhatsApp** a quien aún no ha respondido (con su enlace).
- **Copiar la semana anterior** (se salta a quien tenga ausencia aprobada).
- **Nota del día** (festivo, inventario, rebajas…).
- **Horas de la semana** por persona.
- **Publicar**: hasta que no publicas, el equipo no ve nada. Al publicar, cada uno ve sus turnos.
- **Ausencias** con aprobación (pendiente → aprobada / rechazada) y aviso en la pestaña.
- **Cambios de turno**: un empleado ofrece su turno, un compañero lo coge y el encargado lo aprueba en *Solicitudes*; el cuadrante se actualiza solo.
- **Fichajes (registro de jornada)**: entrada, pausa, vuelta y salida desde el enlace del empleado, con la hora del servidor y sin GPS. El encargado ve quién está trabajando, corrige con motivo (nada se borra: se anula y queda registrado) y exporta a CSV para la gestoría (resumen trabajado vs. planificado y registro completo). **Opcional y apagado de serie**: se activa en *Ajustes* solo si el negocio no ficha ya con otra herramienta (Holded, Factorial, Sesame…).
- **Avisos de cambios**: si cambias una semana ya publicada, cada persona lo ve marcado en su enlace y tú tienes un botón para avisarle por WhatsApp.
- **Imagen y texto del cuadrante** para mandarlo al grupo.
- **Varios encargados** por equipo, plazo de disponibilidad configurable, **borrar cuenta** desde la app.

**Empleado** (con su enlace `/e/…`):
- **Mis turnos**: próximos turnos publicados, con quién le toca y la nota del día; vista de *Todo el equipo*; aviso cuando su horario cambia.
- **Fichar** con un botón grande (entrada, pausa, vuelta, salida) y ver sus horas de la semana.
- **Ceder un turno** o **coger** uno que ofrece un compañero.
- **Disponibilidad**: marca en qué turnos puede cada día, hasta 4 semanas vista. Puede cambiarla hasta el plazo.
- **Ausencias**: pide días libres y ve si se los aprueban.
- **Calendario**: se suscribe una vez y sus turnos aparecen solos en Google / Apple / Outlook.

## Qué se quitó de la app de la iglesia

Textos religiosos, colores de la iglesia, «festivo = una hora antes», el formulario con nombre escrito a mano (ahora cada persona tiene su enlace y no hay duplicados), y toda la configuración de Tailscale / LaunchAgents de tu Mac (para un producto público se usa un hosting).

## Ponerla en marcha en tu ordenador

Necesita **Node.js 22.13 o superior**. Sin dependencias.

```bash
cd "App disponibilidad de turnos"
npm start          # http://localhost:3200
npm test           # pruebas automáticas
```

Los datos se guardan en `data/turnea.db` (SQLite). Copia de seguridad manual: `npm run copia` (van a `~/Copias-turnea`).

## Variables de entorno

En tu ordenador, ponlas en el archivo **`.env`** (copia `.env.example`): `npm start` lo lee solo y no se sube a git. En el hosting, se ponen en su apartado de variables.

| Variable | Por defecto | Para qué sirve |
|---|---|---|
| `PORT` | `3200` | Puerto (3000 y 3001 son de la app de la iglesia) |
| `HOST` | `0.0.0.0` | Dónde escucha |
| `DATA_DIR` | `./data` | Carpeta de la base de datos (en hosting, un volumen persistente) |
| `PUBLIC_URL` | (vacío) | Dirección pública, p. ej. `https://app.turnea.es`. Se usa en enlaces de empleado y calendario |
| `TRUST_PROXY` | (vacío) | `1` si va detrás de un proxy (Railway, Fly, Caddy, Nginx) |
| `SIGNUP_OPEN` | `1` | `0` para cerrar el registro de equipos nuevos (fase de pruebas) |
| `ADMIN_EMAILS` | (vacío) | Correos de los administradores globales, separados por comas. Ven el panel `/admin` |
| `GOOGLE_CLIENT_ID` | (vacío) | Para «Iniciar sesión con Google». Sin esta y la siguiente, el botón no aparece |
| `GOOGLE_CLIENT_SECRET` | (vacío) | Secreto de Google. **No lo subas a git ni lo compartas** |
| `TZ` | la del sistema | Zona horaria de los plazos, p. ej. `Europe/Madrid` |

## Publicarla en internet (paso 1)

Necesita HTTPS y disco persistente. Lo más sencillo: **Railway** o **Fly.io** con un volumen montado en `/data` y `DATA_DIR=/data`, `TRUST_PROXY=1`, `TZ=Europe/Madrid`, `PUBLIC_URL=https://tu-dominio`. Ya funciona como app instalable (PWA) desde el navegador en Android e iPhone.

## Subirla a Play Store y App Store (paso 2)

La forma más directa sin reescribir nada es **Capacitor**, que envuelve la web en una app nativa:

```bash
npm i -D @capacitor/cli && npm i @capacitor/core @capacitor/android @capacitor/ios
npx cap init Turnea es.turnea.app --web-dir public
# en capacitor.config.json:  "server": { "url": "https://app.turnea.es" }
npx cap add android && npx cap add ios
npx cap open android   # Android Studio → generar .aab para Play Console
npx cap open ios       # Xcode (necesita Mac) → subir a App Store Connect
```

Lo que te van a pedir / conviene saber:
- **Cuentas de desarrollador**: Google Play (pago único) y Apple Developer Program (cuota anual).
- **Política de privacidad pública**: ya está en `/privacidad` como borrador. **Rellena los [CORCHETES]** y que la revise alguien de confianza.
- **Borrar cuenta desde la app**: hecho (Ajustes → Eliminar mi cuenta). Apple lo exige.
- **Icono**: `public/icons/store-1024.png` (sin transparencia). Se regenera con `npm run icons`.
- **Apple es exigente con las apps que son «solo una web»**. Para que no la rechacen conviene añadir algo nativo; lo natural aquí son **notificaciones push** («Ya tienes tus turnos de la semana», «Ana ha pedido vacaciones»). Es el siguiente paso recomendado.
- **El nombre**: antes de publicar, comprueba que «Turnea» esté libre en las dos tiendas, en el registro de marcas (OEPM / EUIPO) y como dominio.

## Ideas para siguientes versiones

Ver el análisis de mercado (reseñas de la competencia) para el detalle y las prioridades.

1. Notificaciones push nativas y recuperar contraseña por correo (necesitan un proveedor de envío).
2. Planes de pago (gratis hasta 10 personas; 19 €/mes hasta 25; 39 €/mes hasta 60) con cobro por web.
3. Varios centros / tiendas por empresa.
4. Una misma persona en dos equipos desde la app instalada.

## Administración global

1. Crea tu cuenta normal en la app (por ejemplo, un equipo llamado «Admin»).
2. Arranca el servidor con tu correo en `ADMIN_EMAILS`: `ADMIN_EMAILS=tu@correo.com npm start`.
3. Inicia sesión y ve a **Ajustes → Abrir panel de administración** (o directamente a `/admin`).

En el panel ves todos los equipos (propietario, nº de encargados y empleados, fecha de alta), puedes **bloquear o desbloquear encargados** y **eliminar equipos** (pide tu contraseña). Cada acción queda en el *Historial de administración*.

Por diseño, el admin **no** ve cuadrantes, ausencias, fichajes ni datos de empleados, y **no** puede entrar como otro usuario. Quien no es admin recibe un 404 en `/admin` y en `/api/admin/…`, como si no existieran. Usa una contraseña larga y única para tu cuenta de admin.

## Iniciar sesión con Google

No hace falta empresa ni ser autónomo: basta con tu cuenta de Google normal. Es gratis.

1. Entra en **console.cloud.google.com** con tu cuenta de Google y crea un proyecto (p. ej. «Turnea»).
2. **APIs y servicios → Pantalla de consentimiento de OAuth** (o «Google Auth Platform → Marca»): tipo **Externo**, nombre «Turnea», tu correo de asistencia y de contacto. Permisos: solo los básicos (`openid`, `email`, `profile`).
3. **Clientes / Credenciales → Crear ID de cliente de OAuth → Aplicación web.** En **URI de redireccionamiento autorizados** añade:
   - `http://localhost:3200/api/auth/google/callback` (para probar en tu ordenador)
   - `https://tu-dominio/api/auth/google/callback` (cuando la publiques; debe coincidir con `PUBLIC_URL`)
4. Copia el **ID de cliente** y el **secreto** y arranca así:
   pégalos en `.env` (`GOOGLE_CLIENT_ID=…` y `GOOGLE_CLIENT_SECRET=…`) y reinicia con `npm start`.
5. Mientras la app esté en modo **«Prueba»** en Google, solo pueden entrar las cuentas que añadas como *usuarios de prueba* (hasta 100). Para abrirla a todo el mundo, pulsa **«Publicar aplicación»**; Google te pedirá la página de inicio, el enlace a `/privacidad` y tu dominio.

Cómo funciona:
- Si ya existe una cuenta con ese correo, entra en ella (y queda vinculada a Google; conserva su contraseña).
- Si es nueva, solo pide el nombre del negocio y aceptar la privacidad.
- Las cuentas creadas con Google no tienen contraseña: en Ajustes pueden **crear una**, y para borrar la cuenta se confirma escribiendo `ELIMINAR`.
- Seguridad: flujo OAuth con PKCE, `state` ligado al navegador y `nonce`; solo se aceptan correos verificados por Google.

Ojo para las tiendas de apps: Google **no permite** su inicio de sesión dentro de apps envoltorio (Capacitor/WebView), y Apple exige ofrecer también «Iniciar sesión con Apple» si la app de iPhone tiene el de Google. En la web y en la PWA funciona sin más.

## Estructura

```
server.js                 Servidor + API + base de datos (SQLite)
public/index.html, app.js Panel del encargado
public/image.js           Imagen y texto del cuadrante
public/e.html, employee.js Vista del empleado (/e/<enlace>)
public/common.js          Utilidades compartidas
public/privacidad.html    Política de privacidad (borrador)
admin/index.html, admin.js Panel de administración global (solo se sirve a administradores)
public/sw.js              Service worker (PWA)
scripts/make-icons.js     Genera los iconos
scripts/copia-seguridad.js Copia de seguridad
tests/*.test.js           Pruebas automáticas (admin.test.js: panel de administración; google.test.js: acceso con Google, con un Google falso)
```

## Seguridad

- Contraseñas cifradas con scrypt; sesiones de 30 días en cookie `HttpOnly`.
- Cada consulta filtra por equipo: un negocio nunca ve datos de otro (probado en `npm test`).
- Límites de intentos en login, registro y enlaces de empleado; protección CSRF; cabeceras de seguridad estrictas (CSP).
- Los enlaces de empleado son aleatorios y largos; si se filtra uno, «Nuevo enlace» invalida el anterior.
