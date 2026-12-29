//! Native Windows Job Object & Process Memory/CPU telemetry for strict OJ judging.
//! Zero external crates required: uses kernel32 Win32 APIs directly on Windows,
//! with safe no-op fallbacks on non-Windows targets.

#[derive(Debug, Clone, Copy, Default)]
pub struct ProcessMemoryStats {
    pub working_set_kb: i64,
    pub peak_working_set_kb: i64,
    pub private_kb: i64,
    pub peak_pagefile_kb: i64,
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};

    use super::ProcessMemoryStats;

    type Handle = *mut c_void;
    type Bool = i32;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_PROCESS_MEMORY: u32 = 0x0000_0100;
    const JOB_OBJECT_LIMIT_JOB_MEMORY: u32 = 0x0000_0200;
    const JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION: u32 = 0x0000_0400;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const PROCESS_SET_QUOTA: u32 = 0x0100;
    const PROCESS_TERMINATE: u32 = 0x0001;
    const SEM_FAILCRITICALERRORS: u32 = 0x0001;
    const SEM_NOGPFAULTERRORBOX: u32 = 0x0002;
    const SEM_NOOPENFILEERRORBOX: u32 = 0x8000;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct ProcessMemoryCountersEx {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct FileTime {
        low_date_time: u32,
        high_date_time: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *const c_void, lp_name: *const u16) -> Handle;
        fn SetInformationJobObject(
            h_job: Handle,
            job_object_information_class: u32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> Bool;
        fn QueryInformationJobObject(
            h_job: Handle,
            job_object_information_class: u32,
            lp_job_object_information: *mut c_void,
            cb_job_object_information_length: u32,
            lp_return_length: *mut u32,
        ) -> Bool;
        fn AssignProcessToJobObject(h_job: Handle, h_process: Handle) -> Bool;
        fn TerminateJobObject(h_job: Handle, u_exit_code: u32) -> Bool;
        fn OpenProcess(
            dw_desired_access: u32,
            b_inherit_handle: Bool,
            dw_process_id: u32,
        ) -> Handle;
        fn CloseHandle(h_object: Handle) -> Bool;
        fn K32GetProcessMemoryInfo(
            process: Handle,
            ppsmem_counters: *mut ProcessMemoryCountersEx,
            cb: u32,
        ) -> Bool;
        fn GetProcessTimes(
            h_process: Handle,
            lp_creation_time: *mut FileTime,
            lp_exit_time: *mut FileTime,
            lp_kernel_time: *mut FileTime,
            lp_user_time: *mut FileTime,
        ) -> Bool;
        fn SetErrorMode(u_mode: u32) -> u32;
    }

    static SUPPRESS_DIALOGS_ONCE: std::sync::Once = std::sync::Once::new();

    /// Ensure Windows Error Reporting (WerFault.exe) does not freeze crashed child
    /// processes (e.g. C/C++ abort(), std::bad_alloc, segfaults, Rust OOM) for 5+ seconds.
    /// Child processes inherit this error mode at CreateProcess time.
    pub fn suppress_crash_dialogs() {
        SUPPRESS_DIALOGS_ONCE.call_once(|| unsafe {
            let flags = SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX;
            let prev = SetErrorMode(flags);
            SetErrorMode(prev | flags);
        });
    }

    /// Owned Win32 Job Object that kills all assigned processes on drop or explicit terminate.
    pub struct WinJobObject {
        handle: Handle,
    }

    unsafe impl Send for WinJobObject {}
    unsafe impl Sync for WinJobObject {}

    impl WinJobObject {
        /// Create a Job Object with optional hard commit memory limit (bytes).
        pub fn new(hard_memory_limit_bytes: Option<usize>) -> Option<Self> {
            suppress_crash_dialogs();
            let handle = unsafe { CreateJobObjectW(null(), null()) };
            if handle.is_null() {
                return None;
            }
            let mut info: JobObjectExtendedLimitInformation = unsafe { zeroed() };
            let mut flags =
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
            if let Some(bytes) = hard_memory_limit_bytes {
                flags |= JOB_OBJECT_LIMIT_PROCESS_MEMORY | JOB_OBJECT_LIMIT_JOB_MEMORY;
                info.process_memory_limit = bytes;
                info.job_memory_limit = bytes;
            }
            info.basic_limit_information.limit_flags = flags;

            let ok = unsafe {
                SetInformationJobObject(
                    handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&info as *const JobObjectExtendedLimitInformation).cast(),
                    size_of::<JobObjectExtendedLimitInformation>() as u32,
                )
            };
            if ok == 0 {
                unsafe {
                    CloseHandle(handle);
                }
                return None;
            }
            Some(Self { handle })
        }

        /// Assign a running child process (by PID) to this Job Object.
        pub fn assign_pid(&self, pid: u32) -> bool {
            let proc_handle = unsafe {
                OpenProcess(
                    PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
                    0,
                    pid,
                )
            };
            if proc_handle.is_null() {
                return false;
            }
            let ok = unsafe { AssignProcessToJobObject(self.handle, proc_handle) };
            unsafe {
                CloseHandle(proc_handle);
            }
            ok != 0
        }

        /// Peak committed memory used across the job in KiB.
        pub fn peak_job_memory_kb(&self) -> Option<i64> {
            let mut info: JobObjectExtendedLimitInformation = unsafe { zeroed() };
            let mut ret_len: u32 = 0;
            let ok = unsafe {
                QueryInformationJobObject(
                    self.handle,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&mut info as *mut JobObjectExtendedLimitInformation).cast(),
                    size_of::<JobObjectExtendedLimitInformation>() as u32,
                    &mut ret_len,
                )
            };
            if ok == 0 {
                return None;
            }
            let peak_bytes = info.peak_job_memory_used.max(info.peak_process_memory_used);
            Some((peak_bytes / 1024) as i64)
        }

        pub fn terminate(&self) {
            unsafe {
                TerminateJobObject(self.handle, 1);
            }
        }
    }

    impl Drop for WinJobObject {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    TerminateJobObject(self.handle, 1);
                    CloseHandle(self.handle);
                }
                self.handle = null_mut();
            }
        }
    }

    /// Owned read-only process handle for safe cross-task memory/CPU queries.
    pub struct ProcessProbe {
        handle: Handle,
    }

    unsafe impl Send for ProcessProbe {}
    unsafe impl Sync for ProcessProbe {}

    impl ProcessProbe {
        pub fn open(pid: u32) -> Option<Self> {
            let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if handle.is_null() {
                return None;
            }
            Some(Self { handle })
        }

        pub fn memory_stats(&self) -> Option<ProcessMemoryStats> {
            let mut pmc: ProcessMemoryCountersEx = unsafe { zeroed() };
            pmc.cb = size_of::<ProcessMemoryCountersEx>() as u32;
            let ok = unsafe {
                K32GetProcessMemoryInfo(
                    self.handle,
                    &mut pmc,
                    size_of::<ProcessMemoryCountersEx>() as u32,
                )
            };
            if ok == 0 {
                return None;
            }
            Some(ProcessMemoryStats {
                working_set_kb: (pmc.working_set_size / 1024) as i64,
                peak_working_set_kb: (pmc.peak_working_set_size / 1024) as i64,
                private_kb: (pmc.private_usage / 1024) as i64,
                peak_pagefile_kb: (pmc.peak_pagefile_usage / 1024) as i64,
            })
        }

        #[allow(dead_code)]
        pub fn cpu_time_ms(&self) -> Option<i64> {
            let mut ct: FileTime = unsafe { zeroed() };
            let mut et: FileTime = unsafe { zeroed() };
            let mut kt: FileTime = unsafe { zeroed() };
            let mut ut: FileTime = unsafe { zeroed() };
            let ok = unsafe { GetProcessTimes(self.handle, &mut ct, &mut et, &mut kt, &mut ut) };
            if ok == 0 {
                return None;
            }
            let ft_to_u64 = |f: FileTime| ((f.high_date_time as u64) << 32) | (f.low_date_time as u64);
            let total_100ns = ft_to_u64(kt).saturating_add(ft_to_u64(ut));
            Some((total_100ns / 10_000) as i64)
        }
    }

    impl Drop for ProcessProbe {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    CloseHandle(self.handle);
                }
                self.handle = null_mut();
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn win64_struct_sizes_match_abi() {
            #[cfg(target_pointer_width = "64")]
            {
                assert_eq!(size_of::<JobObjectBasicLimitInformation>(), 64);
                assert_eq!(size_of::<IoCounters>(), 48);
                assert_eq!(size_of::<JobObjectExtendedLimitInformation>(), 144);
                assert_eq!(size_of::<ProcessMemoryCountersEx>(), 80);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::ProcessMemoryStats;

    pub fn suppress_crash_dialogs() {}

    pub struct WinJobObject;
    impl WinJobObject {
        pub fn new(_hard_memory_limit_bytes: Option<usize>) -> Option<Self> {
            None
        }
        pub fn assign_pid(&self, _pid: u32) -> bool {
            false
        }
        pub fn peak_job_memory_kb(&self) -> Option<i64> {
            None
        }
        pub fn terminate(&self) {}
    }

    pub struct ProcessProbe;
    impl ProcessProbe {
        pub fn open(_pid: u32) -> Option<Self> {
            None
        }
        pub fn memory_stats(&self) -> Option<ProcessMemoryStats> {
            None
        }
        #[allow(dead_code)]
        pub fn cpu_time_ms(&self) -> Option<i64> {
            None
        }
    }
}

pub use imp::{suppress_crash_dialogs, ProcessProbe, WinJobObject};
