//! Native Windows CPU, RAM, uptime, and logical-core telemetry.
//!
//! Replaces the base `psutil` sampling loop for the Full Bar / Notch pill
//! directly inside the Tauri host (zero Python WS traffic for live stats).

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
    pub uptime_seconds: u64,
    pub cpu_threads: u32,
}

#[cfg(windows)]
mod native {
    use super::NativeTelemetry;
    use std::sync::Mutex;
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::SystemInformation::{
        GetSystemInfo, GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX, SYSTEM_INFO,
    };
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    static PREV: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn round1(v: f64) -> f64 {
        (v * 10.0).round() / 10.0
    }

    fn round2(v: f64) -> f64 {
        (v * 100.0).round() / 100.0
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
        let uptime_seconds = unsafe { GetTickCount64() } / 1000;

        let mut sys_info: SYSTEM_INFO = unsafe { std::mem::zeroed() };
        unsafe { GetSystemInfo(&mut sys_info) };
        let cpu_threads = sys_info.dwNumberOfProcessors;

        NativeTelemetry {
            cpu_percent,
            ram_percent,
            ram_used_gb,
            ram_total_gb,
            uptime_seconds,
            cpu_threads,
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
            uptime_seconds: 0,
            cpu_threads: 0,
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
