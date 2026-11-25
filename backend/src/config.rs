use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub workspace_root: PathBuf,
    pub db_path: PathBuf,
    pub seed_dir: PathBuf,
    pub sandbox_root: PathBuf,
    pub mariadb_dir: PathBuf,
    pub mariadb_host: String,
    pub mariadb_port: u16,
    pub mssql_server: String,
    pub mssql_db: String,
    pub frontend_dist: PathBuf,
    pub host: String,
    pub port: u16,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let workspace_root = std::env::var("STCODE_ROOT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| detect_workspace_root());

        let db_path = std::env::var("STCODE_DB")
            .map(PathBuf::from)
            .unwrap_or_else(|_| workspace_root.join("data").join("stcode.db"));

        let seed_dir = std::env::var("STCODE_SEED_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| workspace_root.join("data").join("seed"));

        let sandbox_root = workspace_root.join("runtime").join("sandbox_tmp");
        let mariadb_dir = workspace_root.join("runtime").join("mariadb");
        let frontend_dist = workspace_root.join("frontend").join("dist");

        let mariadb_host =
            std::env::var("STCODE_MARIADB_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let mariadb_port = std::env::var("STCODE_MARIADB_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(3307);

        let mssql_server =
            std::env::var("STCODE_MSSQL_SERVER").unwrap_or_else(|_| "localhost".to_string());
        let mssql_db =
            std::env::var("STCODE_MSSQL_DB").unwrap_or_else(|_| "stcode_sandbox".to_string());

        let host = std::env::var("STCODE_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let port = std::env::var("STCODE_PORT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(8080);

        Self {
            workspace_root,
            db_path,
            seed_dir,
            sandbox_root,
            mariadb_dir,
            mariadb_host,
            mariadb_port,
            mssql_server,
            mssql_db,
            frontend_dist,
            host,
            port,
        }
    }

    pub fn mariadb_client_exe(&self) -> PathBuf {
        let candidate = self.mariadb_dir.join("bin").join("mariadb.exe");
        if candidate.exists() {
            return candidate;
        }
        let legacy = self.mariadb_dir.join("bin").join("mysql.exe");
        if legacy.exists() {
            return legacy;
        }
        PathBuf::from("mariadb")
    }
}

fn detect_workspace_root() -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    if cwd.join("backend").join("Cargo.toml").exists() {
        return cwd;
    }
    if cwd.join("Cargo.toml").exists() {
        if let Some(parent) = cwd.parent() {
            if parent.join("backend").join("Cargo.toml").exists() {
                return parent.to_path_buf();
            }
        }
    }
    // Check relative to executable path (e.g. backend/target/debug/stcode-backend.exe)
    if let Ok(exe) = std::env::current_exe() {
        for ancestor in exe.ancestors() {
            if ancestor.join("backend").join("Cargo.toml").exists() {
                return ancestor.to_path_buf();
            }
        }
    }
    cwd
}

pub fn ensure_parent_dir(path: &Path) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    Ok(())
}
