#[cfg(windows)]
use std::ffi::OsStr;
#[cfg(windows)]
use std::os::windows::ffi::OsStrExt;
#[cfg(windows)]
use std::ptr::{null, null_mut};
#[cfg(windows)]
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
};

#[cfg(windows)]
const CONTEXT_MENU_BASE: &str = r"Software\Classes\SystemFileAssociations\image\shell\TruePrint";
#[cfg(windows)]
const CONTEXT_MENU_CMD: &str =
    r"Software\Classes\SystemFileAssociations\image\shell\TruePrint\command";

#[cfg(windows)]
fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

pub fn is_context_menu_registered() -> bool {
    #[cfg(windows)]
    unsafe {
        let key_path = to_wide(CONTEXT_MENU_BASE);
        let mut hkey: HKEY = null_mut();
        let status = RegOpenKeyExW(HKEY_CURRENT_USER, key_path.as_ptr(), 0, KEY_READ, &mut hkey);
        if status == 0 {
            RegCloseKey(hkey);
            true
        } else {
            false
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn set_context_menu_registered(enable: bool) -> Result<bool, String> {
    #[cfg(windows)]
    unsafe {
        if !enable {
            let key_path = to_wide(CONTEXT_MENU_BASE);
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, key_path.as_ptr());
            return Ok(false);
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("No se pudo detectar la ruta de TruePrint: {e}"))?;
        let exe_str = exe_path.to_string_lossy().to_string();

        // 1. Create base key with label and icon
        let base_wide = to_wide(CONTEXT_MENU_BASE);
        let mut hkey: HKEY = null_mut();
        let status = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            base_wide.as_ptr(),
            0,
            null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            null(),
            &mut hkey,
            null_mut(),
        );
        if status != 0 {
            return Err(format!("Error registrando menú contextual (código {status})."));
        }

        let label = to_wide("Imprimir con TruePrint");
        RegSetValueExW(
            hkey,
            null(),
            0,
            REG_SZ,
            label.as_ptr() as *const u8,
            (label.len() * 2) as u32,
        );

        let icon_val_name = to_wide("Icon");
        let icon_val = to_wide(&format!("\"{exe_str}\",0"));
        RegSetValueExW(
            hkey,
            icon_val_name.as_ptr(),
            0,
            REG_SZ,
            icon_val.as_ptr() as *const u8,
            (icon_val.len() * 2) as u32,
        );
        RegCloseKey(hkey);

        // 2. Create command subkey
        let cmd_wide = to_wide(CONTEXT_MENU_CMD);
        let mut hcmd: HKEY = null_mut();
        let status = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            cmd_wide.as_ptr(),
            0,
            null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            null(),
            &mut hcmd,
            null_mut(),
        );
        if status != 0 {
            return Err(format!(
                "Error registrando comando del menú contextual (código {status})."
            ));
        }

        let command = to_wide(&format!("\"{exe_str}\" \"%1\""));
        RegSetValueExW(
            hcmd,
            null(),
            0,
            REG_SZ,
            command.as_ptr() as *const u8,
            (command.len() * 2) as u32,
        );
        RegCloseKey(hcmd);

        Ok(true)
    }

    #[cfg(not(windows))]
    {
        let _ = enable;
        Ok(false)
    }
}
