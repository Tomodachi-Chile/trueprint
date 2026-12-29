//! Windows 11 Modern Context Menu Shell Extension for TruePrint
//! Implements COM `IExplorerCommand` so "Imprimir con TruePrint" appears directly
//! in the first-level Windows 11 right-click menu when packaged via MSIX.

use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::atomic::{AtomicPtr, AtomicU32, Ordering};
use windows::core::{implement, IUnknown, Interface, Result, GUID, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{BOOL, CLASS_E_CLASSNOTAVAILABLE, E_NOINTERFACE, HMODULE, S_FALSE, S_OK};
use windows::Win32::System::Com::{
    CoTaskMemAlloc, IBindCtx, IClassFactory, IClassFactory_Impl,
};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;
use windows::Win32::System::Threading::{
    CreateProcessW, PROCESS_CREATION_FLAGS, PROCESS_INFORMATION, STARTUPINFOW,
};
use windows::Win32::UI::Shell::{
    IExplorerCommand, IExplorerCommand_Impl, IEnumExplorerCommand, IShellItemArray,
    ECF_DEFAULT, ECS_ENABLED, SIGDN_FILESYSPATH,
};

/// Fixed CLSID matching `msix/AppxManifest.xml`
/// {8F2A4C10-6D3B-4E91-9A72-5C1B3E8D4F20}
pub const CLSID_TRUEPRINT_COMMAND: GUID = GUID::from_u128(0x8F2A4C10_6D3B_4E91_9A72_5C1B3E8D4F20);

static MODULE_HANDLE: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());
static DLL_REF_COUNT: AtomicU32 = AtomicU32::new(0);

fn alloc_co_task_wide(text: &str) -> Result<PWSTR> {
    let wide: Vec<u16> = text.encode_utf16().chain(Some(0)).collect();
    let byte_len = wide.len() * std::mem::size_of::<u16>();
    unsafe {
        let ptr = CoTaskMemAlloc(byte_len) as *mut u16;
        if ptr.is_null() {
            return Err(windows::Win32::Foundation::E_OUTOFMEMORY.into());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
        Ok(PWSTR(ptr))
    }
}

/// Locate `trueprint.exe` in the same MSIX package directory as `trueprint_shell.dll`.
fn find_trueprint_exe() -> Option<PathBuf> {
    let hmod = HMODULE(MODULE_HANDLE.load(Ordering::Relaxed));
    let mut buf = vec![0u16; 1024];
    let len = unsafe { GetModuleFileNameW(hmod, &mut buf) } as usize;
    if len == 0 || len >= buf.len() {
        return None;
    }
    let dll_path = PathBuf::from(String::from_utf16_lossy(&buf[..len]));
    let dir = dll_path.parent()?;
    Some(dir.join("trueprint.exe"))
}

fn launch_trueprint_with_file(image_path: &str) {
    let Some(exe_path) = find_trueprint_exe() else {
        return;
    };
    let cmd_line = format!("\"{}\" \"{}\"", exe_path.display(), image_path);
    let mut cmd_wide: Vec<u16> = cmd_line.encode_utf16().chain(Some(0)).collect();

    let si = STARTUPINFOW {
        cb: std::mem::size_of::<STARTUPINFOW>() as u32,
        ..Default::default()
    };
    let mut pi = PROCESS_INFORMATION::default();

    unsafe {
        let _ = CreateProcessW(
            PCWSTR::null(),
            PWSTR(cmd_wide.as_mut_ptr()),
            None,
            None,
            false,
            PROCESS_CREATION_FLAGS(0),
            None,
            PCWSTR::null(),
            &si,
            &mut pi,
        );
    }
}

#[implement(IExplorerCommand)]
struct TruePrintExplorerCommand;

impl IExplorerCommand_Impl for TruePrintExplorerCommand_Impl {
    fn GetTitle(&self, _psiitemarray: Option<&IShellItemArray>) -> Result<PWSTR> {
        alloc_co_task_wide("Imprimir con TruePrint")
    }

    fn GetIcon(&self, _psiitemarray: Option<&IShellItemArray>) -> Result<PWSTR> {
        if let Some(exe) = find_trueprint_exe() {
            alloc_co_task_wide(&format!("{},0", exe.display()))
        } else {
            Err(windows::Win32::Foundation::E_FAIL.into())
        }
    }

    fn GetToolTip(&self, _psiitemarray: Option<&IShellItemArray>) -> Result<PWSTR> {
        alloc_co_task_wide("Abrir en TruePrint con gestión de color ICC")
    }

    fn GetCanonicalName(&self) -> Result<GUID> {
        Ok(CLSID_TRUEPRINT_COMMAND)
    }

    fn GetState(&self, _psiitemarray: Option<&IShellItemArray>, _foktobeslow: BOOL) -> Result<u32> {
        Ok(ECS_ENABLED.0 as u32)
    }

    fn Invoke(
        &self,
        psiitemarray: Option<&IShellItemArray>,
        _pbc: Option<&IBindCtx>,
    ) -> Result<()> {
        if let Some(items) = psiitemarray {
            unsafe {
                let count = items.GetCount()?;
                if count > 0 {
                    let item = items.GetItemAt(0)?;
                    let pwstr = item.GetDisplayName(SIGDN_FILESYSPATH)?;
                    if let Ok(path) = pwstr.to_string() {
                        launch_trueprint_with_file(&path);
                    }
                    windows::Win32::System::Com::CoTaskMemFree(Some(pwstr.0 as *const c_void));
                }
            }
        }
        Ok(())
    }

    fn GetFlags(&self) -> Result<u32> {
        Ok(ECF_DEFAULT.0 as u32)
    }

    fn EnumSubCommands(&self) -> Result<IEnumExplorerCommand> {
        Err(E_NOINTERFACE.into())
    }
}

#[implement(IClassFactory)]
struct TruePrintClassFactory;

impl IClassFactory_Impl for TruePrintClassFactory_Impl {
    fn CreateInstance(
        &self,
        punkouter: Option<&IUnknown>,
        riid: *const GUID,
        ppvobject: *mut *mut c_void,
    ) -> Result<()> {
        if punkouter.is_some() {
            return Err(windows::Win32::Foundation::CLASS_E_NOAGGREGATION.into());
        }
        if riid.is_null() || ppvobject.is_null() {
            return Err(windows::Win32::Foundation::E_POINTER.into());
        }
        let cmd: IExplorerCommand = TruePrintExplorerCommand.into();
        unsafe { cmd.query(riid, ppvobject).ok() }
    }

    fn LockServer(&self, flock: BOOL) -> Result<()> {
        if flock.as_bool() {
            DLL_REF_COUNT.fetch_add(1, Ordering::Relaxed);
        } else {
            DLL_REF_COUNT.fetch_sub(1, Ordering::Relaxed);
        }
        Ok(())
    }
}

#[no_mangle]
pub extern "system" fn DllMain(
    hinst_dll: HMODULE,
    fdw_reason: u32,
    _lpv_reserved: *mut c_void,
) -> BOOL {
    // DLL_PROCESS_ATTACH == 1
    if fdw_reason == 1 {
        MODULE_HANDLE.store(hinst_dll.0, Ordering::Relaxed);
    }
    BOOL(1)
}

#[no_mangle]
pub unsafe extern "system" fn DllGetClassObject(
    rclsid: *const GUID,
    riid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if rclsid.is_null() || riid.is_null() || ppv.is_null() {
        return windows::Win32::Foundation::E_POINTER;
    }
    if *rclsid != CLSID_TRUEPRINT_COMMAND {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    let factory: IClassFactory = TruePrintClassFactory.into();
    factory.query(riid, ppv)
}

#[no_mangle]
pub extern "system" fn DllCanUnloadNow() -> HRESULT {
    if DLL_REF_COUNT.load(Ordering::Relaxed) == 0 {
        S_OK
    } else {
        S_FALSE
    }
}
