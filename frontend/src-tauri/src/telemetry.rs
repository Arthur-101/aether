//! Native Windows CPU, RAM, disk, NVIDIA NVML GPU, uptime, and logical-core
//! telemetry.
//!
//! Feeds the Full Bar / Notch pill directly from Rust with zero Python WS
//! traffic for live gauges. Extended Stats-tab fields (`top_apps*`, I/O rates)
//! continue merging cleanly from the Python backend when running.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;
use tauri::Emitter;

#[derive(Clone, Debug, Serialize)]
pub struct NativeTelemetry {
    pub cpu_percent: f64,
    pub ram_percent: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub disk_percent: f64,
    pub disk_used_gb: f64,
    pub disk_total_gb: f64,
    pub uptime_seconds: u64,
    pub cpu_threads: u32,
    pub gpu_percent: Option<f64>,
    pub gpu_name: Option<String>,
    pub gpu_vram_gb: Option<f64>,
    pub gpu_vram_used_gb: Option<f64>,
    pub gpu_vram_total_gb: Option<f64>,
    pub gpu_temp_c: Option<f64>,
}

#[cfg(windows)]
mod native {
    use super::NativeTelemetry;
    use std::ffi::CStr;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows_sys::Win32::System::SystemInformation::{
        GetSystemInfo, GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO,
    };
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    static PREV: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);
    static NVML: OnceLock<Mutex<NvmlState>> = OnceLock::new();

    const NVML_SUCCESS: i32 = 0;
    const NVML_TEMPERATURE_GPU: i32 = 0;
    const NVML_RETRY_SECS: u64 = 60;

    #[repr(C)]
    struct NvmlMemory {
        total: u64,
        free: u64,
        used: u64,
    }

    #[repr(C)]
    struct NvmlUtilization {
        gpu: u32,
        memory: u32,
    }

    type FnInit = unsafe extern "C" fn() -> i32;
    type FnGetHandle = unsafe extern "C" fn(u32, *mut *mut std::ffi::c_void) -> i32;
    type FnGetName =
        unsafe extern "C" fn(*mut std::ffi::c_void, *mut std::ffi::c_char, u32) -> i32;
    type FnGetMem = unsafe extern "C" fn(*mut std::ffi::c_void, *mut NvmlMemory) -> i32;
    type FnGetUtil = unsafe extern "C" fn(*mut std::ffi::c_void, *mut NvmlUtilization) -> i32;
    type FnGetTemp = unsafe extern "C" fn(*mut std::ffi::c_void, i32, *mut u32) -> i32;

    struct NvmlApi {
        _module: usize,
        handle: usize,
        get_name: FnGetName,
        get_mem: FnGetMem,
        get_util: Option<FnGetUtil>,
        get_temp: Option<FnGetTemp>,
    }

    struct NvmlState {
        api: Option<NvmlApi>,
        failed_at: Option<Instant>,
    }

    impl NvmlState {
        fn new() -> Self {
            Self {
                api: None,
                failed_at: None,
            }
        }
    }

    struct GpuReading {
        gpu_percent: Option<f64>,
        gpu_name: Option<String>,
        gpu_vram_gb: Option<f64>,
        gpu_vram_used_gb: Option<f64>,
        gpu_vram_total_gb: Option<f64>,
        gpu_temp_c: Option<f64>,
    }

    impl Default for GpuReading {
        fn default() -> Self {
            Self {
                gpu_percent: None,
                gpu_name: None,
                gpu_vram_gb: None,
                gpu_vram_used_gb: None,
                gpu_vram_total_gb: None,
                gpu_temp_c: None,
            }
        }
    }

    unsafe fn load_nvml() -> Option<NvmlApi> {
        let name: Vec<u16> = "nvml.dll\0".encode_utf16().collect();
        let module = unsafe { LoadLibraryW(name.as_ptr()) };
        if module.is_null() {
            log::warn!("nvml: LoadLibraryW(nvml.dll) returned null");
            return None;
        }
        let init_ptr = unsafe { GetProcAddress(module, b"nvmlInit_v2\0".as_ptr()) }
            .or_else(|| unsafe { GetProcAddress(module, b"nvmlInit\0".as_ptr()) })?;
        let get_handle_ptr =
            unsafe { GetProcAddress(module, b"nvmlDeviceGetHandleByIndex_v2\0".as_ptr()) }
                .or_else(|| {
                    unsafe { GetProcAddress(module, b"nvmlDeviceGetHandleByIndex\0".as_ptr()) }
                })?;
        let get_name_ptr = unsafe { GetProcAddress(module, b"nvmlDeviceGetName\0".as_ptr()) }?;
        let get_mem_ptr =
            unsafe { GetProcAddress(module, b"nvmlDeviceGetMemoryInfo\0".as_ptr()) }?;
        let get_util_ptr =
            unsafe { GetProcAddress(module, b"nvmlDeviceGetUtilizationRates\0".as_ptr()) };
        let get_temp_ptr =
            unsafe { GetProcAddress(module, b"nvmlDeviceGetTemperature\0".as_ptr()) };

        let init: FnInit = unsafe { std::mem::transmute(init_ptr) };
        let init_rc = unsafe { init() };
        if init_rc != NVML_SUCCESS {
            log::warn!("nvml: nvmlInit failed rc={init_rc}");
            return None;
        }
        let get_handle: FnGetHandle = unsafe { std::mem::transmute(get_handle_ptr) };
        let mut handle: *mut std::ffi::c_void = std::ptr::null_mut();
        let h_rc = unsafe { get_handle(0, &mut handle) };
        if h_rc != NVML_SUCCESS || handle.is_null() {
            log::warn!("nvml: get_handle failed rc={h_rc}");
            return None;
        }
        Some(NvmlApi {
            _module: module as usize,
            handle: handle as usize,
            get_name: unsafe { std::mem::transmute(get_name_ptr) },
            get_mem: unsafe { std::mem::transmute(get_mem_ptr) },
            get_util: get_util_ptr.map(|p| unsafe { std::mem::transmute(p) }),
            get_temp: get_temp_ptr.map(|p| unsafe { std::mem::transmute(p) }),
        })
    }

    fn sample_gpu() -> GpuReading {
        let state_mutex = NVML.get_or_init(|| Mutex::new(NvmlState::new()));
        let mut state = state_mutex.lock().unwrap_or_else(|e| e.into_inner());
        if state.api.is_none() {
            if let Some(failed_at) = state.failed_at {
                if failed_at.elapsed() < Duration::from_secs(NVML_RETRY_SECS) {
                    return GpuReading::default();
                }
            }
            match unsafe { load_nvml() } {
                Some(api) => {
                    state.api = Some(api);
                    state.failed_at = None;
                }
                None => {
                    state.failed_at = Some(Instant::now());
                    return GpuReading::default();
                }
            }
        }
        let Some(api) = state.api.as_ref() else {
            return GpuReading::default();
        };
        let handle = api.handle as *mut std::ffi::c_void;
        let mut out = GpuReading::default();

        let mut name_buf = [0u8; 96];
        if unsafe { (api.get_name)(handle, name_buf.as_mut_ptr().cast(), name_buf.len() as u32) }
            == NVML_SUCCESS
        {
            if let Ok(cstr) = CStr::from_bytes_until_nul(&name_buf) {
                if let Ok(s) = cstr.to_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        out.gpu_name = Some(trimmed.to_string());
                    }
                }
            }
        }

        let mut mem = NvmlMemory {
            total: 0,
            free: 0,
            used: 0,
        };
        let mem_rc = unsafe { (api.get_mem)(handle, &mut mem) };
        if mem_rc == NVML_SUCCESS && mem.total > 0 {
            let used = round2(mem.used as f64 / 1024.0 / 1024.0 / 1024.0);
            let total = round2(mem.total as f64 / 1024.0 / 1024.0 / 1024.0);
            out.gpu_vram_gb = Some(used);
            out.gpu_vram_used_gb = Some(used);
            out.gpu_vram_total_gb = Some(total);
        } else {
            log::warn!("nvml: get_mem failed rc={mem_rc} total={}", mem.total);
            state.api = None;
            state.failed_at = Some(Instant::now());
            return GpuReading::default();
        }

        if let Some(get_util) = api.get_util {
            let mut util = NvmlUtilization { gpu: 0, memory: 0 };
            let util_rc = unsafe { get_util(handle, &mut util) };
            if util_rc == NVML_SUCCESS {
                out.gpu_percent = Some(util.gpu.min(100) as f64);
            } else {
                static LOGGED_UTIL_ERR: AtomicBool = AtomicBool::new(false);
                if !LOGGED_UTIL_ERR.swap(true, Ordering::Relaxed) {
                    log::debug!("nvml: get_util unavailable (rc={util_rc})");
                }
            }
        }

        if let Some(get_temp) = api.get_temp {
            let mut temp: u32 = 0;
            let temp_rc = unsafe { get_temp(handle, NVML_TEMPERATURE_GPU, &mut temp) };
            if temp_rc == NVML_SUCCESS {
                out.gpu_temp_c = Some(temp as f64);
            } else {
                log::warn!("nvml: get_temp failed rc={temp_rc}");
            }
        }

        out
    }

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn round1(v: f64) -> f64 {
        (v * 10.0).round() / 10.0
    }

    fn round2(v: f64) -> f64 {
        (v * 100.0).round() / 100.0
    }

    fn sample_disk() -> (f64, f64, f64) {
        let root: Vec<u16> = "C:\\\0".encode_utf16().collect();
        let mut free_avail: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                root.as_ptr(),
                &mut free_avail,
                &mut total_bytes,
                &mut total_free,
            )
        } != 0;
        if !ok || total_bytes == 0 {
            return (0.0, 0.0, 0.0);
        }
        let used_bytes = total_bytes.saturating_sub(total_free);
        let total_gb = round2(total_bytes as f64 / 1024.0 / 1024.0 / 1024.0);
        let used_gb = round2(used_bytes as f64 / 1024.0 / 1024.0 / 1024.0);
        let percent = round1((used_bytes as f64 / total_bytes as f64) * 100.0);
        (percent, used_gb, total_gb)
    }

    pub fn sample() -> NativeTelemetry {
        let mut ft_idle = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut ft_kernel = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut ft_user = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let ok = unsafe { GetSystemTimes(&mut ft_idle, &mut ft_kernel, &mut ft_user) } != 0;
        let cpu_percent = if ok {
            let idle = filetime_to_u64(ft_idle);
            let kernel = filetime_to_u64(ft_kernel);
            let user = filetime_to_u64(ft_user);
            let mut prev = PREV.lock().unwrap_or_else(|e| e.into_inner());
            let pct = match *prev {
                Some((p_idle, p_kernel, p_user)) => {
                    let delta_idle = idle.saturating_sub(p_idle);
                    let delta_kernel = kernel.saturating_sub(p_kernel);
                    let delta_user = user.saturating_sub(p_user);
                    // On Windows, kernel time includes idle time.
                    let delta_total = delta_kernel.saturating_add(delta_user);
                    if delta_total == 0 {
                        0.0
                    } else {
                        ((1.0 - (delta_idle as f64 / delta_total as f64)) * 100.0).clamp(0.0, 100.0)
                    }
                }
                None => 0.0,
            };
            *prev = Some((idle, kernel, user));
            round1(pct)
        } else {
            0.0
        };

        let mut mem: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        mem.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        unsafe { GlobalMemoryStatusEx(&mut mem) };

        let ram_total_gb = round2(mem.ullTotalPhys as f64 / 1024.0 / 1024.0 / 1024.0);
        let ram_used_gb = round2(
            mem.ullTotalPhys.saturating_sub(mem.ullAvailPhys) as f64 / 1024.0 / 1024.0 / 1024.0,
        );
        let ram_percent = mem.dwMemoryLoad as f64;
        let (disk_percent, disk_used_gb, disk_total_gb) = sample_disk();
        let uptime_seconds = unsafe { GetTickCount64() } / 1000;

        let mut sys_info: SYSTEM_INFO = unsafe { std::mem::zeroed() };
        unsafe { GetSystemInfo(&mut sys_info) };
        let cpu_threads = sys_info.dwNumberOfProcessors;

        let gpu = sample_gpu();

        NativeTelemetry {
            cpu_percent,
            ram_percent,
            ram_used_gb,
            ram_total_gb,
            disk_percent,
            disk_used_gb,
            disk_total_gb,
            uptime_seconds,
            cpu_threads,
            gpu_percent: gpu.gpu_percent,
            gpu_name: gpu.gpu_name,
            gpu_vram_gb: gpu.gpu_vram_gb,
            gpu_vram_used_gb: gpu.gpu_vram_used_gb,
            gpu_vram_total_gb: gpu.gpu_vram_total_gb,
            gpu_temp_c: gpu.gpu_temp_c,
        }
    }
}

#[cfg(not(windows))]
mod native {
    use super::NativeTelemetry;

    pub fn sample() -> NativeTelemetry {
        NativeTelemetry {
            cpu_percent: 0.0,
            ram_percent: 0.0,
            ram_used_gb: 0.0,
            ram_total_gb: 0.0,
            disk_percent: 0.0,
            disk_used_gb: 0.0,
            disk_total_gb: 0.0,
            uptime_seconds: 0,
            cpu_threads: 0,
            gpu_percent: None,
            gpu_name: None,
            gpu_vram_gb: None,
            gpu_vram_used_gb: None,
            gpu_vram_total_gb: None,
            gpu_temp_c: None,
        }
    }
}

#[tauri::command]
pub fn get_native_telemetry() -> NativeTelemetry {
    native::sample()
}

pub fn start_emitter(app: &tauri::AppHandle) {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    thread::Builder::new()
        .name("aether-telemetry".to_string())
        .spawn(move || {
            let _ = native::sample();
            thread::sleep(Duration::from_millis(400));
            loop {
                let _ = handle.emit("aether:telemetry", native::sample());
                thread::sleep(Duration::from_millis(2000));
            }
        })
        .ok();
}
