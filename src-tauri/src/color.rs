use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use image::{imageops::FilterType, ImageEncoder, RgbImage};
use lcms2::{
    CIExyY, CIExyYTRIPLE, ColorSpaceSignature, Flags, InfoType, Intent, Locale, PixelFormat,
    Profile, ToneCurve, Transform,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IccProfileInfo {
    pub path: String,
    pub name: String,
    pub color_space: String,
    pub printer_associated: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RenderingIntentOption {
    Perceptual,
    RelativeColorimetric,
    Saturation,
    AbsoluteColorimetric,
}

impl RenderingIntentOption {
    pub fn to_lcms(self) -> Intent {
        match self {
            RenderingIntentOption::Perceptual => Intent::Perceptual,
            RenderingIntentOption::RelativeColorimetric => Intent::RelativeColorimetric,
            RenderingIntentOption::Saturation => Intent::Saturation,
            RenderingIntentOption::AbsoluteColorimetric => Intent::AbsoluteColorimetric,
        }
    }
}

fn color_space_label(cs: ColorSpaceSignature) -> String {
    match cs {
        ColorSpaceSignature::RgbData => "RGB".to_string(),
        ColorSpaceSignature::CmykData => "CMYK".to_string(),
        ColorSpaceSignature::GrayData => "Gray".to_string(),
        ColorSpaceSignature::LabData => "Lab".to_string(),
        other => format!("{other:?}"),
    }
}

/// Inspect raw ICC profile bytes to extract its human-readable description and color space.
pub fn inspect_icc_bytes(bytes: &[u8]) -> Option<(String, String)> {
    let profile = Profile::new_icc(bytes).ok()?;
    let desc = profile
        .info(InfoType::Description, Locale::none())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Perfil ICC".to_string());
    let space = color_space_label(profile.color_space());
    Some((desc, space))
}

/// Inspect an ICC profile file on disk.
pub fn inspect_icc_file(path: &Path) -> Option<(String, String)> {
    let profile = Profile::new_file(path).ok()?;
    let desc = profile
        .info(InfoType::Description, Locale::none())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Perfil ICC")
                .to_string()
        });
    let space = color_space_label(profile.color_space());
    Some((desc, space))
}

/// Build a standard Display P3 ICC profile in memory (for untagged or manually overridden P3 art).
fn create_display_p3_profile() -> Result<Profile, String> {
    let d65 = CIExyY {
        x: 0.3127,
        y: 0.3290,
        Y: 1.0,
    };
    let primaries = CIExyYTRIPLE {
        Red: CIExyY {
            x: 0.680,
            y: 0.320,
            Y: 1.0,
        },
        Green: CIExyY {
            x: 0.265,
            y: 0.690,
            Y: 1.0,
        },
        Blue: CIExyY {
            x: 0.150,
            y: 0.060,
            Y: 1.0,
        },
    };
    // sRGB transfer function (used by Display P3)
    let curve = ToneCurve::new_parametric(4, &[2.4, 1.0 / 1.055, 0.055 / 1.055, 1.0 / 12.92, 0.04045])
        .map_err(|e| format!("Error creando curva P3: {e}"))?;
    let curves = [&curve, &curve, &curve];
    Profile::new_rgb(&d65, &primaries, &curves).map_err(|e| format!("Error creando perfil P3: {e}"))
}

/// Build a standard Adobe RGB (1998) ICC profile in memory.
fn create_adobe_rgb_profile() -> Result<Profile, String> {
    let d65 = CIExyY {
        x: 0.3127,
        y: 0.3290,
        Y: 1.0,
    };
    let primaries = CIExyYTRIPLE {
        Red: CIExyY {
            x: 0.6400,
            y: 0.3300,
            Y: 1.0,
        },
        Green: CIExyY {
            x: 0.2100,
            y: 0.7100,
            Y: 1.0,
        },
        Blue: CIExyY {
            x: 0.1500,
            y: 0.0600,
            Y: 1.0,
        },
    };
    let curve = ToneCurve::new(2.19921875);
    let curves = [&curve, &curve, &curve];
    Profile::new_rgb(&d65, &primaries, &curves)
        .map_err(|e| format!("Error creando perfil Adobe RGB: {e}"))
}

fn resolve_source_profile(
    embedded_icc: Option<&[u8]>,
    source_override: &str,
) -> Result<Profile, String> {
    match source_override {
        "display-p3" => create_display_p3_profile(),
        "adobe-rgb" => create_adobe_rgb_profile(),
        "srgb" => Ok(Profile::new_srgb()),
        _ => {
            // "embedded" (default): use embedded ICC if valid RGB, otherwise fall back to sRGB
            if let Some(bytes) = embedded_icc {
                if let Ok(profile) = Profile::new_icc(bytes) {
                    if profile.color_space() == ColorSpaceSignature::RgbData {
                        return Ok(profile);
                    }
                }
            }
            Ok(Profile::new_srgb())
        }
    }
}

/// Scan OS color profile directories and merge with printer-associated profiles.
pub fn list_system_icc_profiles(printer_associated_paths: &[String]) -> Vec<IccProfileInfo> {
    let mut dirs: Vec<PathBuf> = Vec::new();

    #[cfg(windows)]
    {
        let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        dirs.push(PathBuf::from(sys_root).join("System32\\spool\\drivers\\color"));
    }
    #[cfg(target_os = "macos")]
    {
        dirs.push(PathBuf::from("/Library/ColorSync/Profiles"));
        dirs.push(PathBuf::from("/System/Library/ColorSync/Profiles"));
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join("Library/ColorSync/Profiles"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        dirs.push(PathBuf::from("/usr/share/color/icc"));
        dirs.push(PathBuf::from("/usr/local/share/color/icc"));
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(PathBuf::from(home).join(".local/share/icc"));
        }
    }

    let associated_lower: HashSet<String> = printer_associated_paths
        .iter()
        .map(|p| p.to_lowercase())
        .collect();

    let mut seen: HashSet<String> = HashSet::new();
    let mut profiles: Vec<IccProfileInfo> = Vec::new();

    // First, add any explicitly associated printer profiles
    for raw_path in printer_associated_paths {
        let path = PathBuf::from(raw_path);
        let key = raw_path.to_lowercase();
        if path.exists() && seen.insert(key) {
            if let Some((name, color_space)) = inspect_icc_file(&path) {
                if color_space == "RGB" || color_space == "CMYK" {
                    profiles.push(IccProfileInfo {
                        path: path.to_string_lossy().to_string(),
                        name,
                        color_space,
                        printer_associated: true,
                    });
                }
            }
        }
    }

    // Then scan system directories
    for dir in dirs {
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_lowercase())
                    .unwrap_or_default();
                if ext != "icc" && ext != "icm" {
                    continue;
                }
                let full_str = path.to_string_lossy().to_string();
                let key = full_str.to_lowercase();
                if !seen.insert(key.clone()) {
                    continue;
                }
                let file_name_lower = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.to_lowercase())
                    .unwrap_or_default();

                if let Some((name, color_space)) = inspect_icc_file(&path) {
                    if color_space == "RGB" || color_space == "CMYK" {
                        let is_assoc = associated_lower.contains(&key)
                            || associated_lower.contains(&file_name_lower);
                        profiles.push(IccProfileInfo {
                            path: full_str,
                            name,
                            color_space,
                            printer_associated: is_assoc,
                        });
                    }
                }
            }
        }
    }

    // Sort: printer-associated first, then alphabetically by name
    profiles.sort_by(|a, b| {
        b.printer_associated
            .cmp(&a.printer_associated)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    profiles
}

/// Convert RGB bytes in-place to perceptually accurate grayscale (Rec. 709 luminance).
pub fn convert_rgb_bytes_to_grayscale(bytes: &mut [u8]) {
    for chunk in bytes.chunks_exact_mut(3) {
        let luma = (0.2126 * chunk[0] as f32 + 0.7152 * chunk[1] as f32 + 0.0722 * chunk[2] as f32)
            .round()
            .clamp(0.0, 255.0) as u8;
        chunk[0] = luma;
        chunk[1] = luma;
        chunk[2] = luma;
    }
}

/// Convert an 8-bit RGB image using LittleCMS for accurate color-managed printing.
pub fn transform_rgb_for_print(
    src_img: &RgbImage,
    embedded_icc: Option<&[u8]>,
    source_override: &str,
    target_icc_path: Option<&str>,
    intent: RenderingIntentOption,
    black_point_compensation: bool,
    grayscale: bool,
) -> Result<RgbImage, String> {
    let src_profile = resolve_source_profile(embedded_icc, source_override)?;

    let dst_profile = match target_icc_path {
        Some(path_str) if !path_str.trim().is_empty() => {
            let p = Profile::new_file(Path::new(path_str))
                .map_err(|e| format!("No se pudo cargar el perfil ICC de impresora: {e}"))?;
            if p.color_space() != ColorSpaceSignature::RgbData {
                return Err(
                    "Los drivers de impresora en Windows (GDI) esperan perfiles de salida RGB. Para perfiles CMYK usa el modo Soft-Proof o selecciona el perfil RGB del papel."
                        .to_string(),
                );
            }
            p
        }
        _ => Profile::new_srgb(),
    };

    let mut flags = Flags::default();
    if black_point_compensation {
        flags = flags | Flags::BLACKPOINT_COMPENSATION;
    }

    let transform = Transform::new_flags(
        &src_profile,
        PixelFormat::RGB_8,
        &dst_profile,
        PixelFormat::RGB_8,
        intent.to_lcms(),
        flags,
    )
    .map_err(|e| format!("Error al crear transformación de color ICC: {e}"))?;

    let (w, h) = src_img.dimensions();
    let src_raw = src_img.as_raw();
    let mut dst_raw = vec![0u8; src_raw.len()];

    transform.transform_pixels(src_raw, &mut dst_raw);

    if grayscale {
        convert_rgb_bytes_to_grayscale(&mut dst_raw);
    }

    RgbImage::from_raw(w, h, dst_raw)
        .ok_or_else(|| "Error interno reconstruyendo imagen convertida".to_string())
}

/// Generate a fast, color-accurate preview (optionally soft-proofed through the printer ICC profile)
/// encoded as a data:image/png;base64,... string for the UI.
pub fn render_preview_data_url(
    src_img: &RgbImage,
    embedded_icc: Option<&[u8]>,
    source_override: &str,
    target_icc_path: Option<&str>,
    intent: RenderingIntentOption,
    black_point_compensation: bool,
    soft_proof: bool,
    gamut_warning: bool,
    grayscale: bool,
) -> Result<String, String> {
    let (w, h) = src_img.dimensions();
    let max_dim = 960u32;

    let preview_src = if w > max_dim || h > max_dim {
        let scale = (max_dim as f64 / w as f64).min(max_dim as f64 / h as f64);
        let nw = ((w as f64 * scale).round() as u32).max(1);
        let nh = ((h as f64 * scale).round() as u32).max(1);
        image::imageops::resize(src_img, nw, nh, FilterType::Triangle)
    } else {
        src_img.clone()
    };

    let src_profile = resolve_source_profile(embedded_icc, source_override)?;
    let display_profile = Profile::new_srgb();

    let (pw, ph) = preview_src.dimensions();
    let src_raw = preview_src.as_raw();
    let mut dst_raw = vec![0u8; src_raw.len()];

    let mut flags = Flags::default();
    if black_point_compensation {
        flags = flags | Flags::BLACKPOINT_COMPENSATION;
    }

    if soft_proof {
        if let Some(path_str) = target_icc_path.filter(|s| !s.trim().is_empty()) {
            let proofing_profile = Profile::new_file(Path::new(path_str))
                .map_err(|e| format!("No se pudo cargar perfil para soft-proof: {e}"))?;

            let mut proof_flags = flags | Flags::SOFT_PROOFING;
            if gamut_warning {
                proof_flags = proof_flags | Flags::GAMUT_CHECK;
            }

            let transform = Transform::new_proofing(
                &src_profile,
                PixelFormat::RGB_8,
                &display_profile,
                PixelFormat::RGB_8,
                &proofing_profile,
                intent.to_lcms(),
                Intent::RelativeColorimetric,
                proof_flags,
            )
            .map_err(|e| format!("Error al crear soft-proof ICC: {e}"))?;

            transform.transform_pixels(src_raw, &mut dst_raw);
        } else {
            let transform = Transform::new_flags(
                &src_profile,
                PixelFormat::RGB_8,
                &display_profile,
                PixelFormat::RGB_8,
                intent.to_lcms(),
                flags,
            )
            .map_err(|e| format!("Error al transformar vista previa: {e}"))?;
            transform.transform_pixels(src_raw, &mut dst_raw);
        }
    } else {
        // Accurate source -> sRGB display preview
        let transform = Transform::new_flags(
            &src_profile,
            PixelFormat::RGB_8,
            &display_profile,
            PixelFormat::RGB_8,
            intent.to_lcms(),
            flags,
        )
        .map_err(|e| format!("Error al transformar vista previa: {e}"))?;
        transform.transform_pixels(src_raw, &mut dst_raw);
    }

    if grayscale {
        convert_rgb_bytes_to_grayscale(&mut dst_raw);
    }

    let mut png_bytes = Vec::new();
    let encoder = image::codecs::png::PngEncoder::new(&mut png_bytes);
    encoder
        .write_image(&dst_raw, pw, ph, image::ExtendedColorType::Rgb8)
        .map_err(|e| format!("Error codificando vista previa PNG: {e}"))?;

    Ok(format!("data:image/png;base64,{}", BASE64.encode(&png_bytes)))
}
