# CipherChat — mensajería privada

App de Next.js App Router y Supabase con DMs y salas de grupo. El texto de cada mensaje y los bytes de los archivos se cifran en el navegador usando únicamente Web Crypto API. No se usan paquetes de criptografía externos.

## Configuración

1. Creá un proyecto Supabase y habilitá **Email/Password** en Authentication → Providers. Desactivá la confirmación de correo: la app no pide emails y mapea cada `@username` al email sintético `username@cipherchat.local`.
2. Copiá `.env.local.example` a `.env.local` y completá la URL y la clave pública/anon del proyecto. Nunca uses una `service_role` key en el cliente.
3. Ejecutá [`supabase/schema.sql`](./supabase/schema.sql) en el SQL Editor de Supabase.
4. Instalá dependencias e iniciá la app:

   ```bash
   npm install
   npm run dev
   ```

5. Registrá una cuenta con un `@username`, contraseña y el código de invitación inicial `VIP1337`. El código admite 50 usos.

**El SQL es un reinicio limpio:** elimina y vuelve a crear las tablas del prototipo (`profiles`, `messages`, y las tablas nuevas). Aplicalo solo si querés reemplazar ese esquema; guardá los datos existentes antes de ejecutarlo.

Para rotar el código inicial, desactivalo y agregá otro:

```sql
update public.signup_invites set active = false where code = 'VIP1337';
insert into public.signup_invites(code, max_uses, uses, active) values ('TU-CODIGO', 50, 0, true);
```

La función `consume_signup_invite` reserva cada uso en forma atómica y el trigger de `auth.users` rechaza altas sin una reserva vigente. Las invitaciones se consumen una vez por registro.

## Funciones

- **Contactos:** se agregan por búsqueda exacta de `@username`; no se carga un directorio público.
- **DMs:** ECDH P-256 deriva una clave AES-GCM por pareja.
- **Grupos:** cada sala usa una clave AES-GCM aleatoria envuelta con PBKDF2-SHA-256 (100.000 iteraciones), salt aleatorio y PIN de 4 dígitos. El enlace es `/join/<roomId>`; los miembros necesitan además el PIN.
- **Archivos:** imágenes, audio, PDF y documentos de hasta 15 MiB se cifran antes de subirlos al bucket privado `encrypted-attachments`.
- **App Lock:** PIN local de 4 a 6 dígitos, guardado como hash SHA-256 con salt en `localStorage`. Se pide al abrir/refrescar y al volver después de 30 segundos en segundo plano.
- **Backups:** exporta la clave ECDH y las claves de salas del usuario en JSON cifrado con AES-GCM y una contraseña de backup (mínimo 12 caracteres). Importar requiere esa contraseña.
- **Realtime:** mensajes, borrados de mensajes, borrado de salas y eventos temporales de escritura. No hay presencia, estado online ni last seen.

## Claves y límites

- La clave privada ECDH se guarda en IndexedDB y nunca se envía a Supabase. Para permitir un backup cifrado, las claves nuevas son exportables localmente; el archivo de backup solo contiene el bundle dentro de AES-GCM. Protegé la contraseña del backup por separado.
- Las claves locales no exportables creadas por la versión anterior no se pueden convertir en backup: Web Crypto no permite exportarlas. Conservá ese navegador para leer los mensajes antiguos. Crear una identidad nueva deja esos mensajes inaccesibles.
- El PIN de sala tiene solo cuatro dígitos. Un atacante que obtenga los datos de una sala puede probar las 10.000 combinaciones; compartí el PIN por un canal distinto al enlace y no uses salas para secretos de alto riesgo.
- No hay secreto hacia adelante ni verificación independiente de claves públicas de contactos. Para producción sensible hace falta verificación de huellas por otro canal y un protocolo con rotación de claves.
- El App Lock protege la pantalla local; no sustituye el PIN o la contraseña del sistema operativo y no protege contra alguien que controle el navegador desbloqueado.
- Usá HTTPS en producción. `localhost` también habilita Web Crypto durante el desarrollo.

Verificación de producción:

```bash
npm run build
npm start
```
