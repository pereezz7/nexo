# Nexo

Controla tus ordenadores desde cualquier dispositivo (**Windows, macOS, Linux, Android e iOS**): escritorio remoto VNC, explorador de archivos SFTP y monitorización en tiempo real, tanto en tu red local (**Wi-Fi / LAN**) como **fuera de casa** (**Tailscale** + **Cloudflare Tunnel**).

## Qué incluye

- **App de escritorio (Electron)**: ventana nativa con bandeja del sistema (*system tray*). Al cerrarla sigue en segundo plano sirviendo de puente para tus móviles y tablets, con acceso rápido para copiar el código de acceso.
- **App móvil (Capacitor)**: proyectos nativos generados en `android/` e `ios/` que reutilizan la misma interfaz y conmutan automáticamente entre la dirección local y la remota.
- **App web instalable (PWA)**: también accesible desde cualquier navegador sin instalar nada.
- **Doble acceso fuera de casa**:
  - **Tailscale**: conecta tus equipos de forma privada y cifrada sin abrir puertos en el router.
  - **Cloudflare Tunnel**: expone Nexo por HTTPS gratis sin necesidad de VPN en el móvil (modo rápido `trycloudflare.com` sin cuenta o con token y dominio propio).
- **Funciones de control remoto**:
  - Panel de conexiones con carpetas, iconos por dispositivo, temas y comprobación de estado (`SSH` / `VNC` + latencia).
  - Explorador de archivos **SFTP** (navegación, vista previa de código/imágenes/vídeo/audio, subida de archivos/carpetas, descarga individual y `.tar.gz`, renombrar, mover, eliminar).
  - Escritorio remoto **VNC** (noVNC) por **túnel SSH** por defecto, con modo táctil, **modo trackpad**, teclado móvil, atajos (`⌘`, `Ctrl+Alt+Del`, Mission Control, copiar/pegar, flechas) y portapapeles.
  - Monitorización en vivo de **CPU, memoria, disco, carga, uptime y GPU (NVIDIA)** por SSH (Linux, macOS y Windows).

## Arrancar la app de escritorio

```powershell
cd C:\Users\Hugo\.gemini\antigravity\scratch\orbit-web
npm.cmd install
npm.cmd run desktop
```

La app de escritorio inicia el servidor puente integrado automáticamente y entra directa al panel (no te pide el código en el propio PC). En **Ajustes → Acceso remoto (fuera de casa)** verás el código de acceso y tus direcciones para enlazar el móvil.

### Compilar el instalador de Windows (`.exe`)

```powershell
npm.cmd run build:win
```

También disponibles en sus respectivos sistemas:
- `npm.cmd run build:mac`
- `npm.cmd run build:linux`

### Solo servidor puente (sin ventana Electron)

```powershell
npm.cmd start
```

Variables opcionales: `PORT` (por defecto `8686`), `HOST` (por defecto `0.0.0.0`), `NEXO_DATA` (carpeta de datos; por defecto `./data`, o `%APPDATA%\Nexo\data` en la app de escritorio).

## Acceso desde fuera de casa (Tailscale + Cloudflare Tunnel)

### Opción 1: Tailscale (recomendado para uso personal)
1. Instala [Tailscale](https://tailscale.com/download) en tu PC servidor, tus demás ordenadores y tu móvil.
2. Inicia sesión con la misma cuenta en todos.
3. En **Nexo → Ajustes → Acceso remoto**, verás tu IP de Tailscale (`http://100.x.y.z:8686`).
4. Usa esa dirección como **Servidor remoto** en el móvil (y añade las IPs de Tailscale en cada conexión para conmutación automática LAN ↔ Tailscale).

### Opción 2: Cloudflare Tunnel (HTTPS sin VPN en el móvil)
1. Instala `cloudflared` en tu PC (Windows PowerShell):
   ```powershell
   winget install Cloudflare.cloudflared
   ```
2. En **Nexo → Ajustes → Acceso remoto → Cloudflare Tunnel**, pulsa **Iniciar**.
   - **Sin cuenta (Quick Tunnel)**: genera al momento una URL pública `https://xxxx.trycloudflare.com` (cambia si reinicias el túnel).
   - **Con dominio propio (opcional)**: introduce tu *Hostname* y *Token del túnel* en Ajustes para tener una dirección fija.
   - Puedes activar **Iniciar túnel al arrancar** para no tener que encenderlo manualmente.

## App móvil (Android e iOS con Capacitor)

Los proyectos nativos ya están creados en `android/` e `ios/`.

Cada vez que cambies algo en `public/`, sincroniza los cambios con:
```powershell
npm.cmd run mobile:sync
```

- **Android**: abre la carpeta `android/` en **Android Studio** para ejecutar en tu móvil o compilar el APK/AAB.
- **iOS**: abre la carpeta `ios/` en **Xcode** (requiere un Mac) para compilar e instalar en iPhone/iPad.
- Al abrir la app móvil por primera vez, introduce:
  - **Servidor local (Wi-Fi)**: ej. `http://192.168.1.42:8686`
  - **Servidor remoto (Tailscale / Cloudflare)**: ej. `https://tu-tunel.trycloudflare.com` o `http://100.x.y.z:8686`
  - **Código de acceso**: el que aparece en *Ajustes → Acceso remoto* en tu PC.

La app prueba primero el servidor local y, si estás fuera de casa, cambia automáticamente al servidor remoto usando un **token Bearer** persistente.

## Configurar tus ordenadores destino

- **macOS**: *Ajustes del Sistema → General → Compartir* → activa **Sesión remota** (SSH) y **Compartir pantalla** (VNC, puerto `5900`).
- **Linux**: `sudo apt install openssh-server && sudo systemctl enable --now ssh` y un servidor VNC en `127.0.0.1:5900` (`x11vnc`, `tigervnc-standalone-server` o `wayvnc`).
- **Windows**: activa **Servidor OpenSSH** (`sshd`) y, para escritorio remoto, instala **TightVNC** o **TigerVNC** en el puerto `5900`.

## Seguridad y privacidad

- Contraseñas, claves SSH, contraseñas VNC y tokens (Tailscale API y Cloudflare Tunnel) se cifran en disco con **AES-256-GCM** usando una clave local en `secret.key`.
- Verificación **TOFU** de claves de host SSH (`SHA256:...`).
- Tráfico **VNC dentro de túnel SSH** por defecto hacia `127.0.0.1:<puerto VNC>`.
- Autenticación mediante cookie `HttpOnly` (`nexo_session`) o token `Authorization: Bearer` para clientes móviles nativos, con límite de intentos fallidos.
- La exportación de perfil (`nexo-profile.json`) excluye contraseñas, claves SSH y huellas de confianza.
