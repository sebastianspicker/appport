//! Mock servers for tests give up instead of waiting for a request that never comes, so that a
//! missing request fails its test instead of blocking the whole run.

use std::{
    net::{TcpListener, TcpStream},
    thread,
    time::{Duration, Instant},
};

pub(crate) fn accept_before(listener: &TcpListener, deadline: Instant) -> Option<TcpStream> {
    listener
        .set_nonblocking(true)
        .expect("nonblocking listener");
    while Instant::now() < deadline {
        if let Ok((stream, _)) = listener.accept() {
            stream.set_nonblocking(false).expect("blocking stream");
            return Some(stream);
        }
        thread::sleep(Duration::from_millis(1));
    }
    None
}

pub(crate) fn accept(listener: &TcpListener) -> TcpStream {
    accept_before(listener, Instant::now() + Duration::from_secs(30))
        .expect("the expected request never arrived")
}
