import CoreText
import UIKit

enum Surface: String, CaseIterable, Sendable {
    case system, paper, sepia, night
}

/// The chosen surface, carried in the trait collection so every dynamic colour
/// re-resolves when it changes. Paper and sepia are both `.light`, so a style
/// override alone repaints nothing when the reader moves between them.
struct SurfaceTrait: UITraitDefinition {
    static let defaultValue: Surface? = nil
    static let name = "Surface"
    static let identifier = "nyc.readthebible.surface"
    static let affectsColorAppearance = true
}

extension UITraitCollection {
    var surfaceOverride: Surface? { self[SurfaceTrait.self] }
}

extension UIMutableTraits {
    var surfaceOverride: Surface? {
        get { self[SurfaceTrait.self] }
        set { self[SurfaceTrait.self] = newValue }
    }
}

enum ReadingFont: String, CaseIterable, Codable {
    case crimsonPro = "crimson-pro"
    case ebGaramond = "eb-garamond"
    case lora
    case cardo
    case lexend

    var title: String {
        switch self {
        case .crimsonPro: "Crimson Pro"
        case .ebGaramond: "EB Garamond"
        case .lora: "Lora"
        case .cardo: "Cardo"
        case .lexend: "Lexend"
        }
    }

    var postScriptName: String {
        switch self {
        case .crimsonPro: "CrimsonPro-Regular"
        case .ebGaramond: "EBGaramond-Regular"
        case .lora: "Lora-Regular"
        case .cardo: "Cardo-Regular"
        case .lexend: "Lexend-Regular"
        }
    }

    var baseSize: CGFloat { self == .lora || self == .lexend ? 17 : 19 }

    /// The face to load before any weight axis is set.
    ///
    /// Four of the five families are one variable file each, and the axis in
    /// the file carries the whole range the web declares. Cardo has no axis —
    /// it is two static faces, the same pair the web serves — so its bold
    /// companion stands in above 500, which is where CSS's own matching gives
    /// up on the regular and takes the next face up.
    func postScriptName(at weight: Int) -> String {
        self == .cardo && weight > 500 ? "Cardo-Bold" : postScriptName
    }

    /// This family at a CSS weight, at its design size — unscaled, so a caller
    /// that wants Dynamic Type still runs it through `UIFontMetrics`.
    ///
    /// The control offers 300–600 whatever the family, exactly as the web's
    /// does; a weight past the ends of the file's axis is clamped into it, so
    /// Lora and EB Garamond stand still under 400 rather than hiding a step.
    func font(size: CGFloat, weight: Int) -> UIFont {
        Theme.face(postScriptName(at: weight), size: size, weight: weight)
    }
}

enum Theme {
    /// Every dynamic colour asks for the surface, and on "System" it asks once
    /// per resolution — several hundred times a paint. The defaults read and the
    /// string parse behind it are held here and dropped whenever it is set.
    nonisolated(unsafe) private static var surfaceCache: Surface?

    /// `wght`, the OpenType weight axis, as CoreText reports its tag: the four
    /// characters read as one integer, 2003265652.
    private static let weightAxisIdentifier = 0x77676874

    /// Each bundled face's `wght` range, or `nil` where it has no axis. The
    /// answer is a property of the file, so it is read once: reading paints
    /// this font on every run of every verse.
    nonisolated(unsafe) private static var weightAxisCache: [String: ClosedRange<CGFloat>?] = [:]

    static var surface: Surface {
        get {
            if let surfaceCache { return surfaceCache }
            let value = Surface(rawValue: UserDefaults.standard.string(forKey: "surface") ?? "system") ?? .system
            surfaceCache = value
            return value
        }
        set {
            surfaceCache = newValue
            UserDefaults.standard.set(newValue.rawValue, forKey: "surface")
            // A reader choosing a surface is watching the page it is about to
            // change, so the change is dissolved rather than thrown.
            applyAppearance(crossfading: true)
        }
    }

    static var resolvedSurface: Surface { resolved(UITraitCollection.current) }

    /// The surface a view is painted in: its own trait override when it has one,
    /// otherwise the saved choice, otherwise the system style.
    static func resolved(_ traits: UITraitCollection) -> Surface {
        let chosen = traits.surfaceOverride ?? surface
        if chosen != .system { return chosen }
        return traits.userInterfaceStyle == .dark ? .night : .paper
    }

    static var ink: UIColor { dynamic(paper: .black, sepia: 0x241A10, night: 0xECECEC) }
    static var paper: UIColor { dynamic(paper: .white, sepia: 0xF6ECD9, night: 0x111111) }
    static var muted: UIColor { dynamic(paper: 0x575757, sepia: 0x5C4630, night: 0x9C9C9C) }
    static var faint: UIColor { dynamic(paper: 0x8B8B8B, sepia: 0x8A7050, night: 0x757575) }
    static var field: UIColor { dynamic(paper: 0xC9C9C9, sepia: 0xC8AE86, night: 0x3A3A3A) }
    static var rule: UIColor { dynamic(paper: 0xE3E3E3, sepia: 0xE0CFAE, night: 0x2A2A2A) }
    static var hair: UIColor { dynamic(paper: 0xF0F0F0, sepia: 0xEEE2C8, night: 0x1D1D1D) }

    /// The dim behind a sheet. Sepia gets its own ink rather than black.
    static var scrim: UIColor {
        UIColor { traits in
            switch resolved(traits) {
            case .sepia: UIColor(hex: 0x241A10).withAlphaComponent(0.38)
            case .night: UIColor.black.withAlphaComponent(0.62)
            default: UIColor.black.withAlphaComponent(0.36)
            }
        }
    }

    /// The scrim opacity while a sheet is lifted so the reading can be seen changing.
    static let liftedDim: CGFloat = 0.42

    static let sheetEase = UICubicTimingParameters(controlPoint1: CGPoint(x: 0.32, y: 0.72), controlPoint2: CGPoint(x: 0, y: 1))

    static var motion: Bool { !UIAccessibility.isReduceMotionEnabled }

    static func sheetAnimator(_ duration: TimeInterval, _ animations: @escaping () -> Void) -> UIViewPropertyAnimator {
        let animator = UIViewPropertyAnimator(duration: duration, timingParameters: sheetEase)
        animator.addAnimations(animations)
        return animator
    }

    /// `tabular` is the type ladder's `font-variant-numeric: tabular-nums`
    /// (DESIGN.md): a numeric readout that changes every half second must not
    /// re-flow the label around it.
    static func ui(_ size: CGFloat = 15, weight: UIFont.Weight = .regular, tabular: Bool = false) -> UIFont {
        var font = face("Lexend-Regular", size: size, weight: weight >= .semibold ? 600 : 400)
        if tabular {
            let settings: [[UIFontDescriptor.FeatureKey: Int]] = [
                [.type: kNumberSpacingType, .selector: kMonospacedNumbersSelector],
            ]
            font = UIFont(descriptor: font.fontDescriptor.addingAttributes([.featureSettings: settings]), size: size)
        }
        return UIFontMetrics.default.scaledFont(for: font)
    }

    /// A bundled face set to a CSS weight.
    ///
    /// The weight is written to the OpenType `wght` variation axis, not to a
    /// descriptor's weight trait. A weight trait asks the font system to *match*
    /// a different face in the family, and a descriptor that already names one
    /// (`Lexend-Regular`) has nothing left to match: the trait is dropped and
    /// the Regular comes back at every setting. That is what the reading went
    /// through, which is why the weight control moved a number and changed
    /// nothing on screen, in all five families rather than only in Lexend.
    static func face(_ postScriptName: String, size: CGFloat, weight: Int) -> UIFont {
        guard let base = UIFont(name: postScriptName, size: size) else {
            return .systemFont(ofSize: size, weight: weight > 500 ? .semibold : .regular)
        }
        guard let axis = weightAxis(of: base) else { return base }
        let value = min(axis.upperBound, max(axis.lowerBound, CGFloat(weight)))
        let variation = [weightAxisIdentifier: value]
        let descriptor = base.fontDescriptor.addingAttributes([
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): variation,
        ])
        return UIFont(descriptor: descriptor, size: size)
    }

    /// The `wght` axis of a bundled face, read from the file once and kept.
    /// A static face (Cardo) has none, and is returned as it was loaded.
    private static func weightAxis(of font: UIFont) -> ClosedRange<CGFloat>? {
        if let cached = weightAxisCache[font.fontName] { return cached }
        let axes = CTFontCopyVariationAxes(font) as? [[CFString: Any]] ?? []
        let axis = axes.first { ($0[kCTFontVariationAxisIdentifierKey] as? Int) == weightAxisIdentifier }
        var range: ClosedRange<CGFloat>?
        if let axis,
           let low = axis[kCTFontVariationAxisMinimumValueKey] as? CGFloat,
           let high = axis[kCTFontVariationAxisMaximumValueKey] as? CGFloat, low <= high {
            range = low...high
        }
        weightAxisCache[font.fontName] = range
        return range
    }

    static func reading() -> UIFont {
        let saved = ReadingFont(rawValue: UserDefaults.standard.string(forKey: "readingFont") ?? "crimson-pro") ?? .crimsonPro
        let offset = CGFloat(UserDefaults.standard.integer(forKey: "readingSize"))
        let font = saved.font(size: saved.baseSize + offset, weight: readingWeight)
        return UIFontMetrics(forTextStyle: .body).scaledFont(for: font)
    }

    /// The reader's chosen weight, clamped to what the control offers so a
    /// stale or hand-written default cannot ask for something absurd.
    static var readingWeight: Int {
        min(600, max(300, UserDefaults.standard.object(forKey: "readingWeight") as? Int ?? 400))
    }

    static var readingLeading: CGFloat { CGFloat(UserDefaults.standard.object(forKey: "readingLeading") as? Int ?? 31) }

    /// Repaints every window in the chosen surface. `crossfading` holds the page
    /// the reader is looking at over the change for a moment and fades it off:
    /// every colour in the app moves at once, and a hard cut between two of them
    /// reads as a flash rather than as an answer.
    static func applyAppearance(crossfading: Bool = false) {
        // Anything that reaches the defaults behind our back — a reset, a
        // restore — is picked up here, on the one path that repaints.
        surfaceCache = nil
        let surface = surface
        let style: UIUserInterfaceStyle = surface == .night ? .dark : (surface == .paper || surface == .sepia ? .light : .unspecified)
        var veils: [UIView] = []
        for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
            for window in scene.windows {
                if crossfading, motion, !window.bounds.isEmpty, let veil = window.snapshotView(afterScreenUpdates: false) {
                    veil.isUserInteractionEnabled = false
                    veil.frame = window.bounds
                    window.addSubview(veil)
                    veils.append(veil)
                }
                window.overrideUserInterfaceStyle = style
                window.traitOverrides.surfaceOverride = surface == .system ? nil : surface
                window.tintColor = ink
            }
        }
        NotificationCenter.default.post(name: .themeChanged, object: nil)
        guard !veils.isEmpty else { return }
        UIView.animate(withDuration: 0.28, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            veils.forEach { $0.alpha = 0 }
        } completion: { _ in
            veils.forEach { $0.removeFromSuperview() }
        }
    }

    private static func dynamic(paper: UIColor, sepia: Int, night: Int) -> UIColor {
        UIColor { traits in
            switch resolved(traits) {
            case .sepia: UIColor(hex: sepia)
            case .night: UIColor(hex: night)
            default: paper
            }
        }
    }

    private static func dynamic(paper: Int, sepia: Int, night: Int) -> UIColor {
        dynamic(paper: UIColor(hex: paper), sepia: sepia, night: night)
    }
}

extension UIColor {
    convenience init(hex: Int) {
        self.init(red: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}

extension Notification.Name {
    static let themeChanged = Notification.Name("themeChanged")
    static let profileChanged = Notification.Name("profileChanged")
    static let readingPreferencesChanged = Notification.Name("readingPreferencesChanged")
}
