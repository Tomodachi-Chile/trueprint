use crate::color;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone)]
pub struct LoadedImageData {
    pub path: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub rgb: RgbImage,
    pub embedded_icc: Option<Vec<u8>>,
    pub embedded_icc_name: Option<String>,
    pub embedded_icc_space: Option<String>,
    pub original_color_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfoDto {
    pub path: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub aspect_ratio: f64,
    pub has_embedded_icc: bool,
    pub embedded_icc_name: Option<String>,
    pub embedded_icc_space: Option<String>,
    pub original_color_type: String,
}

impl LoadedImageData {
    pub fn to_dto(&self) -> ImageInfoDto {
        ImageInfoDto {
            path: self.path.clone(),
            file_name: self.file_name.clone(),
            width: self.width,
            height: self.height,
            aspect_ratio: if self.height > 0 {
                self.width as f64 / self.height as f64
            } else {
                1.0
            },
            has_embedded_icc: self.embedded_icc.is_some(),
            embedded_icc_name: self.embedded_icc_name.clone(),
            embedded_icc_space: self.embedded_icc_space.clone(),
            original_color_type: self.original_color_type.clone(),
        }
    }
}

/// Composite an RGBA image onto a pure white paper background so transparent illustrations
/// print cleanly without black fringes.
fn flatten_to_white_rgb(img: DynamicImage) -> RgbImage {
    match img {
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => {
            let rgba = other.to_rgba8();
            let (w, h) = rgba.dimensions();
            let mut out = RgbImage::new(w, h);
            for (dst, src) in out.pixels_mut().zip(rgba.pixels()) {
                let a = src[3] as u32;
                if a == 255 {
                    dst[0] = src[0];
                    dst[1] = src[1];
                    dst[2] = src[2];
                } else if a == 0 {
                    dst[0] = 255;
                    dst[1] = 255;
                    dst[2] = 255;
                } else {
                    let inv = 255 - a;
                    dst[0] = ((src[0] as u32 * a + 255 * inv) / 255) as u8;
                    dst[1] = ((src[1] as u32 * a + 255 * inv) / 255) as u8;
                    dst[2] = ((src[2] as u32 * a + 255 * inv) / 255) as u8;
                }
            }
            out
        }
    }
}

pub fn load_image_from_path(path_str: &str) -> Result<LoadedImageData, String> {
    let path = Path::new(path_str);
    if !path.exists() {
        return Err(format!("El archivo no existe: {path_str}"));
    }

    let reader = ImageReader::open(path)
        .map_err(|e| format!("No se pudo abrir la imagen: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("No se pudo detectar el formato de imagen: {e}"))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Error al decodificar la imagen: {e}"))?;

    let color_type_str = format!("{:?}", decoder.color_type());
    let embedded_icc = decoder.icc_profile().ok().flatten();

    let (embedded_icc_name, embedded_icc_space) = match &embedded_icc {
        Some(bytes) => match color::inspect_icc_bytes(bytes) {
            Some((name, space)) => (Some(name), Some(space)),
            None => (Some("Perfil ICC incrustado".to_string()), None),
        },
        None => (None, None),
    };

    let dynamic = DynamicImage::from_decoder(decoder)
        .map_err(|e| format!("Error al leer los píxeles de la imagen: {e}"))?;

    let rgb = flatten_to_white_rgb(dynamic);
    let (width, height) = rgb.dimensions();

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("ilustracion")
        .to_string();

    Ok(LoadedImageData {
        path: path_str.to_string(),
        file_name,
        width,
        height,
        rgb,
        embedded_icc,
        embedded_icc_name,
        embedded_icc_space,
        original_color_type: color_type_str,
    })
}
