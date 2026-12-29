# Guía para publicar TruePrint en la Microsoft Store

Cuando Microsoft apruebe tu cuenta de desarrollador (**Tomodachi Chile**) en https://storedeveloper.microsoft.com/es-ES/onboarding:

### 1. Crear el producto en Partner Center
1. Entra a https://partner.microsoft.com/dashboard/windows/overview
2. Haz clic en **Apps and games → + New product → MSIX or PWA app**.
3. Reserva el nombre **TruePrint** (o el nombre que elijas).
4. Ve a **Product management → Product identity** y copia estos dos valores exactos:
   - `Package/Identity/Name` (ej. `TomodachiChile.TruePrint`)
   - `Package/Identity/Publisher` (ej. `CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`)

### 2. Generar el paquete `.msix` (con menú click derecho nativo de Windows 11)
En PowerShell, dentro de `E:\Antigravity\AO Labs\trueprint`, ejecuta:
```powershell
.\msix\build-msix.ps1 -IdentityName "TU_IDENTITY_NAME" -PublisherId "TU_PUBLISHER_ID"
```
Esto compila `trueprint.exe` + `trueprint_shell.dll` (menú moderno de Windows 11) y genera `msix\TruePrint_0.2.0.0_x64.msix`.

> **Nota:** No necesitas firmar el `.msix` manualmente para subirlo a la Store — Microsoft lo firma automáticamente con su certificado oficial al publicarlo.

### 3. Subir a Partner Center
1. Crea un envío (**Start your submission**).
2. En **Packages**, sube `msix\TruePrint_0.2.0.0_x64.msix`.
3. En **Properties → Privacy policy URL**, pega:
   `https://github.com/Tomodachi-Chile/trueprint/blob/main/PRIVACY.md`
4. En **Store listings**, agrega español (`es`) e inglés (`en`), el ícono `msix\Assets\StoreListingIcon300x300.png` y 2–3 capturas de pantalla de TruePrint.
5. En **Notes for certification**, puedes poner:
   *"TruePrint is a local color-managed illustration printing utility using LittleCMS and Win32 printing APIs. It uses runFullTrust to communicate with local printer drivers and system ICC profiles, and includes a Windows 11 File Explorer context menu extension (IExplorerCommand)."*
6. Haz clic en **Submit to the Store** (la revisión suele tardar 1 a 3 días).
