use std::net::SocketAddr;
use std::path::PathBuf;

use clap::{Parser, Subcommand};
use tracing_subscriber::EnvFilter;

use stcode_backend::{
    config::AppConfig,
    db::{ensure_seeded, has_seed_content, init_pool},
    importer::{export_bundle, import_path},
    routes::build_router,
    AppState,
};

#[derive(Parser, Debug)]
#[command(name = "stcode-backend", about = "STCode Local Learning & Judge Platform")]
struct Cli {
    /// Override SQLite database path
    #[arg(long)]
    db: Option<PathBuf>,

    /// Override HTTP port (default 8080)
    #[arg(long)]
    port: Option<u16>,

    /// Skip automatic seeding from data/seed when starting on an empty database
    #[arg(long)]
    no_auto_seed: bool,

    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Start the HTTP API + SPA server (default)
    Serve,
    /// Initialize SQLite database and seed from data/seed if empty (or with --force)
    Seed {
        /// Override seed directory path
        #[arg(long)]
        path: Option<PathBuf>,
        /// Upsert seed data even if the database already contains records
        #[arg(long)]
        force: bool,
    },
    /// Import a standardized JSON file or directory recursively into SQLite
    Import {
        /// Path to a JSON file or directory containing JSON seed bundles
        path: PathBuf,
    },
    /// Export the entire SQLite database to a standardized JSON bundle
    Export {
        /// Output file path
        output: PathBuf,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info,sqlx=warn")),
        )
        .init();

    let cli = Cli::parse();
    let mut config = AppConfig::from_env();
    if let Some(db) = cli.db {
        config.db_path = db;
    }
    if let Some(port) = cli.port {
        config.port = port;
    }

    std::fs::create_dir_all(&config.sandbox_root)?;
    let pool = init_pool(&config.db_path).await?;

    let auto_seed_env = std::env::var("STCODE_AUTO_SEED")
        .map(|v| !matches!(v.trim().to_ascii_lowercase().as_str(), "0" | "false" | "no"))
        .unwrap_or(true);
    let auto_seed = !cli.no_auto_seed && auto_seed_env;

    match cli.command.unwrap_or(Commands::Serve) {
        Commands::Seed { path, force } => {
            let target_seed = path.unwrap_or_else(|| config.seed_dir.clone());
            match ensure_seeded(&pool, &target_seed, force).await? {
                Some(summary) => {
                    println!("{}", serde_json::to_string_pretty(&summary)?);
                }
                None => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&serde_json::json!({
                            "skipped": true,
                            "reason": "database already contains data (or seed path missing)"
                        }))?
                    );
                }
            }
        }
        Commands::Import { path } => {
            let summary = import_path(&pool, &path).await?;
            println!("{}", serde_json::to_string_pretty(&summary)?);
        }
        Commands::Export { output } => {
            let bundle = export_bundle(&pool).await?;
            if let Some(parent) = output.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent)?;
                }
            }
            std::fs::write(&output, serde_json::to_string_pretty(&bundle)?)?;
            println!("Exported database to {}", output.display());
        }
        Commands::Serve => {
            if auto_seed && !has_seed_content(&pool).await? {
                tracing::info!(
                    "Empty database detected at {}; auto-seeding from {} ...",
                    config.db_path.display(),
                    config.seed_dir.display()
                );
                if let Some(summary) = ensure_seeded(&pool, &config.seed_dir, false).await? {
                    tracing::info!(
                        "Auto-seed complete: {} courses, {} modules, {} lessons, {} sql_datasets, {} problems, {} test_cases, {} quiz_questions",
                        summary.courses_upserted,
                        summary.modules_upserted,
                        summary.lessons_upserted,
                        summary.sql_datasets_upserted,
                        summary.problems_upserted,
                        summary.test_cases_upserted,
                        summary.quiz_questions_upserted,
                    );
                }
            }
            let addr: SocketAddr = format!("{}:{}", config.host, config.port).parse()?;
            let state = AppState {
                pool,
                config: config.clone(),
            };
            let app = build_router(state);
            tracing::info!(
                "STCode Local backend listening on http://{} (db: {}, dist: {})",
                addr,
                config.db_path.display(),
                config.frontend_dist.display()
            );
            let listener = tokio::net::TcpListener::bind(addr).await?;
            axum::serve(listener, app).await?;
        }
    }

    Ok(())
}
