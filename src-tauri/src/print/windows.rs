use super::{
    MediaTypeInfo, PaperBinInfo, PaperSizeInfo, PrintJobSettings, PrintResult, PrinterCapabilities,
    PrinterInfo,
};
use image::{imageops::FilterType, RgbImage};
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::Graphics::Gdi::{
    CreateDCW, CreateICW, DeleteDC, GetDeviceCaps, SetBrushOrgEx, SetStretchBltMode, StretchDIBits,
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DEVMODEW, DIB_RGB_COLORS, DMCOLOR_MONOCHROME,
    DMDUP_HORIZONTAL, DMDUP_VERTICAL, DMICMMETHOD_NONE, DMMEDIA_GLOSSY, DMMEDIA_STANDARD,
    DMMEDIA_TRANSPARENCY, DMORIENT_LANDSCAPE, DMORIENT_PORTRAIT, DMRES_DRAFT, DMRES_HIGH,
    DMRES_LOW, DMRES_MEDIUM, DM_COLOR, DM_COPIES, DM_DEFAULTSOURCE, DM_DUPLEX, DM_ICMMETHOD,
    DM_IN_BUFFER, DM_IN_PROMPT, DM_MEDIATYPE, DM_ORIENTATION, DM_OUT_BUFFER, DM_PAPERSIZE,
    DM_PRINTQUALITY, DM_YRESOLUTION, HALFTONE, HORZRES, LOGPIXELSX, LOGPIXELSY, PHYSICALHEIGHT,
    PHYSICALOFFSETX, PHYSICALOFFSETY, PHYSICALWIDTH, SRCCOPY, VERTRES,
};
use windows_sys::Win32::Graphics::Printing::{
    ClosePrinter, DocumentPropertiesW, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW,
    PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_2W,
};
use windows_sys::Win32::Storage::Xps::{
    DeviceCapabilitiesW, EndDoc, EndPage, StartDocW, StartPage, DC_BINNAMES, DC_BINS, DC_DUPLEX,
    DC_ENUMRESOLUTIONS, DC_MEDIATYPENAMES, DC_MEDIATYPES, DC_PAPERNAMES, DC_PAPERS, DC_PAPERSIZE,
    DOCINFOW,
};
use windows_sys::Win32::UI::ColorSystem::{
    EnumColorProfilesW, ENUMTYPEW, ENUM_TYPE_VERSION, ET_DEVICENAME,
};

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

unsafe fn from_wide_ptr(ptr: *const u16) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let mut len = 0usize;
    while *ptr.add(len) != 0 {
        len += 1;
    }
    String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len))
}

fn from_wide_fixed(slice: &[u16]) -> String {
    let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
    String::from_utf16_lossy(&slice[..end]).trim().to_string()
}

fn get_default_printer_name() -> Option<String> {
    unsafe {
        let mut needed: u32 = 0;
        GetDefaultPrinterW(null_mut(), &mut needed);
        if needed == 0 {
            return None;
        }
        let mut buf = vec![0u16; needed as usize];
        if GetDefaultPrinterW(buf.as_mut_ptr(), &mut needed) != 0 {
            Some(from_wide_fixed(&buf))
        } else {
            None
        }
    }
}

pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    let default_name = get_default_printer_name().unwrap_or_default();
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;

    unsafe {
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;
        EnumPrintersW(flags, null(), 2, null_mut(), 0, &mut needed, &mut returned);
        if needed == 0 {
            return Ok(vec![]);
        }

        let mut buffer = vec![0u8; needed as usize];
        let ok = EnumPrintersW(
            flags,
            null(),
            2,
            buffer.as_mut_ptr(),
            needed,
            &mut needed,
            &mut returned,
        );
        if ok == 0 {
            return Err("No se pudieron enumerar las impresoras de Windows.".to_string());
        }

        let infos = std::slice::from_raw_parts(
            buffer.as_ptr() as *const PRINTER_INFO_2W,
            returned as usize,
        );

        let mut printers: Vec<PrinterInfo> = infos
            .iter()
            .filter_map(|info| {
                let name = from_wide_ptr(info.pPrinterName);
                if name.is_empty() {
                    return None;
                }
                let is_default = name.eq_ignore_ascii_case(&default_name);
                let status = if info.Status == 0 {
                    "Lista".to_string()
                } else {
                    format!("Estado {}", info.Status)
                };
                Some(PrinterInfo {
                    name,
                    is_default,
                    status,
                })
            })
            .collect();

        printers.sort_by(|a, b| b.is_default.cmp(&a.is_default).then_with(|| a.name.cmp(&b.name)));
        Ok(printers)
    }
}

fn get_associated_icc_profiles(printer_name: &str) -> Vec<String> {
    let mut wide_name = to_wide(printer_name);
    let mut enum_type: ENUMTYPEW = unsafe { std::mem::zeroed() };
    enum_type.dwSize = std::mem::size_of::<ENUMTYPEW>() as u32;
    enum_type.dwVersion = ENUM_TYPE_VERSION;
    enum_type.dwFields = ET_DEVICENAME;
    enum_type.pDeviceName = wide_name.as_mut_ptr();

    unsafe {
        let mut size_bytes: u32 = 0;
        let mut count: u32 = 0;
        EnumColorProfilesW(null(), &mut enum_type, null_mut(), &mut size_bytes, &mut count);
        if size_bytes == 0 {
            return vec![];
        }
        let mut buf = vec![0u8; size_bytes as usize];
        let ok = EnumColorProfilesW(
            null(),
            &mut enum_type,
            buf.as_mut_ptr(),
            &mut size_bytes,
            &mut count,
        );
        if ok == 0 {
            return vec![];
        }
        // Multi-SZ UTF-16LE buffer
        let u16_slice = std::slice::from_raw_parts(
            buf.as_ptr() as *const u16,
            (size_bytes as usize) / 2,
        );
        let mut results = Vec::new();
        let mut start = 0usize;
        while start < u16_slice.len() {
            if u16_slice[start] == 0 {
                break;
            }
            let end = u16_slice[start..]
                .iter()
                .position(|&c| c == 0)
                .map(|p| start + p)
                .unwrap_or(u16_slice.len());
            let name = String::from_utf16_lossy(&u16_slice[start..end]);
            if !name.trim().is_empty() {
                results.push(name);
            }
            start = end + 1;
        }
        results
    }
}

pub fn get_printer_capabilities(printer_name: &str) -> Result<PrinterCapabilities, String> {
    let wide_printer = to_wide(printer_name);
    let wide_port = to_wide("");

    unsafe {
        // 1. Paper sizes
        let mut paper_sizes = Vec::new();
        let count_papers = DeviceCapabilitiesW(
            wide_printer.as_ptr(),
            wide_port.as_ptr(),
            DC_PAPERS as u16,
            null_mut(),
            null(),
        );
        if count_papers > 0 {
            let n = count_papers as usize;
            let mut ids = vec![0u16; n];
            let mut names_buf = vec![0u16; n * 64];
            let mut sizes_buf = vec![POINT { x: 0, y: 0 }; n];

            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_PAPERS as u16,
                ids.as_mut_ptr(),
                null(),
            );
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_PAPERNAMES as u16,
                names_buf.as_mut_ptr(),
                null(),
            );
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_PAPERSIZE as u16,
                sizes_buf.as_mut_ptr() as *mut u16,
                null(),
            );

            for i in 0..n {
                let name = from_wide_fixed(&names_buf[i * 64..(i + 1) * 64]);
                // DC_PAPERSIZE returns tenths of a millimeter
                let width_mm = sizes_buf[i].x as f64 / 10.0;
                let height_mm = sizes_buf[i].y as f64 / 10.0;
                if !name.is_empty() && width_mm > 0.0 && height_mm > 0.0 {
                    paper_sizes.push(PaperSizeInfo {
                        id: ids[i] as i16,
                        name,
                        width_mm,
                        height_mm,
                    });
                }
            }
        }

        // 2. Media types (Plain, Matte, Glossy, Photo, etc.)
        let mut media_types = Vec::new();
        let count_media = DeviceCapabilitiesW(
            wide_printer.as_ptr(),
            wide_port.as_ptr(),
            DC_MEDIATYPES as u16,
            null_mut(),
            null(),
        );
        if count_media > 0 {
            let n = count_media as usize;
            let mut ids = vec![0u32; n];
            let mut names_buf = vec![0u16; n * 64];

            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_MEDIATYPES as u16,
                ids.as_mut_ptr() as *mut u16,
                null(),
            );
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_MEDIATYPENAMES as u16,
                names_buf.as_mut_ptr(),
                null(),
            );

            for i in 0..n {
                let name = from_wide_fixed(&names_buf[i * 64..(i + 1) * 64]);
                if !name.is_empty() {
                    media_types.push(MediaTypeInfo { id: ids[i], name });
                }
            }
        }
        // Fallback standard Windows media types if driver didn't advertise custom names
        if media_types.is_empty() {
            media_types.push(MediaTypeInfo {
                id: DMMEDIA_STANDARD,
                name: "Papel normal (Estándar)".to_string(),
            });
            media_types.push(MediaTypeInfo {
                id: DMMEDIA_GLOSSY,
                name: "Papel fotográfico / Brillante (Glossy)".to_string(),
            });
            media_types.push(MediaTypeInfo {
                id: DMMEDIA_TRANSPARENCY,
                name: "Transparencia / Papel especial".to_string(),
            });
        }

        // 2b. Paper bins / trays (Alimentación trasera, cassette, manual, etc.)
        let mut paper_bins = Vec::new();
        let count_bins = DeviceCapabilitiesW(
            wide_printer.as_ptr(),
            wide_port.as_ptr(),
            DC_BINS as u16,
            null_mut(),
            null(),
        );
        if count_bins > 0 {
            let n = count_bins as usize;
            let mut ids = vec![0u16; n];
            let mut names_buf = vec![0u16; n * 24];
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_BINS as u16,
                ids.as_mut_ptr(),
                null(),
            );
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_BINNAMES as u16,
                names_buf.as_mut_ptr(),
                null(),
            );
            for i in 0..n {
                let name = from_wide_fixed(&names_buf[i * 24..(i + 1) * 24]);
                if !name.is_empty() {
                    paper_bins.push(PaperBinInfo {
                        id: ids[i] as i16,
                        name,
                    });
                }
            }
        }

        // 2c. Duplex support
        let supports_duplex = DeviceCapabilitiesW(
            wide_printer.as_ptr(),
            wide_port.as_ptr(),
            DC_DUPLEX as u16,
            null_mut(),
            null(),
        ) == 1;

        // 3. Resolutions (DPI)
        let mut resolutions_dpi = Vec::new();
        let count_res = DeviceCapabilitiesW(
            wide_printer.as_ptr(),
            wide_port.as_ptr(),
            DC_ENUMRESOLUTIONS as u16,
            null_mut(),
            null(),
        );
        if count_res > 0 {
            let n = count_res as usize;
            let mut res_buf = vec![0i32; n * 2];
            DeviceCapabilitiesW(
                wide_printer.as_ptr(),
                wide_port.as_ptr(),
                DC_ENUMRESOLUTIONS as u16,
                res_buf.as_mut_ptr() as *mut u16,
                null(),
            );
            for i in 0..n {
                let dpi = res_buf[i * 2];
                if dpi > 0 && !resolutions_dpi.contains(&(dpi as u32)) {
                    resolutions_dpi.push(dpi as u32);
                }
            }
            resolutions_dpi.sort();
        }

        // 4. Physical metrics via CreateICW
        let driver = to_wide("WINSPOOL");
        let ic = CreateICW(driver.as_ptr(), wide_printer.as_ptr(), null(), null());
        let (dpi_x, dpi_y, phys_w_mm, phys_h_mm, default_margin_mm) = if !ic.is_null() {
            let dx = GetDeviceCaps(ic, LOGPIXELSX as i32).max(72);
            let dy = GetDeviceCaps(ic, LOGPIXELSY as i32).max(72);
            let pw = GetDeviceCaps(ic, PHYSICALWIDTH as i32);
            let ph = GetDeviceCaps(ic, PHYSICALHEIGHT as i32);
            let ox = GetDeviceCaps(ic, PHYSICALOFFSETX as i32);
            let oy = GetDeviceCaps(ic, PHYSICALOFFSETY as i32);
            DeleteDC(ic);

            let pw_mm = (pw as f64 / dx as f64) * 25.4;
            let ph_mm = (ph as f64 / dy as f64) * 25.4;
            let mx = (ox as f64 / dx as f64) * 25.4;
            let my = (oy as f64 / dy as f64) * 25.4;
            let margin = mx.max(my).max(3.0);
            (dx, dy, pw_mm, ph_mm, (margin * 10.0).round() / 10.0)
        } else {
            (300, 300, 210.0, 297.0, 5.0)
        };

        let associated_icc_profiles = get_associated_icc_profiles(printer_name);

        Ok(PrinterCapabilities {
            printer_name: printer_name.to_string(),
            paper_sizes,
            media_types,
            paper_bins,
            supports_duplex,
            resolutions_dpi,
            associated_icc_profiles,
            default_margin_mm,
            physical_width_mm: phys_w_mm,
            physical_height_mm: phys_h_mm,
            dpi_x,
            dpi_y,
        })
    }
}

/// Opens the native Windows printer driver preferences dialog so the user can configure
/// vendor-specific options (Borderless, Fine Art paper, "No Color Adjustment / ICM Off", etc.)
/// and returns the resulting DEVMODEW bytes to reuse when printing.
pub fn open_driver_properties(
    printer_name: &str,
    existing_devmode: Option<&[u8]>,
) -> Result<Option<Vec<u8>>, String> {
    let mut wide_printer = to_wide(printer_name);
    unsafe {
        let mut h_printer = null_mut();
        if OpenPrinterW(wide_printer.as_mut_ptr(), &mut h_printer, null_mut()) == 0 {
            return Err(format!("No se pudo abrir la impresora '{printer_name}'."));
        }

        let needed = DocumentPropertiesW(
            null_mut(),
            h_printer,
            wide_printer.as_mut_ptr(),
            null_mut(),
            null_mut(),
            0,
        );
        if needed <= 0 {
            ClosePrinter(h_printer);
            return Err("No se pudo consultar el tamaño de configuración del driver.".to_string());
        }

        let mut in_buf = vec![0u8; needed as usize];
        if let Some(saved) = existing_devmode {
            if saved.len() == in_buf.len() {
                in_buf.copy_from_slice(saved);
            } else {
                DocumentPropertiesW(
                    null_mut(),
                    h_printer,
                    wide_printer.as_mut_ptr(),
                    in_buf.as_mut_ptr() as *mut DEVMODEW,
                    null_mut(),
                    DM_OUT_BUFFER,
                );
            }
        } else {
            DocumentPropertiesW(
                null_mut(),
                h_printer,
                wide_printer.as_mut_ptr(),
                in_buf.as_mut_ptr() as *mut DEVMODEW,
                null_mut(),
                DM_OUT_BUFFER,
            );
        }

        let mut out_buf = vec![0u8; needed as usize];
        let res = DocumentPropertiesW(
            null_mut(),
            h_printer,
            wide_printer.as_mut_ptr(),
            out_buf.as_mut_ptr() as *mut DEVMODEW,
            in_buf.as_mut_ptr() as *mut DEVMODEW,
            DM_IN_BUFFER | DM_OUT_BUFFER | DM_IN_PROMPT,
        );

        ClosePrinter(h_printer);

        // IDOK == 1
        if res == 1 {
            Ok(Some(out_buf))
        } else {
            Ok(None)
        }
    }
}

/// Convert an RgbImage into a Windows 24-bit BGR bottom-up DIB buffer (4-byte stride aligned).
fn rgb_to_bgr_dib(img: &RgbImage) -> Vec<u8> {
    let (w, h) = img.dimensions();
    let row_bytes = (w as usize) * 3;
    let stride = (row_bytes + 3) & !3;
    let mut buf = vec![0u8; stride * (h as usize)];
    let src_raw = img.as_raw();

    for y in 0..h {
        let src_row_offset = (y as usize) * row_bytes;
        let dst_y = (h - 1 - y) as usize;
        let dst_row_offset = dst_y * stride;
        for x in 0..(w as usize) {
            let si = src_row_offset + x * 3;
            let di = dst_row_offset + x * 3;
            buf[di] = src_raw[si + 2];     // B
            buf[di + 1] = src_raw[si + 1]; // G
            buf[di + 2] = src_raw[si];     // R
        }
    }
    buf
}

/// Center-crop an RgbImage to match a target aspect ratio (for "fill" / borderless cover mode).
fn center_crop_to_aspect(img: &RgbImage, target_aspect: f64) -> RgbImage {
    let (w, h) = img.dimensions();
    let img_aspect = w as f64 / h as f64;
    if (img_aspect - target_aspect).abs() < 0.002 {
        return img.clone();
    }
    if img_aspect > target_aspect {
        let new_w = ((h as f64 * target_aspect).round() as u32).clamp(1, w);
        let x0 = (w - new_w) / 2;
        image::imageops::crop_imm(img, x0, 0, new_w, h).to_image()
    } else {
        let new_h = ((w as f64 / target_aspect).round() as u32).clamp(1, h);
        let y0 = (h - new_h) / 2;
        image::imageops::crop_imm(img, 0, y0, w, new_h).to_image()
    }
}

/// Uses the official Windows PrintTicket API (`prntvpt.dll`) to apply universal
/// `psk:PageBorderless` and `psk:PageColorManagement = psk:None` directly into the
/// private driver DEVMODE of any printer (Canon, Epson, HP, Brother, etc.).
/// Falls back gracefully to `None` if a virtual or legacy driver does not support PrintTicket.
fn apply_print_ticket_overrides(
    printer_name: &str,
    base_devmode: &[u8],
    borderless: bool,
    disable_driver_color_mgmt: bool,
) -> Option<Vec<u8>> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::Graphics::Gdi::DEVMODEA;
    use windows::Win32::Graphics::Printing::PrintTicket::{
        kPTJobScope, kUserDefaultDevmode, PTCloseProvider, PTConvertDevModeToPrintTicket,
        PTConvertPrintTicketToDevMode, PTMergeAndValidatePrintTicket, PTOpenProvider,
        PTReleaseMemory,
    };
    use windows::Win32::System::Com::{STREAM_SEEK_SET};
    use windows::Win32::System::Com::StructuredStorage::CreateStreamOnHGlobal;

    unsafe {
        let provider = PTOpenProvider(&HSTRING::from(printer_name), 1).ok()?;

        let result = (|| -> Option<Vec<u8>> {
            let base_stream = CreateStreamOnHGlobal(HGLOBAL::default(), true).ok()?;
            PTConvertDevModeToPrintTicket(
                provider,
                base_devmode.len() as u32,
                base_devmode.as_ptr() as *const DEVMODEA,
                kPTJobScope,
                &base_stream,
            )
            .ok()?;
            base_stream.Seek(0, STREAM_SEEK_SET, None).ok()?;

            let borderless_opt = if borderless { "psk:Borderless" } else { "psk:None" };
            let color_feature = if disable_driver_color_mgmt {
                r#"<psf:Feature name="psk:PageColorManagement"><psf:Option name="psk:None"/></psf:Feature>"#
            } else {
                ""
            };
            let delta_xml = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?><psf:PrintTicket xmlns:psf="http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework" xmlns:psk="http://schemas.microsoft.com/windows/2003/08/printing/printschemakeywords" version="1"><psf:Feature name="psk:PageBorderless"><psf:Option name="{borderless_opt}"/></psf:Feature>{color_feature}</psf:PrintTicket>"#
            );

            let delta_stream = CreateStreamOnHGlobal(HGLOBAL::default(), true).ok()?;
            let mut written: u32 = 0;
            delta_stream
                .Write(
                    delta_xml.as_ptr() as *const std::ffi::c_void,
                    delta_xml.len() as u32,
                    Some(&mut written),
                )
                .ok()
                .ok()?;
            delta_stream.Seek(0, STREAM_SEEK_SET, None).ok()?;

            let merged_stream = CreateStreamOnHGlobal(HGLOBAL::default(), true).ok()?;
            PTMergeAndValidatePrintTicket(
                provider,
                &base_stream,
                &delta_stream,
                kPTJobScope,
                &merged_stream,
                None,
            )
            .ok()?;
            merged_stream.Seek(0, STREAM_SEEK_SET, None).ok()?;

            let mut out_size: u32 = 0;
            let mut out_dm: *mut DEVMODEA = null_mut();
            PTConvertPrintTicketToDevMode(
                provider,
                &merged_stream,
                kUserDefaultDevmode,
                kPTJobScope,
                &mut out_size,
                &mut out_dm,
                None,
            )
            .ok()?;

            if out_dm.is_null() || out_size == 0 {
                return None;
            }
            let bytes = std::slice::from_raw_parts(out_dm as *const u8, out_size as usize).to_vec();
            let _ = PTReleaseMemory(out_dm as *const std::ffi::c_void);
            Some(bytes)
        })();

        let _ = PTCloseProvider(provider);
        result
    }
}

pub fn print_rgb_image(
    rgb: &RgbImage,
    doc_name: &str,
    settings: &PrintJobSettings,
    saved_devmode: Option<&[u8]>,
) -> Result<PrintResult, String> {
    let mut wide_printer = to_wide(&settings.printer_name);

    unsafe {
        let mut h_printer = null_mut();
        if OpenPrinterW(wide_printer.as_mut_ptr(), &mut h_printer, null_mut()) == 0 {
            return Err(format!(
                "No se pudo conectar con la impresora '{}'.",
                settings.printer_name
            ));
        }

        let needed = DocumentPropertiesW(
            null_mut(),
            h_printer,
            wide_printer.as_mut_ptr(),
            null_mut(),
            null_mut(),
            0,
        );
        if needed <= 0 {
            ClosePrinter(h_printer);
            return Err("El driver de impresora no devolvió una estructura DEVMODE válida.".to_string());
        }

        let mut devmode_buf = vec![0u8; needed as usize];
        if let Some(saved) = saved_devmode {
            if saved.len() == devmode_buf.len() {
                devmode_buf.copy_from_slice(saved);
            } else {
                DocumentPropertiesW(
                    null_mut(),
                    h_printer,
                    wide_printer.as_mut_ptr(),
                    devmode_buf.as_mut_ptr() as *mut DEVMODEW,
                    null_mut(),
                    DM_OUT_BUFFER,
                );
            }
        } else {
            DocumentPropertiesW(
                null_mut(),
                h_printer,
                wide_printer.as_mut_ptr(),
                devmode_buf.as_mut_ptr() as *mut DEVMODEW,
                null_mut(),
                DM_OUT_BUFFER,
            );
        }

        // Apply settings onto DEVMODEW
        let dm = &mut *(devmode_buf.as_mut_ptr() as *mut DEVMODEW);
        let (img_w, img_h) = rgb.dimensions();

        if let Some(paper_id) = settings.paper_size_id {
            dm.dmFields |= DM_PAPERSIZE;
            dm.Anonymous1.Anonymous1.dmPaperSize = paper_id;
        }
        if let Some(media_id) = settings.media_type_id {
            dm.dmFields |= DM_MEDIATYPE;
            dm.dmMediaType = media_id;
        }
        if let Some(bin_id) = settings.paper_bin_id {
            dm.dmFields |= DM_DEFAULTSOURCE;
            dm.Anonymous1.Anonymous1.dmDefaultSource = bin_id;
        }

        // Print quality: only touch dmPrintQuality when explicitly requested.
        // CRITICAL for Epson/Canon drivers: when setting a negative DMRES_* preset,
        // DM_YRESOLUTION MUST be cleared from dmFields or the driver rejects the DEVMODE
        // and feeds blank pages!
        match settings.print_quality.as_str() {
            "driver" | "" => {}
            "high" => {
                dm.dmFields = (dm.dmFields & !DM_YRESOLUTION) | DM_PRINTQUALITY;
                dm.Anonymous1.Anonymous1.dmPrintQuality = DMRES_HIGH as i16;
            }
            "medium" => {
                dm.dmFields = (dm.dmFields & !DM_YRESOLUTION) | DM_PRINTQUALITY;
                dm.Anonymous1.Anonymous1.dmPrintQuality = DMRES_MEDIUM as i16;
            }
            "low" => {
                dm.dmFields = (dm.dmFields & !DM_YRESOLUTION) | DM_PRINTQUALITY;
                dm.Anonymous1.Anonymous1.dmPrintQuality = DMRES_LOW as i16;
            }
            "draft" => {
                dm.dmFields = (dm.dmFields & !DM_YRESOLUTION) | DM_PRINTQUALITY;
                dm.Anonymous1.Anonymous1.dmPrintQuality = DMRES_DRAFT as i16;
            }
            other => {
                if let Ok(dpi) = other.parse::<i16>() {
                    if dpi > 0 {
                        dm.dmFields |= DM_PRINTQUALITY | DM_YRESOLUTION;
                        dm.Anonymous1.Anonymous1.dmPrintQuality = dpi;
                        dm.dmYResolution = dpi;
                    }
                }
            }
        }

        // Only override DM_COLOR when Monochrome/Grayscale is explicitly requested
        if settings.color_mode == "grayscale" {
            dm.dmFields |= DM_COLOR;
            dm.dmColor = DMCOLOR_MONOCHROME as i16;
        }

        // Only override DM_DUPLEX when two-sided printing is explicitly requested
        match settings.duplex.as_str() {
            "vertical" => {
                dm.dmFields |= DM_DUPLEX;
                dm.dmDuplex = DMDUP_VERTICAL as i16;
            }
            "horizontal" => {
                dm.dmFields |= DM_DUPLEX;
                dm.dmDuplex = DMDUP_HORIZONTAL as i16;
            }
            _ => {}
        }

        let want_landscape = match settings.orientation.as_str() {
            "landscape" => true,
            "portrait" => false,
            _ => img_w > img_h, // "auto"
        };
        dm.dmFields |= DM_ORIENTATION;
        dm.Anonymous1.Anonymous1.dmOrientation = if want_landscape {
            DMORIENT_LANDSCAPE as i16
        } else {
            DMORIENT_PORTRAIT as i16
        };

        dm.dmFields |= DM_COPIES;
        dm.Anonymous1.Anonymous1.dmCopies = settings.copies.clamp(1, 99);

        // Only disable Windows GDI ICM when using a dedicated paper ICC profile ("paper-icc" mode).
        // In "auto" mode, TruePrint converts Display P3 / Adobe RGB -> accurate sRGB via LittleCMS
        // while keeping the printer driver's paper-specific ink density curve (deep blacks & vivid reds!).
        if settings.disable_driver_color_mgmt {
            dm.dmFields |= DM_ICMMETHOD;
            dm.dmICMMethod = DMICMMETHOD_NONE;
        }

        // Validate updated DEVMODE with the driver
        let mut final_devmode = vec![0u8; needed as usize];
        DocumentPropertiesW(
            null_mut(),
            h_printer,
            wide_printer.as_mut_ptr(),
            final_devmode.as_mut_ptr() as *mut DEVMODEW,
            devmode_buf.as_mut_ptr() as *mut DEVMODEW,
            DM_IN_BUFFER | DM_OUT_BUFFER,
        );
        ClosePrinter(h_printer);

        // Apply universal PrintTicket overrides:
        // - Always apply psk:PageBorderless for Canon/Epson/HP/Brother
        // - Only set psk:PageColorManagement=None when a dedicated paper ICC profile is used
        if let Some(pt_devmode) = apply_print_ticket_overrides(
            &settings.printer_name,
            &final_devmode,
            settings.borderless,
            settings.disable_driver_color_mgmt,
        ) {
            final_devmode = pt_devmode;
        }

        // Create Printer Device Context
        let driver = to_wide("WINSPOOL");
        let hdc = CreateDCW(
            driver.as_ptr(),
            wide_printer.as_ptr(),
            null(),
            final_devmode.as_ptr() as *const DEVMODEW,
        );
        if hdc.is_null() {
            return Err("No se pudo crear el contexto de impresión (CreateDCW).".to_string());
        }

        let dpi_x = GetDeviceCaps(hdc, LOGPIXELSX as i32).max(72);
        let dpi_y = GetDeviceCaps(hdc, LOGPIXELSY as i32).max(72);
        let horz_res = GetDeviceCaps(hdc, HORZRES as i32).max(1);
        let vert_res = GetDeviceCaps(hdc, VERTRES as i32).max(1);
        let phys_w = GetDeviceCaps(hdc, PHYSICALWIDTH as i32).max(horz_res);
        let phys_h = GetDeviceCaps(hdc, PHYSICALHEIGHT as i32).max(vert_res);
        let offset_x = GetDeviceCaps(hdc, PHYSICALOFFSETX as i32);
        let offset_y = GetDeviceCaps(hdc, PHYSICALOFFSETY as i32);

        // Compute target printable box in DC coordinates
        let (box_x, box_y, box_w, box_h) = if settings.borderless {
            (-offset_x, -offset_y, phys_w, phys_h)
        } else {
            let margin_px_x = ((settings.margin_mm.max(0.0) / 25.4) * dpi_x as f64).round() as i32;
            let margin_px_y = ((settings.margin_mm.max(0.0) / 25.4) * dpi_y as f64).round() as i32;
            let left = (margin_px_x - offset_x).max(0);
            let top = (margin_px_y - offset_y).max(0);
            let right_margin = (margin_px_x - (phys_w - offset_x - horz_res)).max(0);
            let bottom_margin = (margin_px_y - (phys_h - offset_y - vert_res)).max(0);
            let w = (horz_res - left - right_margin).max(1);
            let h = (vert_res - top - bottom_margin).max(1);
            (left, top, w, h)
        };

        // Determine final image crop and placement rectangle
        let box_aspect = box_w as f64 / box_h as f64;
        let (prepared_img, dst_x, dst_y, dst_w, dst_h) = match settings.scale_mode.as_str() {
            "fill" => {
                let cropped = center_crop_to_aspect(rgb, box_aspect);
                (cropped, box_x, box_y, box_w, box_h)
            }
            "actual" => {
                // Treat illustration as 300 DPI physical size centered on page
                let target_w = ((img_w as f64 / 300.0) * dpi_x as f64).round() as i32;
                let target_h = ((img_h as f64 / 300.0) * dpi_y as f64).round() as i32;
                let scale = if target_w > box_w || target_h > box_h {
                    (box_w as f64 / target_w as f64).min(box_h as f64 / target_h as f64)
                } else {
                    1.0
                };
                let fw = ((target_w as f64 * scale).round() as i32).max(1);
                let fh = ((target_h as f64 * scale).round() as i32).max(1);
                let fx = box_x + (box_w - fw) / 2;
                let fy = box_y + (box_h - fh) / 2;
                (rgb.clone(), fx, fy, fw, fh)
            }
            _ => {
                // "fit" (contain, never crops illustration)
                let img_aspect = img_w as f64 / img_h as f64;
                let (fw, fh) = if img_aspect > box_aspect {
                    let w = box_w;
                    let h = ((box_w as f64 / img_aspect).round() as i32).max(1);
                    (w, h)
                } else {
                    let h = box_h;
                    let w = ((box_h as f64 * img_aspect).round() as i32).max(1);
                    (w, h)
                };
                let fx = box_x + (box_w - fw) / 2;
                let fy = box_y + (box_h - fh) / 2;
                (rgb.clone(), fx, fy, fw, fh)
            }
        };

        // Uniform aspect-preserving 300 PPI raster cap: never stretches or upscales the image,
        // keeps razor-sharp print quality, and keeps network/Wi-Fi spool jobs compact.
        let (pw, ph) = prepared_img.dimensions();
        let target_ppi = 300.0_f64;
        let ppi_cap_w = ((dst_w as f64 / dpi_x as f64) * target_ppi).round().max(1.0);
        let ppi_cap_h = ((dst_h as f64 / dpi_y as f64) * target_ppi).round().max(1.0);
        let max_w = (dst_w as f64).min(ppi_cap_w).min(3600.0).max(1.0);
        let max_h = (dst_h as f64).min(ppi_cap_h).min(3600.0).max(1.0);
        let uniform_scale = (max_w / pw as f64).min(max_h / ph as f64).min(1.0);

        let send_img = if uniform_scale < 0.999 {
            let nw = ((pw as f64 * uniform_scale).round() as u32).max(1);
            let nh = ((ph as f64 * uniform_scale).round() as u32).max(1);
            image::imageops::resize(&prepared_img, nw, nh, FilterType::Lanczos3)
        } else {
            prepared_img
        };

        let (sw, sh) = send_img.dimensions();
        let dib_bytes = rgb_to_bgr_dib(&send_img);

        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: sw as i32,
            biHeight: sh as i32, // Positive = bottom-up DIB
            biPlanes: 1,
            biBitCount: 24,
            biCompression: BI_RGB,
            biSizeImage: dib_bytes.len() as u32,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        };

        let wide_doc = to_wide(&format!("TruePrint - {doc_name}"));
        let doc_info = DOCINFOW {
            cbSize: std::mem::size_of::<DOCINFOW>() as i32,
            lpszDocName: wide_doc.as_ptr(),
            lpszOutput: null(),
            lpszDatatype: null(),
            fwType: 0,
        };

        if StartDocW(hdc, &doc_info) <= 0 {
            DeleteDC(hdc);
            return Err("No se pudo iniciar el trabajo de impresión (StartDocW).".to_string());
        }

        if StartPage(hdc) <= 0 {
            EndDoc(hdc);
            DeleteDC(hdc);
            return Err("No se pudo iniciar la página de impresión (StartPage).".to_string());
        }

        SetStretchBltMode(hdc, HALFTONE as i32);
        SetBrushOrgEx(hdc, 0, 0, null_mut());

        let scanlines = StretchDIBits(
            hdc,
            dst_x,
            dst_y,
            dst_w,
            dst_h,
            0,
            0,
            sw as i32,
            sh as i32,
            dib_bytes.as_ptr() as *const _,
            &bmi,
            DIB_RGB_COLORS,
            SRCCOPY,
        );

        let end_page_ok = EndPage(hdc) > 0;
        let end_doc_ok = EndDoc(hdc) > 0;
        DeleteDC(hdc);

        if scanlines == 0 {
            return Err("Error al transferir los píxeles de la imagen a la impresora.".to_string());
        }
        if !end_page_ok || !end_doc_ok {
            return Err(
                "El spooler de Windows reportó un error al finalizar la página. Verifica la conexión Wi-Fi/red de la impresora."
                    .to_string(),
            );
        }

        Ok(PrintResult {
            success: true,
            message: format!(
                "Trabajo enviado a '{}' ({}×{} DPI, {}×{} px).",
                settings.printer_name, dpi_x, dpi_y, sw, sh
            ),
            job_dpi: (dpi_x, dpi_y),
        })
    }
}
