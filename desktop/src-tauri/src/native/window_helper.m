#import "window_helper.h"
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import <math.h>
#import <dlfcn.h>

// App background tokens, mirrored from the web app's tailwind.css:
//   --background dark : hsl(230 30% 6%)  -> rgb(11, 12, 20)
//   --background light: hsl(225 30% 98%) -> rgb(248, 249, 251)
// Keep these in sync with src/styles/tailwind.css so the live-resize gap is
// indistinguishable from the rendered page.
static NSColor *ni_background_for_appearance(NSAppearance *appearance) {
    BOOL isDark = NO;
    if (appearance != nil) {
        NSAppearanceName best = [appearance bestMatchFromAppearancesWithNames:@[
            NSAppearanceNameAqua,
            NSAppearanceNameDarkAqua,
        ]];
        isDark = [best isEqualToString:NSAppearanceNameDarkAqua];
    }

    if (isDark) {
        return [NSColor colorWithSRGBRed:(11.0 / 255.0)
                                   green:(12.0 / 255.0)
                                    blue:(20.0 / 255.0)
                                   alpha:1.0];
    }
    return [NSColor colorWithSRGBRed:(248.0 / 255.0)
                               green:(249.0 / 255.0)
                                blue:(251.0 / 255.0)
                               alpha:1.0];
}

bool window_apply_background(void *ns_window) {
    if (ns_window == NULL) {
        return false;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        NSColor *bg = ni_background_for_appearance(window.effectiveAppearance);

        // Painting the window background opaque means the brief pre-repaint gap
        // during live resize shows this color instead of the default white.
        window.opaque = YES;
        window.backgroundColor = bg;

        // The WKWebView's host view sits on the window's contentView. Give that
        // view (and its backing layer) the same base color so any uncovered
        // region during reflow matches too, rather than flashing the layer's
        // default (transparent -> white) fill.
        NSView *content = window.contentView;
        if (content != nil) {
            content.wantsLayer = YES;
            if (content.layer != nil) {
                content.layer.backgroundColor = bg.CGColor;
            }
        }

        return true;
    }
}

// Forward declaration — defined below.
static WKWebView *ni_find_webview(NSView *view);

bool window_clear_background(void *ns_window) {
    if (ns_window == NULL) {
        return false;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;

        // The window itself: non-opaque + clear fill. `.transparent(true)` on the
        // Tauri side sets the WKWebView's drawsBackground to NO, but the NSWindow
        // keeps an opaque default (white) backing that a repaint re-exposes.
        window.opaque = NO;
        window.backgroundColor = [NSColor clearColor];

        // Clear the contentView's backing-layer fill (otherwise it's an opaque
        // white square behind the web content during/after a repaint).
        NSView *content = window.contentView;
        if (content != nil) {
            content.wantsLayer = YES;
            if (content.layer != nil) {
                content.layer.opaque = NO;
                content.layer.backgroundColor = [NSColor clearColor].CGColor;
            }
        }

        // The WKWebView's own host layer is the surface that actually flashes
        // white on a theme switch — clear it AND tell WebKit not to draw its
        // background so the page's transparent body shows the desktop through.
        WKWebView *webView = ni_find_webview(content);
        if (webView != nil) {
            // Available on modern WebKit; guarded so older SDKs still compile.
            if ([webView respondsToSelector:@selector(setValue:forKey:)]) {
                @try { [webView setValue:@NO forKey:@"drawsBackground"]; }
                @catch (__unused NSException *e) {}
            }
            webView.layer.opaque = NO;
            webView.layer.backgroundColor = [NSColor clearColor].CGColor;
        }

        return true;
    }
}

// Depth-first search for the (Wry-subclassed) WKWebView under a view — the
// APP's web view.
static WKWebView *ni_find_webview(NSView *view) {
    if (view == nil) {
        return nil;
    }
    if ([view isKindOfClass:[WKWebView class]]) {
        return (WKWebView *)view;
    }
    for (NSView *sub in view.subviews) {
        WKWebView *found = ni_find_webview(sub);
        if (found != nil) {
            return found;
        }
    }
    return nil;
}

// An actions dictionary that returns NSNull for the layer-geometry keys, which
// tells CoreAnimation to run NO implicit animation for those changes — the
// layer jumps straight to its new bounds/position/frame.
static NSDictionary *ni_no_implicit_actions(void) {
    id null = [NSNull null];
    return @{
        @"bounds": null,
        @"position": null,
        @"frame": null,
        @"contents": null,
        @"sublayers": null,
        @"onLayout": null,
    };
}

// Recursively disable implicit animations on a layer and its sublayers so a
// geometry change snaps instead of easing over the default ~0.25s.
static void ni_disable_layer_animations(CALayer *layer) {
    if (layer == nil) {
        return;
    }
    layer.actions = ni_no_implicit_actions();
    for (CALayer *sub in layer.sublayers) {
        ni_disable_layer_animations(sub);
    }
}

bool window_sync_webview_resize(void *ns_window) {
    if (ns_window == NULL) {
        return false;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        WKWebView *webView = ni_find_webview(window.contentView);
        if (webView == nil) {
            // The web view may not be attached yet on the first call; the caller
            // retries after the window is shown.
            return false;
        }

        // Redraw the layer contents during a live resize instead of stretching a
        // stale bitmap (which looks like the page "snapping" once it catches up).
        webView.layerContentsRedrawPolicy = NSViewLayerContentsRedrawDuringViewResize;

        // Kill the implicit CoreAnimation geometry animation so the web view's
        // backing layer tracks the window frame synchronously on maximize/zoom.
        if (webView.layer != nil) {
            ni_disable_layer_animations(webView.layer);
        }

        return true;
    }
}

// A window subclass that performs zoom (green-button / double-click-title-bar
// maximize) as a single instant frame change instead of an animated grow.
//
// The animated maximize sends the WKWebView hundreds of intermediate sizes; on
// macOS the web content relayouts a beat behind each one, so the page visibly
// trails the window for the whole animation. Doing the zoom in one jump gives
// WebKit a single resize to lay out (~one frame of catch-up) — the content
// fills the window effectively immediately.
//
// We override setFrame:display:animate: to force animate:NO. This is the method
// AppKit routes zoom through, so it suppresses the grow animation without us
// having to reimplement zoom geometry.
static IMP gOriginalSetFrameDisplayAnimate = NULL;

static void ni_setFrameDisplayAnimate(id self, SEL _cmd, NSRect frame, BOOL display, BOOL animate) {
    typedef void (*SetFrameFn)(id, SEL, NSRect, BOOL, BOOL);
    if (gOriginalSetFrameDisplayAnimate != NULL) {
        ((SetFrameFn)gOriginalSetFrameDisplayAnimate)(self, _cmd, frame, display, NO);
    }
}

bool window_disable_zoom_animation(void *ns_window) {
    if (ns_window == NULL) {
        return false;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;

        // Swizzle setFrame:display:animate: on this window's actual class so the
        // override applies to the Tauri/Wry window instance. Idempotent: once the
        // original IMP is captured we don't re-swizzle.
        if (gOriginalSetFrameDisplayAnimate == NULL) {
            Class cls = object_getClass(window);
            SEL sel = @selector(setFrame:display:animate:);
            Method m = class_getInstanceMethod(cls, sel);
            if (m == NULL) {
                return false;
            }
            // `m` is NSWindow's own method when the class doesn't override
            // it, and setting its IMP would change every window in the
            // process (panels, alerts). Add the override to this class
            // instead; replace in place only when the class defines it.
            IMP original = method_getImplementation(m);
            if (class_addMethod(cls, sel, (IMP)ni_setFrameDisplayAnimate, method_getTypeEncoding(m))) {
                gOriginalSetFrameDisplayAnimate = original;
            } else {
                gOriginalSetFrameDisplayAnimate = method_setImplementation(m, (IMP)ni_setFrameDisplayAnimate);
            }
        }

        return true;
    }
}

// Shrink + vertically center the three standard window buttons (traffic lights).
//
// macOS draws each light to fill its NSButton's bounds, so resizing the button
// resizes the light. The buttons live in a shared, NON-flipped superview (y
// grows upward), so to put a button's vertical center at `center_y` points
// *below the window top* we place its origin at:
//     origin.y = superviewHeight - center_y - diameter/2
// We re-pack the row horizontally from a fixed left inset with a gap scaled to
// the (smaller) diameter, otherwise the native spacing looks too wide once the
// buttons shrink. Frames are only touched when they actually differ, and all
// changes run inside a CATransaction with implicit actions disabled, so calling
// this on every resize event neither thrashes layout nor flickers.
bool window_style_traffic_lights(void *ns_window, double diameter, double center_y) {
    if (ns_window == NULL || diameter <= 0.0) {
        return false;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;

        NSButton *close = [window standardWindowButton:NSWindowCloseButton];
        NSButton *miniaturize = [window standardWindowButton:NSWindowMiniaturizeButton];
        NSButton *zoom = [window standardWindowButton:NSWindowZoomButton];
        if (close == nil || miniaturize == nil || zoom == nil) {
            return false;
        }

        NSView *container = close.superview;
        if (container == nil) {
            return false;
        }

        // Left inset of the first light from the window edge, and the gap
        // between lights. Scaled off the diameter so the cluster keeps the
        // familiar macOS proportions at the smaller size.
        const CGFloat leftInset = 13.0;
        const CGFloat gap = diameter * 0.5 + 2.0;
        const CGFloat containerH = container.bounds.size.height;
        const CGFloat originY = containerH - center_y - diameter / 2.0;

        NSButton *order[3] = { close, miniaturize, zoom };

        BOOL changed = NO;
        for (int i = 0; i < 3; i++) {
            CGFloat x = leftInset + (CGFloat)i * (diameter + gap);
            NSRect target = NSMakeRect(x, originY, diameter, diameter);
            if (!NSEqualRects(order[i].frame, target)) {
                changed = YES;
                break;
            }
        }
        if (!changed) {
            // Already styled — avoid redundant layout work on every resize tick.
            return true;
        }

        [CATransaction begin];
        [CATransaction setDisableActions:YES];
        for (int i = 0; i < 3; i++) {
            CGFloat x = leftInset + (CGFloat)i * (diameter + gap);
            // Set size first, then origin, both explicitly — using setFrame:
            // alone lets AppKit's title-bar layout rescale the button back to
            // the system size on the next pass.
            [order[i] setFrameSize:NSMakeSize(diameter, diameter)];
            [order[i] setFrameOrigin:NSMakePoint(x, originY)];
        }
        [CATransaction commit];

        return true;
    }
}

// The agent HUD as a non-activating panel (window_helper.h,
// window_overlay_panel_begin). The window is ALLOCATED as a panel, never turned
// into one later: once its web view is attached, WebKit observes the window
// (contentLayoutRect, titlebarAppearsTransparent), so its class is a KVO
// subclass of tao's and AppKit's bookkeeping is tied to it. Swapping the class
// then loses those observers, and the window throws when it is torn down.
//
// tao creates every window with `[TaoWindow alloc]`. Our +alloc on that class
// hands back the panel class for the one window asked for, and is NSObject's
// for every other.
//
// The panel class is an NSPanel subclass that carries over everything tao's
// window class adds to NSWindow: its methods (canBecomeKeyWindow, which reads
// tao's `focusable`, and sendEvent:, which drags a movable-by-background
// window) and its ivars, by name, as tao reads them. So tao's set_focusable and
// dragging still work. It never becomes main: a panel shouldn't take Native
// Intelligence's menu bar. Main thread only.
static BOOL ni_overlay_panel_no(id self, SEL _cmd) { return NO; }

// The non-activating style has to be there when the window is created: set
// later, it doesn't reach the window server, and a click would activate Native
// Intelligence and pull the user out of their full-screen call. tao passes and
// sets its own masks, so both ways in add it.
static id ni_overlay_panel_init(id self, SEL _cmd, NSRect rect, NSWindowStyleMask mask,
                                NSBackingStoreType backing, BOOL defer) NS_RETURNS_RETAINED;
static id ni_overlay_panel_init(id self, SEL _cmd, NSRect rect, NSWindowStyleMask mask,
                                NSBackingStoreType backing, BOOL defer) {
    typedef id (*Init)(id, SEL, NSRect, NSWindowStyleMask, NSBackingStoreType, BOOL) NS_RETURNS_RETAINED;
    Init init = (Init)class_getMethodImplementation([NSPanel class], _cmd);
    return init(self, _cmd, rect, mask | NSWindowStyleMaskNonactivatingPanel, backing, defer);
}

static void ni_overlay_panel_set_style(id self, SEL _cmd, NSWindowStyleMask mask) {
    typedef void (*Set)(id, SEL, NSWindowStyleMask);
    Set set = (Set)class_getMethodImplementation([NSPanel class], _cmd);
    set(self, _cmd, mask | NSWindowStyleMaskNonactivatingPanel);
}

// Overrides an inherited NSPanel method, with that method's own signature.
static void ni_override(Class cls, SEL sel, IMP imp) {
    class_replaceMethod(cls, sel, imp, method_getTypeEncoding(class_getInstanceMethod([NSPanel class], sel)));
}

static Class ni_overlay_panel_class(Class source) {
    static const char *name = "NiOverlayPanel";
    Class existing = objc_getClass(name);
    if (existing != Nil) {
        return existing;
    }
    Class made = objc_allocateClassPair([NSPanel class], name, 0);
    if (made == Nil) {
        return Nil;
    }

    unsigned int count = 0;
    Ivar *ivars = class_copyIvarList(source, &count);
    for (unsigned int i = 0; i < count; i++) {
        const char *type = ivar_getTypeEncoding(ivars[i]);
        NSUInteger size = 0, align = 0;
        NSGetSizeAndAlignment(type, &size, &align);
        if (!class_addIvar(made, ivar_getName(ivars[i]), size, (uint8_t)log2(align), type)) {
            free(ivars);
            objc_disposeClassPair(made);
            return Nil;
        }
    }
    free(ivars);

    Method *methods = class_copyMethodList(source, &count);
    for (unsigned int i = 0; i < count; i++) {
        class_addMethod(made, method_getName(methods[i]), method_getImplementation(methods[i]),
                        method_getTypeEncoding(methods[i]));
    }
    free(methods);

    ni_override(made, @selector(canBecomeMainWindow), (IMP)ni_overlay_panel_no);
    ni_override(made, @selector(initWithContentRect:styleMask:backing:defer:), (IMP)ni_overlay_panel_init);
    ni_override(made, @selector(setStyleMask:), (IMP)ni_overlay_panel_set_style);
    objc_registerClassPair(made);
    return made;
}

// Whether `cls` itself defines `sel` (not just inherits it).
static bool ni_class_defines(Class cls, SEL sel) {
    unsigned int count = 0;
    Method *methods = class_copyMethodList(cls, &count);
    bool found = false;
    for (unsigned int i = 0; i < count && !found; i++) {
        found = method_getName(methods[i]) == sel;
    }
    free(methods);
    return found;
}

// The panel class tao's next window is allocated as, or Nil. Main thread only.
static Class ni_next_window_class = Nil;

// +alloc for tao's window class. Plain pointers, so ARC leaves the +1 an alloc
// returns to the caller.
static void *ni_tao_window_alloc(void *self, SEL _cmd) {
    void *cls = self;
    if (ni_next_window_class != Nil && [NSThread isMainThread]) {
        cls = (__bridge void *)ni_next_window_class;
        ni_next_window_class = Nil;
    }
    typedef void *(*Alloc)(void *, SEL);
    Alloc alloc = (Alloc)class_getMethodImplementation(object_getClass([NSWindow class]), _cmd);
    return alloc(cls, _cmd);
}

int window_overlay_panel_begin(void) {
    if (![NSThread isMainThread]) {
        return NI_OVERLAY_NOT_MAIN_THREAD;
    }
    Class tao = objc_getClass("TaoWindow");
    if (tao == Nil || class_getSuperclass(tao) != [NSWindow class]) {
        return NI_OVERLAY_NO_TAO_CLASS;
    }
    // Its methods are copied as they are: one that tears the object down would
    // run against the panel's layout. tao defines none.
    if (ni_class_defines(tao, NSSelectorFromString(@"dealloc"))
        || ni_class_defines(tao, NSSelectorFromString(@".cxx_destruct"))
        || ni_class_defines(tao, NSSelectorFromString(@".cxx_construct"))) {
        return NI_OVERLAY_CLASS_NOT_COPYABLE;
    }
    Class panel = ni_overlay_panel_class(tao);
    if (panel == Nil) {
        return NI_OVERLAY_CLASS_NOT_COPYABLE;
    }
    // Adds nothing the second time: the class keeps our +alloc.
    class_addMethod(object_getClass(tao), @selector(alloc), (IMP)ni_tao_window_alloc, "@@:");
    ni_next_window_class = panel;
    return NI_OVERLAY_OK;
}

void window_overlay_panel_end(void) {
    if ([NSThread isMainThread]) {
        ni_next_window_class = Nil;
    }
}

int window_configure_overlay_panel(void *ns_window) {
    if (ns_window == NULL) {
        return NI_OVERLAY_NOT_A_PANEL;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        // Stay up when the user hides Native Intelligence (Cmd+H): the HUD is for the call,
        // not the app. Applies to a plain window too, so it's set either way.
        window.canHide = NO;
        if (![window isKindOfClass:[NSPanel class]]) {
            return NI_OVERLAY_NOT_A_PANEL;
        }

        NSPanel *panel = (NSPanel *)window;
        panel.hidesOnDeactivate = NO;
        panel.floatingPanel = YES;
        panel.level = NSFloatingWindowLevel;
        panel.collectionBehavior = (panel.collectionBehavior
                                    & ~(NSWindowCollectionBehaviorMoveToActiveSpace
                                        | NSWindowCollectionBehaviorFullScreenPrimary))
                                   | NSWindowCollectionBehaviorCanJoinAllSpaces
                                   | NSWindowCollectionBehaviorFullScreenAuxiliary;
        return NI_OVERLAY_OK;
    }
}

void window_order_front_without_focus(void *ns_window) {
    if (ns_window == NULL) {
        return;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        [window orderFrontRegardless];
    }
}

// The window server's per-window background blur (window_helper.h,
// window_set_backdrop). Private SkyLight API, exported by CoreGraphics; looked
// up at run time so a macOS without it loses only the blur, never the launch.
typedef int32_t (*NiCGSMainConnectionID)(void);
typedef int32_t (*NiCGSSetWindowBackgroundBlurRadius)(int32_t connection, NSInteger window_number, int radius);

static bool ni_set_window_blur(NSWindow *window, int radius) {
    static NiCGSMainConnectionID mainConnection = NULL;
    static NiCGSSetWindowBackgroundBlurRadius setBlur = NULL;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        mainConnection = (NiCGSMainConnectionID)dlsym(RTLD_DEFAULT, "CGSMainConnectionID");
        setBlur = (NiCGSSetWindowBackgroundBlurRadius)dlsym(RTLD_DEFAULT, "CGSSetWindowBackgroundBlurRadius");
    });
    if (mainConnection == NULL || setBlur == NULL || window.windowNumber <= 0) {
        return false;
    }
    return setBlur(mainConnection(), window.windowNumber, radius < 0 ? 0 : radius) == 0;
}

int window_set_backdrop(void *ns_window, int mode, int blur_radius) {
    if (ns_window == NULL) {
        return NI_BACKDROP_NO_WINDOW;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        WKWebView *webView = ni_find_webview(window.contentView);
        if (webView == nil) {
            return NI_BACKDROP_NO_WEBVIEW;
        }

        if (mode == NI_BACKDROP_MODE_OFF) {
            ni_set_window_blur(window, 0);
            @try { [webView setValue:@YES forKey:@"drawsBackground"]; }
            @catch (__unused NSException *e) {}
            window_apply_background(ns_window);
            [window invalidateShadow];
            return NI_BACKDROP_OK;
        }

        // Transparent window, content layer and web view (as the HUDs), then
        // the blur behind it.
        window_clear_background(ns_window);
        ni_set_window_blur(window, blur_radius);

        // A non-opaque window's shadow follows its content's alpha: recompute it.
        [window invalidateShadow];
        return NI_BACKDROP_OK;
    }
}

// The panel Glass layer (window_helper.h, window_set_glass_panel), found again
// by this identifier so repeated calls reuse one view.
static NSString *const kNiGlassPanelIdentifier = @"ni-glass-panel";

static NSVisualEffectView *ni_find_glass_panel(NSView *host) {
    for (NSView *sub in host.subviews) {
        if ([sub isKindOfClass:[NSVisualEffectView class]]
            && [sub.identifier isEqualToString:kNiGlassPanelIdentifier]) {
            return (NSVisualEffectView *)sub;
        }
    }
    return nil;
}

// A stretchable rounded-rect mask: corners of `radius`, the middle stretched.
static NSImage *ni_rounded_mask(CGFloat radius) {
    CGFloat side = radius * 2.0 + 1.0;
    NSImage *mask = [NSImage imageWithSize:NSMakeSize(side, side)
                                   flipped:NO
                            drawingHandler:^BOOL(NSRect rect) {
        [[NSColor blackColor] setFill];
        [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:radius yRadius:radius] fill];
        return YES;
    }];
    mask.capInsets = NSEdgeInsetsMake(radius, radius, radius, radius);
    mask.resizingMode = NSImageResizingModeStretch;
    return mask;
}

int window_set_glass_panel(void *ns_window, int on, int appearance, double corner_radius) {
    if (ns_window == NULL) {
        return NI_BACKDROP_NO_WINDOW;
    }

    @autoreleasepool {
        NSWindow *window = (__bridge NSWindow *)ns_window;
        WKWebView *webView = ni_find_webview(window.contentView);
        NSView *host = webView.superview;
        if (webView == nil || host == nil) {
            return NI_BACKDROP_NO_WEBVIEW;
        }
        NSVisualEffectView *fx = ni_find_glass_panel(host);

        if (!on) {
            [fx removeFromSuperview];
            [window invalidateShadow];
            return NI_BACKDROP_OK;
        }

        if (fx == nil) {
            fx = [[NSVisualEffectView alloc] initWithFrame:host.bounds];
            fx.identifier = kNiGlassPanelIdentifier;
            fx.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
            [host addSubview:fx positioned:NSWindowBelow relativeTo:webView];
        }
        fx.frame = host.bounds;
        // Blur what's behind the panel (the call, the desktop).
        fx.blendingMode = NSVisualEffectBlendingModeBehindWindow;
        fx.material = NSVisualEffectMaterialUnderWindowBackground;
        // Stay glass while Native Intelligence isn't the active app: the panel's whole job is
        // to float over the user's call window.
        fx.state = NSVisualEffectStateActive;
        if (appearance == NI_BACKDROP_APPEARANCE_DARK) {
            fx.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        } else if (appearance == NI_BACKDROP_APPEARANCE_LIGHT) {
            fx.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
        } else {
            fx.appearance = nil;
        }
        fx.maskImage = ni_rounded_mask((CGFloat)fmax(0.0, corner_radius));
        [window invalidateShadow];
        return NI_BACKDROP_OK;
    }
}
