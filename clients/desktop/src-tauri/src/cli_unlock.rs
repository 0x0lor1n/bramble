//! `--unlock-password-file <path>`: unlock the active vault from a file, at launch or forwarded to
//! a running copy. Parked here as in `otpauth`; the window unlocks through its own unlock form path.

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, WebviewWindow};
use zeroize::Zeroizing;

use crate::lifetime;

pub const FLAG: &str = "--unlock-password-file";

/// Tells the vault window a password is waiting. Carries nothing.
pub const WAITING_EVENT: &str = "cli-unlock";

static PARKED: Mutex<Option<Zeroizing<String>>> = Mutex::new(None);

/// The file named by `--unlock-password-file <path>` or `--unlock-password-file=<path>`.
pub fn password_file<I, S>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    let mut args = args.into_iter().map(Into::into);
    while let Some(arg) = args.next() {
        if arg == FLAG {
            return args.next().map(PathBuf::from);
        }
        if let Some(path) = arg
            .to_str()
            .and_then(|a| a.strip_prefix(FLAG)?.strip_prefix('='))
        {
            return Some(PathBuf::from(path));
        }
    }
    None
}

/// Read the password the args name and park it. Returns whether one was parked.
pub fn park_from_args<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: Into<OsString>,
{
    let Some(path) = password_file(args) else {
        return false;
    };
    let read = std::fs::read_to_string(&path).map(Zeroizing::new);
    match read {
        Ok(text) => {
            // One trailing newline is the file's, not the password's: `echo` and editors add it.
            let password = text.strip_suffix('\n').unwrap_or(&text);
            let password = password.strip_suffix('\r').unwrap_or(password);
            *PARKED.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(Zeroizing::new(password.to_owned()));
            log::info!("cli unlock: password read from {}", path.display());
            true
        }
        Err(e) => {
            log::error!("cli unlock: cannot read {}: {e}", path.display());
            false
        }
    }
}

/// A second launch with the flag: park the password and tell the vault window.
pub fn forwarded(app: &AppHandle, args: &[String]) -> bool {
    if !park_from_args(args) {
        return password_file(args).is_some();
    }
    let _ = app.emit_to(lifetime::MAIN, WAITING_EVENT, ());
    true
}

fn take() -> Option<Zeroizing<String>> {
    PARKED.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// The parked password, once, to the vault window only.
#[tauri::command]
pub fn cli_unlock_take(window: WebviewWindow) -> Option<String> {
    if window.label() != lifetime::MAIN {
        return None;
    }
    take().map(|p| p.as_str().to_owned())
}

/// The window's outcome, so the log says whether the unlock took.
#[tauri::command]
pub fn cli_unlock_result(unlocked: bool, reason: Option<String>) {
    if unlocked {
        log::info!("cli unlock: unlocked");
    } else {
        log::error!(
            "cli unlock: refused: {}",
            reason.as_deref().unwrap_or("unknown")
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_path_in_both_spellings() {
        assert_eq!(
            password_file(["bramble", "--hidden", FLAG, "/run/pw"]),
            Some(PathBuf::from("/run/pw"))
        );
        assert_eq!(
            password_file(["bramble", "--unlock-password-file=/run/pw"]),
            Some(PathBuf::from("/run/pw"))
        );
        assert_eq!(password_file(["bramble", FLAG]), None);
        assert_eq!(password_file(["bramble", "--hidden"]), None);
        assert_eq!(
            password_file(["bramble", "--unlock-password-filex=/a"]),
            None
        );
    }

    // One test, because PARKED is process-wide and the test runner is multi-threaded.
    #[test]
    fn parks_the_file_without_its_newline_and_hands_it_over_once() {
        let dir = std::env::temp_dir().join(format!("bramble-cli-unlock-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pw");

        std::fs::write(&file, "correct horse \n\n").unwrap();
        assert!(park_from_args([FLAG.into(), file.clone().into_os_string()]));
        assert_eq!(
            take().as_deref().map(String::as_str),
            Some("correct horse \n")
        );
        assert!(take().is_none());

        std::fs::write(&file, "pw\r\n").unwrap();
        assert!(park_from_args([FLAG.into(), file.clone().into_os_string()]));
        assert_eq!(take().as_deref().map(String::as_str), Some("pw"));

        assert!(!park_from_args([
            FLAG.into(),
            dir.join("missing").into_os_string()
        ]));
        assert!(take().is_none());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
