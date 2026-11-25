pub mod config;
pub mod db;
pub mod error;
pub mod importer;
pub mod judge;
pub mod models;
pub mod routes;

use sqlx::SqlitePool;

use crate::config::AppConfig;

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: AppConfig,
}
