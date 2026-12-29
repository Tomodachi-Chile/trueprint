use super::{MediaTypeInfo, PaperSizeInfo, PrinterCapabilities, PrinterInfo};

pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    Ok(vec![])
}

pub fn get_printer_capabilities(printer_name: &str) -> Result<PrinterCapabilities, String> {
    Ok(PrinterCapabilities {
        printer_name: printer_name.to_string(),
        paper_sizes: vec![
            PaperSizeInfo {
                id: 9,
                name: "A4 (210 × 297 mm)".to_string(),
                width_mm: 210.0,
                height_mm: 297.0,
            },
            PaperSizeInfo {
                id: 1,
                name: "Letter (216 × 279 mm)".to_string(),
                width_mm: 215.9,
                height_mm: 279.4,
            },
        ],
        media_types: vec![],
        paper_bins: vec![],
        supports_duplex: false,
        resolutions_dpi: vec![300, 600],
        associated_icc_profiles: vec![],
        default_margin_mm: 5.0,
        physical_width_mm: 210.0,
        physical_height_mm: 297.0,
        dpi_x: 300,
        dpi_y: 300,
    })
}
