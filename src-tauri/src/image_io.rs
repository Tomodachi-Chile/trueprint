use crate::color;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use image::{imageops::FilterType, DynamicImage, ImageDecoder, ImageEncoder, ImageReader, RgbImage};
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
    pub page_count: u32,
    pub current_page: u32,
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
    pub page_count: u32,
    pub current_page: u32,
    pub thumb_data_url: String,
}

fn build_thumb_data_url(rgb: &RgbImage) -> String {
    let (w, h) = rgb.dimensions();
    let max_dim = 96u32;
    let thumb = if w > max_dim || h > max_dim {
        let scale = (max_dim as f64 / w as f64).min(max_dim as f64 / h as f64);
        let nw = ((w as f64 * scale).round() as u32).max(1);
        let nh = ((h as f64 * scale).round() as u32).max(1);
        image::imageops::resize(rgb, nw, nh, FilterType::Triangle)
    } else {
        rgb.clone()
    };
    let (tw, th) = thumb.dimensions();
    let mut png_bytes = Vec::new();
    let encoder = image::codecs::png::PngEncoder::new(&mut png_bytes);
    if encoder
        .write_image(thumb.as_raw(), tw, th, image::ExtendedColorType::Rgb8)
        .is_ok()
    {
        format!("data:image/png;base64,{}", BASE64.encode(&png_bytes))
    } else {
        String::new()
    }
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
            page_count: self.page_count,
            current_page: self.current_page,
            thumb_data_url: build_thumb_data_url(&self.rgb),
        }
    }
}

/// Composite straight RGBA bytes onto pure white paper background.
fn flatten_rgba_bytes_to_white_rgb(rgba: &[u8], w: u32, h: u32) -> RgbImage {
    let mut out = RgbImage::new(w, h);
    for (dst, src) in out.pixels_mut().zip(rgba.chunks_exact(4)) {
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

/// Composite premultiplied RGBA bytes (tiny-skia / resvg) onto pure white paper background.
fn flatten_premultiplied_rgba_to_white_rgb(rgba: &[u8], w: u32, h: u32) -> RgbImage {
    let mut out = RgbImage::new(w, h);
    for (dst, src) in out.pixels_mut().zip(rgba.chunks_exact(4)) {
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
            // src RGB is already multiplied by alpha
            dst[0] = ((src[0] as u32 + inv).min(255)) as u8;
            dst[1] = ((src[1] as u32 + inv).min(255)) as u8;
            dst[2] = ((src[2] as u32 + inv).min(255)) as u8;
        }
    }
    out
}

fn flatten_to_white_rgb(img: DynamicImage) -> RgbImage {
    match img {
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => {
            let rgba = other.to_rgba8();
            let (w, h) = rgba.dimensions();
            flatten_rgba_bytes_to_white_rgb(rgba.as_raw(), w, h)
        }
    }
}

fn load_svg(path: &Path, file_name: String) -> Result<LoadedImageData, String> {
    let svg_bytes =
        std::fs::read(path).map_err(|e| format!("No se pudo leer el archivo SVG: {e}"))?;

    let mut opt = resvg::usvg::Options::default();
    opt.resources_dir = path.parent().map(|p| p.to_path_buf());
    opt.fontdb_mut().load_system_fonts();

    let tree = resvg::usvg::Tree::from_data(&svg_bytes, &opt)
        .map_err(|e| format!("No se pudo interpretar el archivo SVG: {e}"))?;

    let size = tree.size();
    let src_w = size.width().max(1.0);
    let src_h = size.height().max(1.0);

    // Render vector cleanly at high print resolution (3600 px on longest side -> crisp even on A3!)
    let target_max = 3600.0_f32;
    let scale = target_max / src_w.max(src_h);
    let out_w = ((src_w * scale).round() as u32).clamp(1, 4200);
    let out_h = ((src_h * scale).round() as u32).clamp(1, 4200);

    let mut pixmap = resvg::tiny_skia::Pixmap::new(out_w, out_h)
        .ok_or_else(|| "No se pudo asignar memoria para renderizar el SVG.".to_string())?;

    let transform = resvg::tiny_skia::Transform::from_scale(
        out_w as f32 / src_w,
        out_h as f32 / src_h,
    );
    resvg::render(&tree, transform, &mut pixmap.as_mut());

    let rgb = flatten_premultiplied_rgba_to_white_rgb(pixmap.data(), out_w, out_h);

    Ok(LoadedImageData {
        path: path.to_string_lossy().to_string(),
        file_name,
        width: out_w,
        height: out_h,
        rgb,
        embedded_icc: None,
        embedded_icc_name: Some("SVG Vector (sRGB)".to_string()),
        embedded_icc_space: Some("RGB".to_string()),
        original_color_type: "SVG".to_string(),
        page_count: 1,
        current_page: 1,
    })
}

fn load_psd(path: &Path, file_name: String) -> Result<LoadedImageData, String> {
    let bytes =
        std::fs::read(path).map_err(|e| format!("No se pudo leer el archivo PSD: {e}"))?;
    let parsed = psd::Psd::from_bytes(&bytes).map_err(|e| {
        format!(
            "No se pudo leer el archivo PSD ({e}). Asegúrate de guardarlo en RGB 8-bit con 'Maximizar compatibilidad'."
        )
    })?;

    let w = parsed.width();
    let h = parsed.height();
    let rgba = parsed.rgba();
    if rgba.len() < (w as usize) * (h as usize) * 4 {
        return Err("El archivo PSD no contiene una imagen compuesta válida.".to_string());
    }

    let rgb = flatten_rgba_bytes_to_white_rgb(&rgba, w, h);

    Ok(LoadedImageData {
        path: path.to_string_lossy().to_string(),
        file_name,
        width: w,
        height: h,
        rgb,
        embedded_icc: None,
        embedded_icc_name: Some("PSD (RGB)".to_string()),
        embedded_icc_space: Some("RGB".to_string()),
        original_color_type: "PSD".to_string(),
        page_count: 1,
        current_page: 1,
    })
}

#[cfg(windows)]
fn load_pdf(path: &Path, file_name: String, page_1_based: u32) -> Result<LoadedImageData, String> {
    use windows::core::HSTRING;
    use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
    use windows::Storage::StorageFile;
    use windows::Storage::Streams::{DataReader, InMemoryRandomAccessStream};

    let abs_path = std::fs::canonicalize(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .to_string();
    // Strip extended-length prefix \\?\ which WinRT StorageFile rejects
    let clean_path = abs_path.strip_prefix(r"\\?\").unwrap_or(&abs_path);

    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(clean_path))
        .map_err(|e| format!("No se pudo abrir el PDF en Windows: {e}"))?
        .get()
        .map_err(|e| format!("No se pudo acceder al archivo PDF: {e}"))?;

    let doc = PdfDocument::LoadFromFileAsync(&file)
        .map_err(|e| format!("No se pudo cargar el documento PDF: {e}"))?
        .get()
        .map_err(|e| format!("El archivo PDF no se pudo leer (¿está protegido con contraseña?): {e}"))?;

    let page_count = doc.PageCount().map_err(|e| format!("Error leyendo páginas PDF: {e}"))?;
    if page_count == 0 {
        return Err("El documento PDF no tiene páginas.".to_string());
    }

    let clamped_page = page_1_based.clamp(1, page_count);
    let page = doc
        .GetPage(clamped_page - 1)
        .map_err(|e| format!("No se pudo cargar la página {clamped_page} del PDF: {e}"))?;

    let size = page
        .Size()
        .map_err(|e| format!("No se pudo leer el tamaño de página PDF: {e}"))?;

    // Render at ~300 DPI (PDF units are 96 DPI in WinRT PdfPage::Size, so 300/96 = 3.125x),
    // capped at 3600px on longest side for crisp A3 prints without huge memory spikes.
    let scale = (300.0_f64 / 96.0).min(3600.0 / (size.Width.max(size.Height).max(1.0) as f64));
    let dest_w = ((size.Width as f64 * scale).round() as u32).clamp(1, 3800);
    let dest_h = ((size.Height as f64 * scale).round() as u32).clamp(1, 3800);

    let options = PdfPageRenderOptions::new()
        .map_err(|e| format!("Error creando opciones de render PDF: {e}"))?;
    options
        .SetDestinationWidth(dest_w)
        .map_err(|e| format!("Error configurando ancho PDF: {e}"))?;
    options
        .SetDestinationHeight(dest_h)
        .map_err(|e| format!("Error configurando alto PDF: {e}"))?;

    let stream = InMemoryRandomAccessStream::new()
        .map_err(|e| format!("Error creando stream de memoria PDF: {e}"))?;
    page.RenderWithOptionsToStreamAsync(&stream, &options)
        .map_err(|e| format!("Error renderizando página PDF: {e}"))?
        .get()
        .map_err(|e| format!("Falló el renderizado de la página PDF: {e}"))?;

    let stream_size = stream
        .Size()
        .map_err(|e| format!("Error leyendo tamaño de stream PDF: {e}"))? as u32;
    let input_stream = stream
        .GetInputStreamAt(0)
        .map_err(|e| format!("Error accediendo al stream PDF: {e}"))?;
    let reader = DataReader::CreateDataReader(&input_stream)
        .map_err(|e| format!("Error creando lector de bytes PDF: {e}"))?;
    reader
        .LoadAsync(stream_size)
        .map_err(|e| format!("Error cargando bytes PDF: {e}"))?
        .get()
        .map_err(|e| format!("Error leyendo bytes PDF: {e}"))?;

    let mut png_bytes = vec![0u8; stream_size as usize];
    reader
        .ReadBytes(&mut png_bytes)
        .map_err(|e| format!("Error copiando bytes PDF: {e}"))?;

    let dynamic = image::load_from_memory(&png_bytes)
        .map_err(|e| format!("Error decodificando página PDF renderizada: {e}"))?;
    let rgb = flatten_to_white_rgb(dynamic);
    let (width, height) = rgb.dimensions();

    Ok(LoadedImageData {
        path: path.to_string_lossy().to_string(),
        file_name,
        width,
        height,
        rgb,
        embedded_icc: None,
        embedded_icc_name: Some(format!("PDF · Pág {clamped_page}/{page_count}")),
        embedded_icc_space: Some("RGB".to_string()),
        original_color_type: "PDF".to_string(),
        page_count,
        current_page: clamped_page,
    })
}

#[cfg(not(windows))]
fn load_pdf(_path: &Path, _file_name: String, _page_1_based: u32) -> Result<LoadedImageData, String> {
    Err("La lectura nativa de PDF actualmente está implementada para Windows.".to_string())
}

pub fn load_image_from_path(path_str: &str, page: Option<u32>) -> Result<LoadedImageData, String> {
    let path = Path::new(path_str);
    if !path.exists() {
        return Err(format!("El archivo no existe: {path_str}"));
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("ilustracion")
        .to_string();

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();

    if ext == "svg" {
        return load_svg(path, file_name);
    }
    if ext == "psd" {
        return load_psd(path, file_name);
    }
    if ext == "pdf" {
        return load_pdf(path, file_name, page.unwrap_or(1));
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
        page_count: 1,
        current_page: 1,
    })
}
