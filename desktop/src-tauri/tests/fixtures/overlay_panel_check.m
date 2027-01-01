// Run by tests/overlay_panel.rs, linked with src/native/window_helper.m: the
// overlay panel against the real AppKit and WebKit. Prints what is wrong and
// exits 1. The windows are never shown, and the process never becomes an app.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <stdbool.h>
#include "window_helper.h"

static int failures = 0;
#define CHECK(ok, ...) do { if (!(ok)) { failures++; printf("FAIL: " __VA_ARGS__); printf("\n"); } } while (0)

// tao's window class as tao-0.34 declares it (platform_impl/macos/window.rs).
static BOOL tao_is_focusable(id self, SEL _cmd) {
    Ivar ivar = class_getInstanceVariable(object_getClass(self), "focusable");
    return *(BOOL *)((char *)(__bridge void *)self + ivar_getOffset(ivar));
}

static Class declare_tao_window(void) {
    Class cls = objc_allocateClassPair([NSWindow class], "TaoWindow", 0);
    class_addIvar(cls, "focusable", sizeof(BOOL), 0, @encode(BOOL));
    class_addMethod(cls, @selector(canBecomeKeyWindow), (IMP)tao_is_focusable, "B@:");
    class_addMethod(cls, @selector(canBecomeMainWindow), (IMP)tao_is_focusable, "B@:");
    objc_registerClassPair(cls);
    return cls;
}

// As tao then wry build one: alloc by message, borderless, web view attached.
typedef NSWindow *(*Alloc)(id, SEL) NS_RETURNS_RETAINED;
static NSWindow *build_window(Class tao) {
    NSWindow *window = ((Alloc)objc_msgSend)(tao, @selector(alloc));
    window = [window initWithContentRect:NSMakeRect(0, 0, 200, 200)
                               styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskMiniaturizable
                                 backing:NSBackingStoreBuffered
                                   defer:NO];
    window.releasedWhenClosed = NO;
    Ivar ivar = class_getInstanceVariable(object_getClass(window), "focusable");
    *(BOOL *)((char *)(__bridge void *)window + ivar_getOffset(ivar)) = YES;
    [window.contentView addSubview:[[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 200, 200)]];
    return window;
}

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];

        CHECK(window_overlay_panel_begin() == NI_OVERLAY_NO_TAO_CLASS, "begin without tao's class");
        Class tao = declare_tao_window();
        __weak NSWindow *gone = nil;

        @autoreleasepool {
            CHECK(window_overlay_panel_begin() == NI_OVERLAY_OK, "begin");
            NSWindow *hud = build_window(tao);
            NSWindow *second = build_window(tao); // still inside begin/end
            window_overlay_panel_end();
            NSWindow *after = build_window(tao);

            // Why a finished window can't be turned into a panel: WebKit
            // observes it, so its class is already a KVO subclass.
            CHECK(object_getClass(after) != tao, "WebKit no longer observes its window; the note in window_helper.m is stale");

            CHECK([hud isKindOfClass:[NSPanel class]], "the HUD is a %s, not a panel", class_getName(object_getClass(hud)));
            CHECK(![second isKindOfClass:[NSPanel class]], "a second window became a panel");
            CHECK(![after isKindOfClass:[NSPanel class]], "a later window became a panel");
            CHECK([after isKindOfClass:tao], "a later window lost tao's class");

            CHECK(window_configure_overlay_panel((__bridge void *)hud) == NI_OVERLAY_OK, "configure");
            NSPanel *panel = (NSPanel *)hud;
            CHECK(panel.styleMask & NSWindowStyleMaskNonactivatingPanel, "a click would activate the app");
            panel.styleMask = NSWindowStyleMaskBorderless; // tao sets its own masks
            CHECK(panel.styleMask & NSWindowStyleMaskNonactivatingPanel, "tao's mask dropped the non-activating style");
            CHECK(panel.collectionBehavior & NSWindowCollectionBehaviorCanJoinAllSpaces, "not on every Space");
            CHECK(panel.collectionBehavior & NSWindowCollectionBehaviorFullScreenAuxiliary, "not over full-screen apps");
            CHECK(panel.level == NSFloatingWindowLevel, "not floating");
            CHECK(!panel.hidesOnDeactivate, "goes away when another app is active");
            CHECK(!panel.canHide, "goes away on Cmd+H");
            CHECK(panel.canBecomeKeyWindow, "its message box can't take typing");
            CHECK(!panel.canBecomeMainWindow, "takes the app's menu bar");

            CHECK(window_configure_overlay_panel((__bridge void *)after) == NI_OVERLAY_NOT_A_PANEL, "configure on a plain window");
            CHECK(!after.canHide, "a plain window still gets the Cmd+H part");

            // A begin that built nothing leaves nothing armed.
            CHECK(window_overlay_panel_begin() == NI_OVERLAY_OK, "begin again");
            window_overlay_panel_end();
            CHECK(![build_window(tao) isKindOfClass:[NSPanel class]], "end left the next window armed");

            gone = hud;
            [hud close];
        }
        // Tearing it down is where a window whose class was swapped throws.
        for (int i = 0; i < 10; i++) {
            @autoreleasepool {
                [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
            }
        }
        CHECK(gone == nil, "the closed HUD was never freed");
    }
    if (failures == 0) printf("ok\n");
    return failures == 0 ? 0 : 1;
}
