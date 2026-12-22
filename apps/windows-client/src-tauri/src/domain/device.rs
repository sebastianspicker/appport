//! Pure matching of local device evidence to assigned devices.

use crate::error::Error;
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceEvidence {
    pub version: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ent_dmid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smbios_uuid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bios_serial: Option<String>,
    pub hostname: String,
}

#[derive(Clone, Debug)]
pub struct AssignedDevice {
    pub uuid: String,
    pub device_id: Option<String>,
    pub name: String,
    pub status: String,
    pub platform: String,
    pub user_uuid: String,
    pub organization_uuid: String,
    pub serial_number: Option<String>,
}

/// Serial numbers that firmware ships unset. They identify no device, so they never match.
const PLACEHOLDER_SERIALS: [&str; 11] = [
    "to be filled by o.e.m.",
    "default string",
    "system serial number",
    "chassis serial number",
    "serial number",
    "not specified",
    "not applicable",
    "unknown",
    "none",
    "n/a",
    "123456789",
];

fn identifies_a_device(serial: &str) -> bool {
    let serial = serial.trim().to_ascii_lowercase();
    let mut characters = serial.chars();
    let first = characters.next();
    let repeats_one_character = characters.all(|character| Some(character) == first);
    !repeats_one_character && !PLACEHOLDER_SERIALS.contains(&serial.as_str())
}

pub fn match_device(
    evidence: &DeviceEvidence,
    devices: &[AssignedDevice],
) -> Result<AssignedDevice, Error> {
    let signature = evidence
        .ent_dmid
        .as_deref()
        .or(evidence.smbios_uuid.as_deref());
    let bios_serial = evidence
        .bios_serial
        .as_deref()
        .filter(|serial| identifies_a_device(serial));
    let has_identifier = |device: &&AssignedDevice| {
        signature.is_some_and(|value| {
            device
                .device_id
                .as_deref()
                .is_some_and(|candidate| same_evidence_value(candidate, value))
        })
    };
    let has_serial_and_name = |device: &&AssignedDevice| {
        bios_serial.is_some_and(|serial| {
            device
                .serial_number
                .as_deref()
                .is_some_and(|candidate| same_evidence_value(candidate, serial))
                && same_evidence_value(&device.name, &evidence.hostname)
        })
    };
    // After a new enrollment, the old record can still carry this serial number and name.
    let mut matches: Vec<_> = devices.iter().filter(has_identifier).collect();
    if matches.is_empty() {
        matches = devices.iter().filter(has_serial_and_name).collect();
    }
    if matches.len() == 1 {
        Ok(matches[0].clone())
    } else {
        Err(Error::device_match_failed(
            "device evidence did not identify exactly one assigned Windows device",
        ))
    }
}

pub fn same_uuid(left: &str, right: &str) -> bool {
    left.eq_ignore_ascii_case(right)
}

pub fn same_evidence_value(left: &str, right: &str) -> bool {
    let left = left.trim();
    let right = right.trim();
    !left.is_empty() && !right.is_empty() && left.eq_ignore_ascii_case(right)
}

#[cfg(test)]
#[path = "device_tests.rs"]
mod tests;
