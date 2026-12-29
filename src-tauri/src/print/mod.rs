use crate::color::RenderingIntentOption;
use image::RgbImage;
use serde::{Deserialize, Serialize};

#[cfg(windows)]
mod windows;
#[cfg(not(windows))]
mod unix;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfo {
    pub name: String,
    pub is_default: bool,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperSizeInfo {
    pub id: i16,
    pub name: String,
    pub width_mm: f64,
    pub height_mm: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTypeInfo {
    pub id: u32,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaperBinInfo {
    pub id: i16,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterCapabilities {
    pub printer_name: String,
    pub paper_sizes: Vec<PaperSizeInfo>,
    pub media_types: Vec<MediaTypeInfo>,
    pub paper_bins: Vec<PaperBinInfo>,
    pub supports_duplex: bool,
    pub resolutions_dpi: Vec<u32>,
    pub associated_icc_profiles: Vec<String>,
    pub default_margin_mm: f64,
    pub physical_width_mm: f64,
    pub physical_height_mm: f64,
    pub dpi_x: i32,
    pub dpi_y: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJobSettings {
    pub printer_name: String,
    pub paper_size_id: Option<i16>,
    pub media_type_id: Option<u32>,
    pub paper_bin_id: Option<i16>,
    /// "high" | "medium" | "low" | "draft" | "<dpi>" (e.g. "600")
    pub print_quality: String,
    /// "color" | "grayscale"
    pub color_mode: String,
    /// "simplex" | "vertical" | "horizontal"
    pub duplex: String,
    /// "auto" | "portrait" | "landscape"
    pub orientation: String,
    pub borderless: bool,
    pub margin_mm: f64,
    /// "fit" | "fill" | "actual"
    pub scale_mode: String,
    pub copies: i16,
    /// Color management
    /// "auto" (convert source ICC -> sRGB via LittleCMS, keep printer paper ink curve)
    /// "paper-icc" (convert source ICC -> custom paper ICC, disable driver color management)
    pub color_managed_by_app: bool,
    pub disable_driver_color_mgmt: bool,
    /// "embedded" | "srgb" | "display-p3" | "adobe-rgb"
    pub source_profile_override: String,
    pub target_icc_path: Option<String>,
    pub rendering_intent: RenderingIntentOption,
    pub black_point_compensation: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintResult {
    pub success: bool,
    pub message: String,
    pub job_dpi: (i32, i32),
}

pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    #[cfg(windows)]
    {
        windows::list_printers()
    }
    #[cfg(not(windows))]
    {
        unix::list_printers()
    }
}

pub fn get_printer_capabilities(printer_name: &str) -> Result<PrinterCapabilities, String> {
    #[cfg(windows)]
    {
        windows::get_printer_capabilities(printer_name)
    }
    #[cfg(not(windows))]
    {
        unix::get_printer_capabilities(printer_name)
    }
}

pub fn open_driver_properties(
    printer_name: &str,
    existing_devmode: Option<&[u8]>,
) -> Result<Option<Vec<u8>>, String> {
    #[cfg(windows)]
    {
        windows::open_driver_properties(printer_name, existing_devmode)
    }
    #[cfg(not(windows))]
    {
        let _ = (printer_name, existing_devmode);
        Err("El diálogo nativo de driver solo está disponible en Windows.".to_string())
    }
}

pub fn print_rgb_image(
    rgb: &RgbImage,
    doc_name: &str,
    settings: &PrintJobSettings,
    saved_devmode: Option<&[u8]>,
) -> Result<PrintResult, String> {
    #[cfg(windows)]
    {
        windows::print_rgb_image(rgb, doc_name, settings, saved_devmode)
    }
    #[cfg(not(windows))]
    {
        let _ = (rgb, doc_name, settings, saved_devmode);
        Err("La impresión nativa en macOS/Linux (CUPS) está preparada para la siguiente versión.".to_string())
    }
}
