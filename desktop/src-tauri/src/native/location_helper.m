/// C-callable wrapper for Core Location: one coarse position for the sky's
/// weather place (commands/location.rs). See location_helper.h.
///
/// Why native and not the web view's navigator.geolocation: WKWebView on macOS
/// asks its UI delegate for every geolocation request, and wry's delegate
/// (wry 0.54) does not answer it, so the page is always refused. Core Location
/// in the app process shows the usual macOS prompt (Info.plist's
/// NSLocationUsageDescription; the hardened runtime also needs the
/// com.apple.security.personal-information.location entitlement).
///
/// The manager lives on the main thread (its delegate's callbacks arrive on
/// the run loop it was made on); the caller waits on a semaphore off the main
/// thread. One request at a time.

#import "location_helper.h"
#import <CoreLocation/CoreLocation.h>
#import <dispatch/dispatch.h>
#include <math.h>

static int status_code(CLAuthorizationStatus s) {
    // 3 (Authorized / AuthorizedAlways) and 4 (AuthorizedWhenInUse) by value:
    // the names moved between SDKs, the values never did.
    switch ((int)s) {
        case 3:
        case 4:
            return 1;
        case 1: // restricted
        case 2: // denied
            return 0;
        default:
            return 2; // not determined
    }
}

static double round1(double v) {
    double r = round(v * 10.0) / 10.0;
    return r == 0.0 ? 0.0 : r; // never -0.0
}

@interface NISkyLocationRequest : NSObject <CLLocationManagerDelegate>
@property(nonatomic, strong) CLLocationManager *manager;
// strong: under ARC a dispatch object is an Objective-C object, and `assign`
// would free the new semaphore right after it is stored here, so the first
// wait read freed memory (0.2.116 crashed on "Use my location").
@property(nonatomic, strong) dispatch_semaphore_t done;
@property(nonatomic, assign) int result;
@property(nonatomic, assign) double lat;
@property(nonatomic, assign) double lon;
@property(nonatomic, assign) BOOL finished;
@end

@implementation NISkyLocationRequest

- (void)start {
    self.manager = [[CLLocationManager alloc] init];
    self.manager.delegate = self;
    // A city is all the sky needs: the coarsest accuracy is quickest and
    // lightest (Wi-Fi, no GPS warm-up).
    self.manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers;
    int code = status_code(self.manager.authorizationStatus);
    if (code == 1) {
        [self.manager requestLocation];
    } else if (code == 2) {
        // The prompt; locationManagerDidChangeAuthorization: continues.
        [self.manager requestWhenInUseAuthorization];
    } else {
        [self finish:0];
    }
}

- (void)finish:(int)code {
    if (self.finished) return;
    self.finished = YES;
    self.result = code;
    self.manager.delegate = nil;
    dispatch_semaphore_signal(self.done);
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    if (self.finished) return;
    int code = status_code(manager.authorizationStatus);
    if (code == 1) {
        [manager requestLocation];
    } else if (code == 0) {
        [self finish:0];
    }
    // Still not determined: the prompt is up; wait.
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    CLLocation *last = locations.lastObject;
    if (!last || self.finished) return;
    // Rounded here: nothing finer leaves this file.
    self.lat = round1(last.coordinate.latitude);
    self.lon = round1(last.coordinate.longitude);
    [self finish:1];
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    if (error.code == kCLErrorDenied) {
        [self finish:0];
    } else {
        [self finish:-2];
    }
}

@end

int location_authorization_status(void) {
    if (![CLLocationManager locationServicesEnabled]) return -1;
    __block int code = 2;
    void (^read)(void) = ^{
        CLLocationManager *m = [[CLLocationManager alloc] init];
        code = status_code(m.authorizationStatus);
    };
    if ([NSThread isMainThread]) {
        read();
    } else {
        dispatch_sync(dispatch_get_main_queue(), read);
    }
    return code;
}

int location_request_rounded(int timeout_ms, double *lat, double *lon) {
    if ([NSThread isMainThread]) return -2; // would deadlock: callers run off main
    if (![CLLocationManager locationServicesEnabled]) return -1;

    static dispatch_semaphore_t one_at_a_time;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        one_at_a_time = dispatch_semaphore_create(1);
    });
    dispatch_semaphore_wait(one_at_a_time, DISPATCH_TIME_FOREVER);

    NISkyLocationRequest *request = [[NISkyLocationRequest alloc] init];
    request.done = dispatch_semaphore_create(0);
    request.result = -2;
    dispatch_async(dispatch_get_main_queue(), ^{
        [request start];
    });

    dispatch_time_t deadline = dispatch_time(DISPATCH_TIME_NOW, (int64_t)timeout_ms * NSEC_PER_MSEC);
    long waited = dispatch_semaphore_wait(request.done, deadline);
    __block int code = -2;
    __block double outLat = 0, outLon = 0;
    // Read and tear down on main, where the delegate runs.
    dispatch_sync(dispatch_get_main_queue(), ^{
        if (waited != 0) {
            [request finish:-2];
            [request.manager stopUpdatingLocation];
        }
        code = request.result;
        outLat = request.lat;
        outLon = request.lon;
        request.manager.delegate = nil;
        request.manager = nil;
    });
    dispatch_semaphore_signal(one_at_a_time);

    if (code == 1) {
        *lat = outLat;
        *lon = outLon;
    }
    return code;
}
