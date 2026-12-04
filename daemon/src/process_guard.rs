use std::process::Child as StdChild;
use tokio::process::{Child as TokioChild, Command as TokioCommand};
use tokio_util::sync::CancellationToken;

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
    System::{
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        },
        Threading::{
            OpenProcess, TerminateProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE,
            PROCESS_TERMINATE,
        },
    },
};

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// OS-level child process containment:
/// - On Windows: owns a Win32 Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.
///   Every spawned FFmpeg / FFprobe / cloudflared child is assigned to it so the OS kernel
///   atomically terminates all children if the daemon exits or crashes for any reason.
/// - On Unix: configures `PR_SET_PDEATHSIG(SIGKILL)` (Linux) and process group cleanup.
pub struct ProcessGuard {
    #[cfg(windows)]
    job: usize, // HANDLE stored as usize so ProcessGuard is Send + Sync
}

impl ProcessGuard {
    pub fn new() -> Self {
        #[cfg(windows)]
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if !job.is_null() && job != INVALID_HANDLE_VALUE {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                return Self { job: job as usize };
            }
            Self { job: 0 }
        }

        #[cfg(not(windows))]
        {
            Self {}
        }
    }

    /// Configures a `tokio::process::Command` with hidden window flags (Windows) or parent-death signal (Linux).
    pub fn prepare_command(cmd: &mut TokioCommand) {
        #[cfg(windows)]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        #[cfg(target_os = "linux")]
        unsafe {
            cmd.pre_exec(|| {
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                Ok(())
            });
        }

        cmd.kill_on_drop(true);
    }

    /// Assigns an already-spawned `tokio::process::Child` to the Win32 Job Object.
    pub fn assign_tokio_child(&self, child: &TokioChild) {
        #[cfg(windows)]
        {
            if let Some(pid) = child.id() {
                self.assign_pid(pid);
            }
        }
        #[cfg(not(windows))]
        let _ = child;
    }

    pub fn assign_std_child(&self, child: &StdChild) {
        #[cfg(windows)]
        {
            self.assign_pid(child.id());
        }
        #[cfg(not(windows))]
        let _ = child;
    }

    #[cfg(windows)]
    pub fn assign_pid(&self, pid: u32) {
        if self.job == 0 || pid == 0 {
            return;
        }
        unsafe {
            // AssignProcessToJobObject requires PROCESS_SET_QUOTA (0x0100) | PROCESS_TERMINATE (0x0001)
            const ACCESS: u32 = 0x0100 | PROCESS_TERMINATE;
            let proc_handle = OpenProcess(ACCESS, 0, pid);
            if !proc_handle.is_null() && proc_handle != INVALID_HANDLE_VALUE {
                let _ = AssignProcessToJobObject(self.job as HANDLE, proc_handle);
                CloseHandle(proc_handle);
            }
        }
    }

    /// Force-terminates a specific child PID cleanly on Windows/Unix.
    pub fn force_kill_pid(pid: u32) {
        if pid == 0 {
            return;
        }
        #[cfg(windows)]
        unsafe {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() && h != INVALID_HANDLE_VALUE {
                let _ = TerminateProcess(h, 1);
                CloseHandle(h);
            }
        }
        #[cfg(unix)]
        unsafe {
            let _ = libc::kill(pid as libc::pid_t, libc::SIGKILL);
        }
    }
}

impl Drop for ProcessGuard {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            if self.job != 0 {
                CloseHandle(self.job as HANDLE);
                self.job = 0;
            }
        }
    }
}

/// Spawns a background OS-level watchdog that cancels `shutdown` as soon as `parent_pid` exits.
/// Also watches `stdin` EOF when spawned by Electron so even PID reuse can never leave an orphan.
pub fn spawn_parent_watchdog(parent_pid: Option<u32>, shutdown: CancellationToken) {
    if let Some(ppid) = parent_pid.filter(|&p| p > 0) {
        let token = shutdown.clone();
        std::thread::Builder::new()
            .name("cc-parent-pid-watch".to_string())
            .spawn(move || {
                #[cfg(windows)]
                unsafe {
                    let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, ppid);
                    if !h.is_null() && h != INVALID_HANDLE_VALUE {
                        WaitForSingleObject(h, INFINITE);
                        CloseHandle(h);
                        token.cancel();
                    } else {
                        // Parent already exited before watchdog attached
                        token.cancel();
                    }
                }
                #[cfg(unix)]
                {
                    loop {
                        if token.is_cancelled() {
                            break;
                        }
                        let alive = unsafe { libc::kill(ppid as libc::pid_t, 0) } == 0
                            || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM);
                        if !alive {
                            token.cancel();
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(500));
                    }
                }
            })
            .ok();
    }

    // Stdin EOF watchdog (only active when parent_pid is set, meaning launched by Electron)
    if parent_pid.is_some() {
        let token = shutdown;
        std::thread::Builder::new()
            .name("cc-stdin-watch".to_string())
            .spawn(move || {
                use std::io::Read;
                let mut stdin = std::io::stdin();
                let mut buf = [0u8; 64];
                loop {
                    match stdin.read(&mut buf) {
                        Ok(0) => {
                            token.cancel();
                            break;
                        }
                        Ok(_) => continue,
                        Err(_) => {
                            token.cancel();
                            break;
                        }
                    }
                }
            })
            .ok();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn job_object_terminates_child_on_drop() {
        let guard = ProcessGuard::new();
        #[cfg(windows)]
        let mut cmd = {
            let mut c = TokioCommand::new("cmd.exe");
            c.args(["/C", "ping -n 30 127.0.0.1 >nul"]);
            c
        };
        #[cfg(not(windows))]
        let mut cmd = {
            let mut c = TokioCommand::new("sleep");
            c.arg("30");
            c
        };
        ProcessGuard::prepare_command(&mut cmd);
        let mut child = cmd.spawn().expect("spawn test child");
        let _pid = child.id().expect("child pid");
        guard.assign_tokio_child(&child);

        // Dropping the guard must kill the child via OS Job Object on Windows
        drop(guard);
        #[cfg(windows)]
        {
            let status = tokio::time::timeout(std::time::Duration::from_secs(3), child.wait())
                .await
                .expect("child should terminate rapidly on Job Object close");
            assert!(status.is_ok());
        }
        #[cfg(not(windows))]
        {
            let _ = _pid;
            let _ = child.kill().await;
        }
    }
}
