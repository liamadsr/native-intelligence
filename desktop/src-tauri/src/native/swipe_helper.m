/// A local NSEvent monitor forwarding swipes to a C callback (see
/// swipe_helper.h).

#import "swipe_helper.h"
#import <AppKit/AppKit.h>
#import <dispatch/dispatch.h>

// Kept for the process lifetime: the monitor stops when it is released.
static id gSwipeMonitor = nil;

void swipe_helper_install(swipe_event_cb cb) {
    if (cb == NULL) return;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        gSwipeMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskSwipe
                                                              handler:^NSEvent *(NSEvent *event) {
            NSWindow *window = event.window;
            if (window != nil) {
                cb((__bridge void *)window, event.deltaX, event.phase, event.timestamp);
            }
            return event;
        }];
    });
}
