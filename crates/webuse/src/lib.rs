//! Tokio crawler runtime for declarative Webuse projects.
pub mod config;
pub mod dedupe;
pub mod engine;
pub mod execution;
pub mod extract;
mod item_dedupe;
pub mod logging;
pub mod model;
pub mod pipeline;
pub mod policy;
pub mod state;
pub mod transport;
mod urls;

pub use config::{Project, SpiderConfig};
pub use engine::{Crawler, Event, Observer};
pub use model::{CrawlResult, Request, RequestOptions, Response};
pub use pipeline::Pipeline;
pub use transport::{HyperTransport, Transport};
