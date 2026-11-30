//! The sky's weather place from the Mac's own Location Services
//! (`sky_location`), for the web app's Automatic "Weather location"
//! (web/src/lib/sky/device-location.ts).
//!
//! Why a command and not the page's `navigator.geolocation`: the web view is
//! WKWebView, which asks its UI delegate before it gives a page a position,
//! and wry's delegate (wry 0.54) doesn't answer, so every page request is
//! refused. Core Location in the app process shows the normal macOS prompt
//! (`NSLocationUsageDescription` in Info.plist, the
//! `com.apple.security.personal-information.location` entitlement for the
//! hardened runtime).
//!
//! Privacy: the helper (native/location_helper.m) rounds the position to one
//! decimal (about 11 km) before it returns, and this side rounds again, so
//! nothing finer than the weather's cell ever reaches the web view. The web
//! app keeps that cell on the device and sends only it with the weather
//! request; nothing here stores anything.

use serde::Serialize;

/// The answer, as the web app reads it (tauri-bridge.ts `skyLocation`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkyLocationResult {
    /// "granted" (with a position), "denied", "not-determined" (only from
    /// `ask: false`), "off" (Location Services off for the Mac),
    /// "unavailable" (no position in time), "not_applicable" (not macOS).
    pub status: &'static str,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
}

/// How long one request may wait, the permission prompt included.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const REQUEST_TIMEOUT_MS: i32 = 30_000;

/// One decimal (~11 km), clamped to the globe, never `-0.0`; None when not finite.
pub fn round_cell(v: f64, limit: f64) -> Option<f64> {
    if !v.is_finite() {
        return None;
    }
    let r = (v.clamp(-limit, limit) * 10.0).round() / 10.0;
    Some(if r == 0.0 { 0.0 } else { r })
}

/// Map the helper's code (location_helper.h) to the answer. A position comes
/// back only with code 1, rounded again here.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn result_from_code(code: i32, lat: f64, lon: f64) -> SkyLocationResult {
    let none = |status| SkyLocationResult { status, lat: None, lon: None };
    match code {
        1 => match (round_cell(lat, 90.0), round_cell(lon, 180.0)) {
            (Some(lat), Some(lon)) => SkyLocationResult { status: "granted", lat: Some(lat), lon: Some(lon) },
            _ => none("unavailable"),
        },
        0 => none("denied"),
        2 => none("not-determined"),
        -1 => none("off"),
        _ => none("unavailable"),
    }
}

#[cfg(target_os = "macos")]
mod ffi {
    use std::os::raw::{c_double, c_int};
    extern "C" {
        pub fn location_authorization_status() -> c_int;
        pub fn location_request_rounded(timeout_ms: c_int, lat: *mut c_double, lon: *mut c_double) -> c_int;
    }
}

/// The weather place from Location Services. `ask: false` only reads: a
/// position when already allowed (no prompt), else the status. `ask: true`
/// may show the macOS prompt (the person pressed "Use my location").
///
/// Async: the request blocks on Core Location (and the prompt), so it runs
/// off the async workers and off the main thread, where the helper's manager
/// lives.
#[tauri::command]
pub async fn sky_location(ask: bool) -> SkyLocationResult {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let status = unsafe { ffi::location_authorization_status() };
            if status != 1 && !(ask && status == 2) {
                return result_from_code(status, 0.0, 0.0);
            }
            let mut lat = 0.0f64;
            let mut lon = 0.0f64;
            let code = unsafe { ffi::location_request_rounded(REQUEST_TIMEOUT_MS, &mut lat, &mut lon) };
            result_from_code(code, lat, lon)
        })
        .await
        .unwrap_or_else(|_| result_from_code(-2, 0.0, 0.0))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = ask;
        SkyLocationResult { status: "not_applicable", lat: None, lon: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_to_the_eleven_km_cell() {
        assert_eq!(round_cell(40.712_776, 90.0), Some(40.7));
        assert_eq!(round_cell(-74.005_974, 180.0), Some(-74.0));
        assert_eq!(round_cell(-0.04, 180.0), Some(0.0));
        assert!(round_cell(-0.04, 180.0).unwrap().is_sign_positive());
        assert_eq!(round_cell(95.0, 90.0), Some(90.0));
        assert_eq!(round_cell(f64::NAN, 90.0), None);
        assert_eq!(round_cell(f64::INFINITY, 90.0), None);
    }

    #[test]
    fn a_position_only_when_granted_and_always_rounded() {
        let r = result_from_code(1, 40.712_776, -74.005_974);
        assert_eq!(r, SkyLocationResult { status: "granted", lat: Some(40.7), lon: Some(-74.0) });
        for (code, status) in [(0, "denied"), (2, "not-determined"), (-1, "off"), (-2, "unavailable"), (7, "unavailable")] {
            let r = result_from_code(code, 40.712_776, -74.005_974);
            assert_eq!(r.status, status);
            assert_eq!((r.lat, r.lon), (None, None), "code {code} must carry no position");
        }
        assert_eq!(result_from_code(1, f64::NAN, 1.0).status, "unavailable");
    }

    #[test]
    fn serializes_as_the_web_app_reads_it() {
        let json = serde_json::to_string(&result_from_code(1, 43.66, -79.38)).unwrap();
        assert_eq!(json, r#"{"status":"granted","lat":43.7,"lon":-79.4}"#);
        let json = serde_json::to_string(&result_from_code(0, 0.0, 0.0)).unwrap();
        assert_eq!(json, r#"{"status":"denied","lat":null,"lon":null}"#);
    }
}
