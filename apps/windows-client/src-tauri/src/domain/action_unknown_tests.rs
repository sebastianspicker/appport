use super::tests::ALL_STATES;
use super::{
    remote_actions_block, request_trace, unknown_release_due, Action, Intent, RemoteAction,
    RemoteActionDetails, RequestTrace, State, Transition, UNKNOWN_RELEASE_AFTER_SECONDS,
};

fn unknown_action(updated_at: i64) -> Action {
    Action {
        id: "action-1".into(),
        device_id: "device".into(),
        app_id: "app-1".into(),
        version_id: "ver-1".into(),
        package_id: Some("Pkg.Id".into()),
        intent: Intent::Install,
        baseline: String::new(),
        correlation: Some("remote-1".into()),
        state: State::Unknown,
        error_code: Some("SUBMISSION_UNCERTAIN".into()),
        error_message: None,
        created_at: 1,
        updated_at,
    }
}

fn remote(id: &str, state: &str, details: Option<RemoteActionDetails>) -> RemoteAction {
    RemoteAction {
        id: id.into(),
        state: state.into(),
        details,
    }
}

fn target_details() -> Option<RemoteActionDetails> {
    Some(RemoteActionDetails {
        app_id: Some("APP-1".into()),
        version_id: Some("ver-1".into()),
        package_id: Some("Pkg.Id".into()),
    })
}

fn blocks(actions: &[RemoteAction]) -> bool {
    remote_actions_block(actions, "app-1", "ver-1", Some("Pkg.Id"))
}

/// The trace of an `unknown` action with this correlation, submitted after action `old`.
fn trace(correlation: Option<&str>, actions: &[RemoteAction]) -> RequestTrace {
    let action = Action {
        baseline: "older,old".into(),
        correlation: correlation.map(str::to_owned),
        ..unknown_action(1)
    };
    request_trace(&action, actions)
}

#[test]
fn unknown_release_moves_only_unknown_to_failed_with_an_explicit_code() {
    let release = Transition::UnknownReleased;
    assert_eq!(release.target(), State::Failed);
    assert_eq!(
        release.detail(),
        (
            None,
            Some("UNKNOWN_RELEASED"),
            Some(
                "Relution shows no active request for this application. You can request it again."
            )
        )
    );
    for state in ALL_STATES {
        assert_eq!(release.allowed_from(state), state == State::Unknown);
    }
}

#[test]
fn inventory_confirmation_is_allowed_from_verifying_and_unknown_only() {
    let allowed: Vec<_> = ALL_STATES
        .into_iter()
        .filter(|state| Transition::InventoryConfirmed.allowed_from(*state))
        .collect();
    assert_eq!(allowed, [State::Verifying, State::Unknown]);
}

#[test]
fn unknown_release_waits_for_the_full_delay_after_the_last_change() {
    let action = unknown_action(1_000);
    assert!(!unknown_release_due(
        &action,
        1_000 + UNKNOWN_RELEASE_AFTER_SECONDS - 1
    ));
    assert!(unknown_release_due(
        &action,
        1_000 + UNKNOWN_RELEASE_AFTER_SECONDS
    ));
    let verifying = Action {
        state: State::Verifying,
        ..unknown_action(1_000)
    };
    assert!(!unknown_release_due(&verifying, i64::MAX));
}

#[test]
fn matching_active_remote_actions_block_and_terminal_ones_do_not() {
    for (state, expected) in [
        ("PENDING", true),
        ("DELIVERED", true),
        ("NOT_NOW", true),
        ("EXECUTED", false),
        ("FUTURE_STATE", true),
        ("ERROR", false),
        ("CANCELLED", false),
    ] {
        let actions = [remote("other", state, target_details())];
        assert_eq!(blocks(&actions), expected, "{state}");
    }
    let other_app = Some(RemoteActionDetails {
        app_id: Some("app-2".into()),
        version_id: None,
        package_id: None,
    });
    assert!(!blocks(&[remote("other", "PENDING", other_app)]));
    assert!(!blocks(&[]));
}

#[test]
fn a_correlated_action_leaves_a_trace_even_without_details() {
    let pending = [remote("remote-1", "PENDING", None)];
    assert_eq!(trace(Some("remote-1"), &pending), RequestTrace::Active);
    assert_eq!(trace(Some("remote-2"), &pending), RequestTrace::None);
    assert_eq!(trace(None, &pending), RequestTrace::None);
    let executed = [remote("remote-1", "EXECUTED", None)];
    assert_eq!(trace(Some("remote-1"), &executed), RequestTrace::Executed);
    let failed = [remote("remote-1", "ERROR", None)];
    assert_eq!(trace(Some("remote-1"), &failed), RequestTrace::None);
}

#[test]
fn a_new_executed_action_for_the_target_is_a_trace_of_the_request() {
    let new = remote("new", "EXECUTED", target_details());
    let old = remote("old", "EXECUTED", target_details());
    assert_eq!(trace(None, &[old]), RequestTrace::None);
    assert_eq!(trace(None, &[new]), RequestTrace::Executed);
    // Also when the correlated action failed or is no longer listed.
    let other = [
        remote("remote-1", "ERROR", target_details()),
        remote("new", "EXECUTED", target_details()),
    ];
    assert_eq!(trace(Some("remote-1"), &other), RequestTrace::Executed);
    assert_eq!(trace(Some("remote-1"), &other[1..]), RequestTrace::Executed);
    let both = [
        remote("new", "EXECUTED", target_details()),
        remote("newer", "PENDING", target_details()),
    ];
    assert_eq!(trace(None, &both), RequestTrace::Active);
}
