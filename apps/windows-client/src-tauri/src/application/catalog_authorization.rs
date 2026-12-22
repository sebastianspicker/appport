//! Bounded catalog permission and recursive-group evaluation.

use super::reads::{try_bounded, try_join2};
use crate::{
    application::catalog_cache::AuthorizedCatalog,
    domain::catalog::{
        app_from, classify_catalog_inventory, AppPermission, CatalogEntry,
        CatalogInventoryClassification, DeviceSummary,
    },
    error::Error,
    infrastructure::{
        local::uuid_key,
        logging,
        relution::{loggable_id, RelutionClient},
    },
};
use std::collections::{HashMap, HashSet};

/// Permission or group reads that one catalog refresh may have open at the same time.
const MAX_CONCURRENT_READS: usize = 4;

/// `still_wanted` fails once the refresh has been invalidated, for example by sign-out. The
/// next response then ends all reads.
pub(super) async fn authorize_catalog_inputs(
    client: &RelutionClient,
    token: &str,
    user_uuid: &str,
    device: DeviceSummary,
    entries: Vec<CatalogEntry>,
    direct_groups: Vec<String>,
    still_wanted: &impl Fn() -> Result<(), Error>,
) -> Result<AuthorizedCatalog, Error> {
    let candidates = entries
        .into_iter()
        .filter_map(|entry| app_from(entry, client.native_app_uuid()))
        .collect::<Vec<_>>();
    let (permissions, inventory) = try_join2(
        try_bounded(
            MAX_CONCURRENT_READS,
            candidates
                .iter()
                .map(|app| client.app_permissions(token, &app.id))
                .collect(),
            still_wanted,
        ),
        client.installed_apps(token, &device.id),
    )
    .await?;
    let access = evaluate_permissions(
        client,
        token,
        user_uuid,
        &direct_groups,
        &permissions,
        still_wanted,
    )
    .await?;
    let mut rows = Vec::new();
    let mut assigned_eligible_count = 0;
    for (app, allowed) in candidates.into_iter().zip(access) {
        if !allowed {
            continue;
        }
        assigned_eligible_count += 1;
        let app_id = app.id.clone();
        match classify_catalog_inventory(app, &inventory) {
            Ok(CatalogInventoryClassification::Visible(app)) => rows.push(*app),
            Ok(CatalogInventoryClassification::InstalledCurrent) => {}
            // One unreadable installed version hides that row, not the whole catalog.
            Err(error) => logging::write(format!(
                "catalog row {} skipped: {error}",
                loggable_id(&app_id)
            )),
        }
    }
    rows.sort_by_key(|app| app.name.to_lowercase());
    Ok(AuthorizedCatalog {
        device,
        assigned_eligible_count,
        rows,
        revision: uuid_key(),
    })
}

pub(super) async fn allowed(
    client: &RelutionClient,
    token: &str,
    user_uuid: &str,
    group_ids: &[String],
    app_id: &str,
) -> Result<bool, Error> {
    let permissions = client.app_permissions(token, app_id).await?;
    // A direct grant decides without any group read, as it does for the catalog.
    if permissions
        .iter()
        .any(|permission| permission.grants_directly(user_uuid, group_ids))
    {
        return Ok(true);
    }
    for group in permissions.iter().filter_map(AppPermission::readable_group) {
        if client.group_contains_user(token, group, user_uuid).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

async fn evaluate_permissions(
    client: &RelutionClient,
    token: &str,
    user_uuid: &str,
    direct_groups: &[String],
    permissions: &[Vec<AppPermission>],
    still_wanted: &impl Fn() -> Result<(), Error>,
) -> Result<Vec<bool>, Error> {
    let direct = permissions
        .iter()
        .map(|permissions| {
            permissions
                .iter()
                .any(|permission| permission.grants_directly(user_uuid, direct_groups))
        })
        .collect::<Vec<_>>();
    let direct_group_keys = direct_groups
        .iter()
        .map(|group| group.to_ascii_lowercase())
        .collect::<HashSet<_>>();
    let mut recursive = Vec::new();
    let mut seen = HashSet::new();
    for (already_allowed, app_permissions) in direct.iter().zip(permissions) {
        if *already_allowed {
            continue;
        }
        for group in app_permissions
            .iter()
            .filter_map(AppPermission::readable_group)
        {
            let key = group.to_ascii_lowercase();
            if !direct_group_keys.contains(&key) && seen.insert(key) {
                recursive.push(group.to_owned());
            }
        }
    }
    let recursive_access = group_access(client, token, user_uuid, &recursive, still_wanted).await?;
    Ok(direct
        .into_iter()
        .zip(permissions)
        .map(|(direct, permissions)| {
            direct
                || permissions
                    .iter()
                    .filter_map(AppPermission::readable_group)
                    .any(|group| {
                        recursive_access
                            .get(&group.to_ascii_lowercase())
                            .copied()
                            .unwrap_or(false)
                    })
        })
        .collect())
}

async fn group_access(
    client: &RelutionClient,
    token: &str,
    user_uuid: &str,
    groups: &[String],
    still_wanted: &impl Fn() -> Result<(), Error>,
) -> Result<HashMap<String, bool>, Error> {
    let access = try_bounded(
        MAX_CONCURRENT_READS,
        groups
            .iter()
            .map(|group| client.group_contains_user(token, group, user_uuid))
            .collect(),
        still_wanted,
    )
    .await?;
    Ok(groups
        .iter()
        .map(|group| group.to_ascii_lowercase())
        .zip(access)
        .collect())
}
