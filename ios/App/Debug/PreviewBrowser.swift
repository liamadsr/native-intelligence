#if DEBUG
import Foundation

extension PreviewServer {
    static let browserPages: [String: [AppRoute]] = ["PhBrowOpen": [.browser], "PhBrowYou": [.browser], "PhBrowSign": [.browser]]

    /// A made-up grower's website, in the place of the live picture.
    static func website(_ inside: String, name: String, side: String, fills: Bool, middle: Bool) -> String {
        """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        html,body{margin:0;height:100%;overflow:hidden;background:#fbfaf6}
        .wsite{position:absolute;left:\(middle ? "calc(50vw - 80vh)" : "0");top:0;width:640px;height:400px;box-sizing:border-box;padding:0 36px;background:#fbfaf6;color:#26301f;font:400 15px/22px -apple-system,sans-serif;white-space:nowrap;transform-origin:0 0;
        transform:scale(calc(\(fills ? "100vh / 400px" : "100vw / 640px")))}
        header{display:flex;gap:24px;align-items:center;height:58px;margin:0 -36px 22px;padding:0 36px;background:#2f4a2c;color:#eef3e6;font-size:14px}header b{margin-right:auto;font-size:19px;font-weight:600}
        h4{margin:0 0 6px;font-size:27px;line-height:34px;font-weight:600}p{margin:0 0 16px;color:#5d6a53}table{width:100%;border-collapse:collapse}td{padding:12px 10px;border-top:1px solid #dfe2d3;font-size:16px}td:last-child{text-align:right;font-weight:600}.hot td{background:#e8efff}
        .wlog{width:330px;margin:0 auto}label{display:block;margin:10px 0 5px;font-size:13px}.in{display:block;height:38px;box-sizing:border-box;padding:0 12px;border:1px solid #c9cdbc;border-radius:8px;background:#fff;font-style:normal;line-height:36px}.on{border:2px solid #2f6bff}
        u{display:block;height:40px;margin-top:16px;border-radius:8px;background:#2f4a2c;color:#fff;text-align:center;line-height:40px;text-decoration:none}
        </style></head><body><div class="wsite"><header><b>\(name)</b>\(side)</header>\(inside)</div></body></html>
        """
    }

    static let farm = """
    <h4>June peonies, by the stem</h4><p>Cut to order. Picked up or delivered on Tuesdays and Fridays.</p>
    <table><tr class="hot"><td>Coral Charm</td><td>400 to 799 stems</td><td>$2.85</td></tr><tr><td>Sarah Bernhardt</td><td>400 to 799 stems</td><td>$2.60</td></tr>
    <tr><td>Bowl of Cream</td><td>400 to 799 stems</td><td>$3.05</td></tr><tr><td>Red Charm</td><td>Sold out for June</td><td></td></tr></table>
    """
    static let signInPage = #"<div class="wlog"><h4>Sign in to see prices</h4><label>Email</label><i class="in">alex@fernhillflowers.example</i><label>Password</label><i class="in on"></i><u>Sign in</u></div>"#
}

extension BrowserWatch {
    func showPreview(_ page: String) {
        guard page.hasPrefix("PhBrow") || page == "PhMyAgent" else { return }
        let signing = page == "PhBrowSign", mine = signing || page == "PhBrowYou"
        let site = signing ? PreviewServer.website(PreviewServer.signInPage, name: "Bright Acre", side: "<span>Wholesale</span>", fills: true, middle: true)
            : PreviewServer.website(PreviewServer.farm, name: "Hollis Farm", side: "<span>Flowers</span><span>June list</span><span>Visit</span><span>Contact</span>", fills: mine, middle: false)
        setPreview(BrowserState(status: .running, busy: true, driving: mine), window: page == "PhBrowAway" ? .away : page == "PhMyAgent" ? .none : .small,
                   signIn: signing ? SignIn(card: "sign", site: "brightacre.example") : nil, page: site)
    }
}
#endif
