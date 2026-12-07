use std::path::{Path, PathBuf};

use anyhow::{Result, ensure};

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

pub fn validate_id(value: &str) -> Result<()> {
    ensure!(
        !value.is_empty()
            && value
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'),
        "Invalid execution ID"
    );
    Ok(())
}

pub fn execution_id(fallback: &str) -> Result<String> {
    let value = std::env::var("WEBUSE_EXECUTION_ID")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback.into());
    validate_id(&value)?;
    Ok(value)
}

pub fn output_path(path: &Path, execution_id: &str) -> PathBuf {
    path.to_string_lossy()
        .replace("{execution_id}", execution_id)
        .into()
}
