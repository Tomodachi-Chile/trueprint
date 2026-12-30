mod color;
mod image_io;
mod print;
mod registry;

use color::{IccProfileInfo, RenderingIntentOption};
use image_io::{ImageInfoDto, LoadedImageData};
use print::{PrintJobSettings, PrintResult, PrinterCapabilities, PrinterInfo};
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

pub struct AppState {
    pub initial_file: Mutex<Option<String>>,
    pub images: Mutex<HashMap<String, LoadedImageData>>,
    pub driver_devmodes: Mutex<HashMap<String, Vec<u8>>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRequest {
    pub source_profile_override: String,
    pub target_icc_path: Option<String>,
    pub rendering_intent: RenderingIntentOption,
    pub black_point_compensation: bool,
    pub soft_proof: bool,
    pub gamut_warning: bool,
    pub grayscale: bool,
}

#[tauri::command]
fn get_initial_file(state: State<AppState>) -> Option<String> {
    state.initial_file.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn load_image(
    image_id: String,
    path: String,
    page: Option<u32>,
    state: State<AppState>,
) -> Result<ImageInfoDto, String> {
    let loaded = image_io::load_image_from_path(&path, page)?;
    let dto = loaded.to_dto();
    let mut guard = state
        .images
        .lock()
        .map_err(|_| "Error interno de estado".to_string())?;
    if !guard.contains_key(&image_id) && guard.len() >= 10 {
        return Err("Máximo 10 imágenes abiertas al mismo tiempo.".to_string());
    }
    guard.insert(image_id, loaded);
    Ok(dto)
}

#[tauri::command]
fn remove_image(image_id: String, state: State<AppState>) -> Result<(), String> {
    let mut guard = state
        .images
        .lock()
        .map_err(|_| "Error interno de estado".to_string())?;
    guard.remove(&image_id);
    Ok(())
}

#[tauri::command]
fn clear_image(state: State<AppState>) -> Result<(), String> {
    let mut guard = state
        .images
        .lock()
        .map_err(|_| "Error interno de estado".to_string())?;
    guard.clear();
    Ok(())
}

#[tauri::command]
fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    print::list_printers()
}

#[tauri::command]
fn get_printer_capabilities(printer_name: String) -> Result<PrinterCapabilities, String> {
    print::get_printer_capabilities(&printer_name)
}

#[tauri::command]
fn list_icc_profiles(associated_paths: Vec<String>) -> Vec<IccProfileInfo> {
    color::list_system_icc_profiles(&associated_paths)
}

#[tauri::command]
fn inspect_custom_icc(path: String) -> Result<IccProfileInfo, String> {
    let p = std::path::Path::new(&path);
    let (name, color_space) = color::inspect_icc_file(p)
        .ok_or_else(|| "El archivo seleccionado no es un perfil ICC/ICM válido.".to_string())?;
    Ok(IccProfileInfo {
        path,
        name,
        color_space,
        printer_associated: true,
    })
}

#[tauri::command]
fn render_preview(
    image_id: String,
    req: PreviewRequest,
    state: State<AppState>,
) -> Result<String, String> {
    let guard = state
        .images
        .lock()
        .map_err(|_| "Error interno de estado".to_string())?;
    let img = guard
        .get(&image_id)
        .ok_or_else(|| "No hay ninguna ilustración cargada.".to_string())?;

    color::render_preview_data_url(
        &img.rgb,
        img.embedded_icc.as_deref(),
        &req.source_profile_override,
        req.target_icc_path.as_deref(),
        req.rendering_intent,
        req.black_point_compensation,
        req.soft_proof,
        req.gamut_warning,
        req.grayscale,
    )
}

#[tauri::command]
fn open_driver_properties(printer_name: String, state: State<AppState>) -> Result<bool, String> {
    let existing = {
        let guard = state
            .driver_devmodes
            .lock()
            .map_err(|_| "Error interno de estado".to_string())?;
        guard.get(&printer_name).cloned()
    };

    match print::open_driver_properties(&printer_name, existing.as_deref())? {
        Some(updated_dm) => {
            let mut guard = state
                .driver_devmodes
                .lock()
                .map_err(|_| "Error interno de estado".to_string())?;
            guard.insert(printer_name, updated_dm);
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
fn print_current_image(
    image_id: String,
    settings: PrintJobSettings,
    state: State<AppState>,
) -> Result<PrintResult, String> {
    let (rgb, embedded_icc, file_name, orig_w, orig_h) = {
        let guard = state
            .images
            .lock()
            .map_err(|_| "Error interno de estado".to_string())?;
        let img = guard
            .get(&image_id)
            .ok_or_else(|| "Carga una ilustración antes de imprimir.".to_string())?;
        (
            img.rgb.clone(),
            img.embedded_icc.clone(),
            img.file_name.clone(),
            img.width,
            img.height,
        )
    };

    let grayscale = settings.color_mode == "grayscale";
    let final_rgb = if settings.color_managed_by_app {
        color::transform_rgb_for_print(
            &rgb,
            embedded_icc.as_deref(),
            &settings.source_profile_override,
            settings.target_icc_path.as_deref(),
            settings.rendering_intent,
            settings.black_point_compensation,
            grayscale,
        )?
    } else if grayscale {
        let mut raw = rgb.into_raw();
        color::convert_rgb_bytes_to_grayscale(&mut raw);
        image::RgbImage::from_raw(orig_w, orig_h, raw)
            .ok_or_else(|| "Error convirtiendo imagen a blanco y negro".to_string())?
    } else {
        rgb
    };

    let saved_dm = {
        let guard = state
            .driver_devmodes
            .lock()
            .map_err(|_| "Error interno de estado".to_string())?;
        guard.get(&settings.printer_name).cloned()
    };

    print::print_rgb_image(&final_rgb, &file_name, &settings, saved_dm.as_deref())
}

#[tauri::command]
fn get_context_menu_status() -> bool {
    registry::is_context_menu_registered()
}

#[tauri::command]
fn set_context_menu_status(enabled: bool) -> Result<bool, String> {
    registry::set_context_menu_registered(enabled)
}

#[tauri::command]
fn is_store_package() -> bool {
    #[cfg(windows)]
    unsafe {
        let mut len: u32 = 0;
        let rc = windows_sys::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName(
            &mut len,
            std::ptr::null_mut(),
        );
        // ERROR_INSUFFICIENT_BUFFER (122) means we ARE running inside an MSIX / Store package
        rc == 122
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
fn open_in_new_window(path: String) -> Result<(), String> {
    let exe = std::env::current_exe()
        .map_err(|e| format!("No se pudo ubicar el ejecutable de TruePrint: {e}"))?;
    std::process::Command::new(exe)
        .arg("--new-window")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("No se pudo abrir una nueva ventana: {e}"))?;
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let is_allowed = url == "https://www.tomodachi.cl"
        || url == "https://github.com/Tomodachi-Chile/trueprint"
        || url.starts_with("https://github.com/Tomodachi-Chile/trueprint/");
    if !is_allowed {
        return Err("URL no permitida".to_string());
    }
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| format!("No se pudo abrir el navegador: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el navegador: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("No se pudo abrir el navegador: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let allow_new_window = args.iter().any(|a| a == "--new-window");

    // Capture image path passed via Windows right-click context menu ("trueprint.exe %1")
    let cli_file = args
        .iter()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && std::path::Path::new(arg).is_file())
        .cloned();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build());

    // Keep single instance by default so right-clicking a photo reuses the open window
    // (or asks to replace vs. open a new window). `--new-window` bypasses the lock on purpose.
    if !allow_new_window {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            if let Some(file_arg) = argv
                .iter()
                .skip(1)
                .find(|arg| !arg.starts_with('-') && std::path::Path::new(arg).is_file())
            {
                let _ = app.emit("incoming-file", file_arg.clone());
            }
        }));
    }

    builder
        .manage(AppState {
            initial_file: Mutex::new(cli_file),
            images: Mutex::new(HashMap::new()),
            driver_devmodes: Mutex::new(HashMap::new()),
        })
        .invoke_handler(tauri::generate_handler![
            get_initial_file,
            load_image,
            remove_image,
            clear_image,
            list_printers,
            get_printer_capabilities,
            list_icc_profiles,
            inspect_custom_icc,
            render_preview,
            open_driver_properties,
            print_current_image,
            get_context_menu_status,
            set_context_menu_status,
            is_store_package,
            open_in_new_window,
            open_external_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TruePrint");
}
