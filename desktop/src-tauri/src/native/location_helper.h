/// C-callable wrapper for Core Location, for the sky's weather place
/// (commands/location.rs). The position is rounded to one decimal (about
/// 11 km) HERE, before it leaves native code: nothing finer ever reaches Rust,
/// the web view or the network.

#ifndef LOCATION_HELPER_H
#define LOCATION_HELPER_H

/// Location Services' answer for this app, without asking:
///   1  authorized
///   0  denied or restricted
///   2  not determined (asking would show the macOS prompt)
///  -1  Location Services are off for the whole Mac
int location_authorization_status(void);

/// Ask for one coarse position (asking for permission first when it was never
/// asked; the macOS prompt names NSLocationUsageDescription). Blocks the
/// calling thread for up to `timeout_ms`, so never call it on the main thread.
/// On 1 writes the position, rounded to one decimal, to `lat` / `lon`.
/// Returns the same codes as location_authorization_status, plus
///  -2  no position in time (or Core Location failed)
int location_request_rounded(int timeout_ms, double *lat, double *lon);

#endif
