//! Concrete Relution and Windows adapters.

pub(crate) mod journal;
pub(crate) mod local;
pub(crate) mod logging;
pub(crate) mod relution;
#[cfg(test)]
pub(crate) mod test_listener;
pub(crate) mod windows;
