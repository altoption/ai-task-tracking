use std::path::PathBuf;
use std::sync::Arc;

pub fn local_app_data_dir() -> PathBuf {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        if !local.is_empty() {
            return PathBuf::from(local).join("AI Task Tracking");
        }
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Local")
                .join("AI Task Tracking");
        }
    }
    std::env::temp_dir().join("AI Task Tracking")
}

pub fn user_home_dir() -> String {
    std::env::var("USERPROFILE")
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(|| std::env::var("HOME").ok().filter(|s| !s.is_empty()))
        .unwrap_or_else(|| ".".to_string())
}

pub fn copy_text_to_clipboard(text: &str) {
    #[cfg(windows)]
    {
        use std::io::Write;
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(mut child) = Command::new("clip.exe")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
            }
            let _ = child.wait();
        }
    }
    #[cfg(not(windows))]
    {
        let _ = text;
    }
}

pub fn open_windows_terminal() {
    #[cfg(windows)]
    {
        use std::process::Command;
        if Command::new("wt.exe").spawn().is_err() {
            let _ = Command::new("powershell.exe").arg("-NoExit").spawn();
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::sync::{Arc, OnceLock};
    use windows::core::{w, HSTRING, PCWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_SUCCESS, HANDLE, HWND, LPARAM, LRESULT, WAIT_OBJECT_0, WPARAM,
    };
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    use windows::Win32::System::Threading::{
        CreateEventW, OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SET_QUOTA,
        PROCESS_TERMINATE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
        TranslateMessage, MSG, WINDOW_EX_STYLE, WINDOW_STYLE, WM_ENDSESSION, WM_QUERYENDSESSION,
        WM_SETTINGCHANGE, WNDCLASSW,
    };

    // Crash safety net: kills child engine processes if this app crashes or is terminated.
    pub struct JobObject {
        handle: isize,
    }

    impl JobObject {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(None, PCWSTR::null()).ok()?;
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const c_void,
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok.is_err() {
                    let _ = CloseHandle(handle);
                    return None;
                }
                Some(Self { handle: handle.0 as isize })
            }
        }

        pub fn assign_pid(&self, pid: u32) -> bool {
            unsafe {
                let Ok(proc_handle) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid) else {
                    return false;
                };
                let ok = AssignProcessToJobObject(HANDLE(self.handle as *mut c_void), proc_handle).is_ok();
                let _ = CloseHandle(proc_handle);
                ok
            }
        }
    }

    impl Drop for JobObject {
        fn drop(&mut self) {
            if self.handle != 0 {
                unsafe {
                    let _ = CloseHandle(HANDLE(self.handle as *mut c_void));
                }
            }
        }
    }

    pub fn system_uses_light_theme() -> bool {
        unsafe {
            let mut val: u32 = 0;
            let mut size = size_of::<u32>() as u32;
            let status = RegGetValueW(
                HKEY_CURRENT_USER,
                w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
                w!("SystemUsesLightTheme"),
                RRF_RT_REG_DWORD,
                None,
                Some(&mut val as *mut u32 as *mut c_void),
                Some(&mut size),
            );
            status == ERROR_SUCCESS && val != 0
        }
    }

    struct WndCallbacks {
        on_shutdown: Arc<dyn Fn() + Send + Sync>,
        on_theme_change: Arc<dyn Fn() + Send + Sync>,
    }

    static WND_CALLBACKS: OnceLock<WndCallbacks> = OnceLock::new();

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_QUERYENDSESSION => {
                if let Some(cb) = WND_CALLBACKS.get() {
                    (cb.on_shutdown)();
                }
                LRESULT(1)
            }
            WM_ENDSESSION => {
                if wparam.0 != 0 {
                    if let Some(cb) = WND_CALLBACKS.get() {
                        (cb.on_shutdown)();
                    }
                }
                LRESULT(0)
            }
            WM_SETTINGCHANGE => {
                if let Some(cb) = WND_CALLBACKS.get() {
                    (cb.on_theme_change)();
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    // Watches Local\AITT-Quit-<sha256>, WM_QUERYENDSESSION, and taskbar theme changes.
    pub fn start_lifecycle_watcher(
        quit_event_name: String,
        on_quit: Arc<dyn Fn() + Send + Sync>,
        on_shutdown: Arc<dyn Fn() + Send + Sync>,
        on_theme_change: Arc<dyn Fn() + Send + Sync>,
    ) {
        let _ = WND_CALLBACKS.set(WndCallbacks { on_shutdown, on_theme_change });
        // Thread 1: named Win32 quit event Local\AITT-Quit-<sha256>.
        std::thread::spawn(move || unsafe {
            let event_name = HSTRING::from(&quit_event_name);
            let Ok(quit_event) = CreateEventW(None, false, false, PCWSTR(event_name.as_ptr())) else {
                return;
            };
            loop {
                if WaitForSingleObject(quit_event, INFINITE) == WAIT_OBJECT_0 {
                    (on_quit)();
                } else {
                    break;
                }
            }
            let _ = CloseHandle(quit_event);
        });

        // Thread 2: hidden top-level Win32 window for WM_QUERYENDSESSION and WM_SETTINGCHANGE.
        std::thread::spawn(move || unsafe {
            let class_name = w!("AittLifecycleWindow");
            let hinst = GetModuleHandleW(None).unwrap_or_default();
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: class_name,
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);
            let _hwnd = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                class_name,
                w!("AI Task Tracking Lifecycle"),
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                None,
                None,
                Some(hinst.into()),
                None,
            );
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }
}

#[cfg(not(windows))]
mod imp {
    use std::sync::Arc;

    pub struct JobObject;

    impl JobObject {
        pub fn new() -> Option<Self> {
            Some(Self)
        }

        pub fn assign_pid(&self, _pid: u32) -> bool {
            true
        }
    }

    pub fn system_uses_light_theme() -> bool {
        false
    }

    pub fn start_lifecycle_watcher(
        _quit_event_name: String,
        _on_quit: Arc<dyn Fn() + Send + Sync>,
        _on_shutdown: Arc<dyn Fn() + Send + Sync>,
        _on_theme_change: Arc<dyn Fn() + Send + Sync>,
    ) {
    }
}

pub use imp::{start_lifecycle_watcher, system_uses_light_theme, JobObject};

pub fn current_install_dir() -> String {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_string_lossy().into_owned()))
        .unwrap_or_else(|| local_app_data_dir().to_string_lossy().into_owned())
}

pub fn make_callback<F: Fn() + Send + Sync + 'static>(f: F) -> Arc<dyn Fn() + Send + Sync> {
    Arc::new(f)
}
