# TruePrint

**Impresión con gestión de color ICC real para ilustraciones en Windows** (programado en **Rust + Tauri v2**, arquitectura lista para macOS y Linux).

## ¿Por qué existe TruePrint?
El asistente clásico *"Click derecho → Imprimir"* de Windows ignora los perfiles ICC incrustados (como **Display P3** o **Adobe RGB**) y suele provocar doble gestión de color con el driver de la impresora, alterando los tonos de tus ilustraciones respecto a lo que obtienes en macOS (ColorSync).

**TruePrint** soluciona esto con un flujo rápido y fiel:
- **Motor de color LittleCMS (`lcms2`) en Rust:** Lee el perfil ICC incrustado en PNG, JPG, TIFF, WebP o BMP y lo convierte con precisión al perfil ICC de tu impresora/papel.
- **Sin doble perfilado:** Desactiva automáticamente Windows ICM (`DMICMMETHOD_NONE`) al enviar los píxeles ya convertidos al driver.
- **Soft-Proofing en vivo + Aviso fuera de gama:** Simula en pantalla cómo saldrán los tonos en papel antes de imprimir.
- **Control total de papel y bordes:** Lee los tamaños y tipos de papel del driver, permite elegir **Con bordes (margen exacto en mm)** o **Sin bordes (Borderless)**, ajuste sin recorte / rellenar / tamaño real, y abre las preferencias nativas del fabricante cuando haga falta.
- **Integrado en el menú Click derecho de Windows:** Al instalar (o desde el interruptor dentro de la app), aparece *"Imprimir con TruePrint"* al hacer click derecho sobre cualquier imagen.

## Desarrollo local
Requisitos: Rust (`msvc`), Node.js 20+.

```bash
npm install
npm run tauri dev
```

## Generar instalador de Windows (.exe NSIS / .msi)
```bash
npm run tauri build
```
Los instaladores quedan en `src-tauri/target/release/bundle/`.

## Publicar nueva versión en GitHub
Al crear y subir un tag (`git tag v0.1.0 && git push origin v0.1.0`), GitHub Actions compila y genera automáticamente el borrador del Release con los instaladores de Windows.
