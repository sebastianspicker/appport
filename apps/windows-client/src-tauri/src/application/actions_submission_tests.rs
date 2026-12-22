//! Journal classification of a single deployment POST outcome by typed error kind.

use super::ActionService;
use crate::{
    application::{
        action_test_support::{journal_environment, JournalSandbox},
        catalog::CatalogService,
        test_support::run,
    },
    domain::action::{DeploymentResponse, Intent, Reservation, State},
    error::{Error, ErrorKind},
    infrastructure::{
        journal::ActionJournal,
        relution::{RelutionClient, RelutionConfig},
        test_listener::accept_before,
    },
};
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

enum Reply {
    Status(u16, &'static str),
    Stall,
}

impl Reply {
    /// Only the stalled reply may run into the timeout; a slow test machine must not.
    fn client_timeout(&self) -> Duration {
        match self {
            Self::Status(..) => Duration::from_secs(30),
            Self::Stall => Duration::from_secs(1),
        }
    }
}

fn client(base: url::Url, timeout: Duration) -> Arc<RelutionClient> {
    Arc::new(
        RelutionClient::with_timeout(
            RelutionConfig {
                base,
                organization_uuid: "tenant".into(),
                native_app_uuid: "native".into(),
                writes_enabled: true,
            },
            None,
            timeout,
        )
        .expect("client"),
    )
}

fn service(client: &Arc<RelutionClient>) -> ActionService {
    ActionService::new(
        Arc::clone(client),
        Arc::new(CatalogService::new(Arc::clone(client))),
    )
}

fn reserve(id: &str, app: &str) {
    run(ActionJournal::new().reserve(Reservation {
        id,
        tenant: "tenant",
        device: "device",
        app,
        version: "version",
        package: None,
        intent: Intent::Install,
        baseline: "",
    }))
    .expect("reserve before deployment");
}

fn saved(id: &str) -> (State, Option<String>) {
    let action = run(ActionJournal::new().action(id))
        .expect("journal read")
        .expect("saved action");
    (action.state, action.error_code)
}

/// Serves one connection, then counts any further connection attempts for a grace period.
fn single_post_server(reply: Reply) -> (url::Url, thread::JoinHandle<usize>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let address = listener.local_addr().expect("mock address");
    let handle = thread::spawn(move || {
        let Some(mut stream) = accept_before(&listener, Instant::now() + Duration::from_secs(30))
        else {
            return 0;
        };
        let mut request = [0_u8; 16 * 1024];
        let bytes = stream.read(&mut request).expect("read deployment request");
        assert!(std::str::from_utf8(&request[..bytes])
            .expect("HTTP text")
            .starts_with("POST /api/management/v1/content/apps/app/versions/version/deployments"));
        match reply {
            Reply::Status(status, body) => write!(
                stream,
                "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .expect("write deployment response"),
            // The client closes the connection when its timeout expires.
            Reply::Stall => {
                let _ = stream.read(&mut request);
            }
        }
        drop(stream);
        let grace_period = Instant::now() + Duration::from_millis(300);
        let mut connections = 1;
        while accept_before(&listener, grace_period).is_some() {
            connections += 1;
        }
        connections
    });
    (
        url::Url::parse(&format!("http://{address}/")).expect("mock URL"),
        handle,
    )
}

#[test]
fn only_refusals_before_processing_reject_a_submission() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    let client = client(
        url::Url::parse("http://127.0.0.1:9/").expect("unused URL"),
        Duration::from_secs(1),
    );
    let service = service(&client);
    for (index, kind) in ErrorKind::ALL.into_iter().enumerate() {
        let id = format!("action-{index}");
        reserve(&id, &format!("app-{index}"));
        let error = Error::new(kind, "sample detail");
        let result = run(service.record_submission(&id, Err(error.clone())));
        match kind {
            ErrorKind::SessionExpired | ErrorKind::Authorization | ErrorKind::DeviceMatchFailed => {
                assert_eq!(result, Err(error), "{kind:?}");
                assert_eq!(
                    saved(&id),
                    (State::Failed, Some("SUBMISSION_REJECTED".into())),
                    "{kind:?}"
                );
            }
            _ => {
                assert_eq!(result, Ok(()), "{kind:?}");
                assert_eq!(
                    saved(&id),
                    (State::Unknown, Some("SUBMISSION_UNCERTAIN".into())),
                    "{kind:?}"
                );
            }
        }
    }
}

#[test]
fn a_single_failed_deployment_post_is_classified_by_kind_and_never_retried() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    let cases = [
        (Reply::Stall, ErrorKind::Offline, State::Unknown),
        (Reply::Status(503, "{}"), ErrorKind::Server, State::Unknown),
        (
            Reply::Status(200, "not json"),
            ErrorKind::Server,
            State::Unknown,
        ),
        (
            Reply::Status(403, "{}"),
            ErrorKind::Authorization,
            State::Failed,
        ),
        (
            Reply::Status(401, "{}"),
            ErrorKind::SessionExpired,
            State::Failed,
        ),
    ];
    for (index, (reply, kind, state)) in cases.into_iter().enumerate() {
        let timeout = reply.client_timeout();
        let (base, server) = single_post_server(reply);
        let client = client(base, timeout);
        let service = service(&client);
        let id = format!("action-{index}");
        reserve(&id, &format!("app-{index}"));

        let response = run(client.deploy("token", "app", "version", "device"));
        assert_eq!(
            response.as_ref().map_err(Error::kind).err(),
            Some(kind),
            "{kind:?}"
        );
        let result = run(service.record_submission(&id, response));

        assert_eq!(server.join().expect("mock server"), 1, "{kind:?}");
        assert_eq!(result.is_err(), state == State::Failed, "{kind:?}");
        assert_eq!(saved(&id).0, state, "{kind:?}");
    }
}

/// Makes every journal update that matches the condition fail, as a full disk would.
fn fail_updates_when(condition: &str) {
    let path = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("sandbox"))
        .join("Relution")
        .join("Appport")
        .join("actions.sqlite3");
    rusqlite::Connection::open(path)
        .expect("journal file")
        .execute_batch(&format!(
            "CREATE TRIGGER fail_update BEFORE UPDATE ON actions WHEN {condition}
             BEGIN SELECT RAISE(ABORT, 'injected'); END"
        ))
        .expect("trigger");
}

fn offline_service() -> ActionService {
    service(&client(
        url::Url::parse("http://127.0.0.1:9/").expect("unused URL"),
        Duration::from_secs(1),
    ))
}

#[test]
fn a_journal_write_failure_after_an_accepted_post_is_reported_as_unknown() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    let service = offline_service();
    reserve("action", "app");
    fail_updates_when("NEW.state='queued'");
    run(service.settle_submission("action", Ok(DeploymentResponse::Accepted)))
        .expect("the saved unknown action is the result");
    assert_eq!(
        saved("action"),
        (State::Unknown, Some("SUBMISSION_UNCERTAIN".into()))
    );
}

#[test]
fn a_submission_that_cannot_be_saved_at_all_is_an_error() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    let service = offline_service();
    reserve("action", "app");
    fail_updates_when("1");
    assert!(run(service.settle_submission("action", Ok(DeploymentResponse::Accepted))).is_err());
    assert_eq!(saved("action").0, State::Reserved);
}

#[test]
fn a_recorded_refusal_stays_an_error() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    let service = offline_service();
    reserve("action", "app");
    let refusal = Error::authorization("refused");
    let result = run(service.settle_submission("action", Err(refusal.clone())));
    assert_eq!(result.unwrap_err(), refusal);
    assert_eq!(saved("action").0, State::Failed);
}
