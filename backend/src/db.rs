use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;

use crate::config::ensure_parent_dir;
use crate::models::ImportSummary;

pub async fn init_pool(db_path: &Path) -> anyhow::Result<SqlitePool> {
    ensure_parent_dir(db_path)?;
    let url = format!("sqlite://{}", db_path.to_string_lossy().replace('\\', "/"));
    let options = SqliteConnectOptions::from_str(&url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(10));

    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

pub async fn init_memory_pool() -> anyhow::Result<SqlitePool> {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")?
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(10));

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations").run(&pool).await?;
    Ok(pool)
}

pub async fn has_seed_content(pool: &SqlitePool) -> anyhow::Result<bool> {
    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT
            (SELECT COUNT(*) FROM courses) +
            (SELECT COUNT(*) FROM sql_datasets) +
            (SELECT COUNT(*) FROM problems) +
            (SELECT COUNT(*) FROM quiz_questions)
        "#,
    )
    .fetch_one(pool)
    .await?;
    Ok(total > 0)
}

pub async fn ensure_seeded(
    pool: &SqlitePool,
    seed_dir: &Path,
    force: bool,
) -> anyhow::Result<Option<ImportSummary>> {
    if !force && has_seed_content(pool).await? {
        return Ok(None);
    }
    if !seed_dir.exists() {
        tracing::warn!(
            "Database is empty and seed directory does not exist: {}",
            seed_dir.display()
        );
        return Ok(None);
    }
    let summary = crate::importer::import_path(pool, seed_dir).await?;
    Ok(Some(summary))
}
