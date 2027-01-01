//
//  dial8WidgetsBundle.swift
//  dial8Widgets
//
//  Bundle containing the Home Screen and Lock Screen widgets, the Control Center /
//  Action Button control, and the recording Live Activity / Dynamic Island.
//

import WidgetKit
import SwiftUI

@main
struct dial8WidgetsBundle: WidgetBundle {
    var body: some Widget {
        NIWidget()
        NILockWidget()
        StartCaptureControl()
        dial8WidgetsLiveActivity()
    }
}
