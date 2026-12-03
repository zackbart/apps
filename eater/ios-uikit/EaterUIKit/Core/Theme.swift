import UIKit

enum EaterTheme {
    static let forest = UIColor(hex: 0x2D6B3F)
    static let cream = UIColor(hex: 0xF5F0E8)
    static let card = UIColor(hex: 0xFFFDF9)
    static let ink = UIColor(hex: 0x2C2720)
    static let muted = UIColor(hex: 0xECE5D8)
    static let secondary = UIColor(hex: 0x706A5E)
    static let border = UIColor(hex: 0xDDD5C8)
    static let coral = UIColor(hex: 0xC75A3A)
    static let success = UIColor(hex: 0x3A8A5C)
    static let protein = UIColor(hex: 0xC07048)
    static let carbs = UIColor(hex: 0x4A8A6A)
    static let fat = UIColor(hex: 0xB89840)

    static func font(_ size: CGFloat, weight: UIFont.Weight = .regular) -> UIFont {
        let base = UIFont.systemFont(ofSize: size, weight: weight)
        return UIFont(descriptor: base.fontDescriptor.withDesign(.rounded) ?? base.fontDescriptor, size: size)
    }

    @MainActor static func apply() {
        let navigation = UINavigationBarAppearance()
        navigation.configureWithDefaultBackground()
        navigation.backgroundEffect = UIBlurEffect(style: .systemUltraThinMaterial)
        navigation.backgroundColor = card.withAlphaComponent(0.94)
        navigation.shadowColor = border.withAlphaComponent(0.5)
        navigation.titleTextAttributes = [.foregroundColor: ink, .font: font(17, weight: .bold)]
        navigation.largeTitleTextAttributes = [.foregroundColor: ink, .font: font(34, weight: .heavy)]
        UINavigationBar.appearance().standardAppearance = navigation
        UINavigationBar.appearance().compactAppearance = navigation
        UINavigationBar.appearance().scrollEdgeAppearance = navigation
        UINavigationBar.appearance().tintColor = forest

        let tab = UITabBarAppearance()
        tab.configureWithDefaultBackground()
        tab.backgroundEffect = UIBlurEffect(style: .systemUltraThinMaterial)
        tab.backgroundColor = card.withAlphaComponent(0.84)
        tab.shadowColor = border.withAlphaComponent(0.7)
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
        UITabBar.appearance().tintColor = forest
        UITabBar.appearance().unselectedItemTintColor = secondary
    }
}

extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}

final class WarmBackgroundView: UIView {
    private let gradient = CAGradientLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        gradient.colors = [EaterTheme.cream.cgColor, UIColor(hex: 0xE8F0E7).cgColor]
        gradient.startPoint = CGPoint(x: 0.08, y: 0)
        gradient.endPoint = CGPoint(x: 1, y: 1)
        layer.insertSublayer(gradient, at: 0)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    override func layoutSubviews() { super.layoutSubviews(); gradient.frame = bounds }
}

class CardView: UIView {
    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = EaterTheme.card
        layer.cornerRadius = 22
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = EaterTheme.border.withAlphaComponent(0.72).cgColor
        layer.shadowColor = EaterTheme.ink.cgColor
        layer.shadowOpacity = 0.06
        layer.shadowRadius = 16
        layer.shadowOffset = CGSize(width: 0, height: 5)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}

extension UIView {
    func pinEdges(to view: UIView, insets: UIEdgeInsets = .zero) {
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            topAnchor.constraint(equalTo: view.topAnchor, constant: insets.top),
            leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: insets.left),
            trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -insets.right),
            bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -insets.bottom),
        ])
    }
}

extension UIViewController {
    func showError(_ error: Error, title: String = "Couldn’t complete that") {
        let alert = UIAlertController(title: title, message: error.localizedDescription, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    func showMessage(_ title: String, message: String? = nil) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Done", style: .default))
        present(alert, animated: true)
    }
}

extension UILabel {
    static func eater(text: String? = nil, size: CGFloat, weight: UIFont.Weight = .regular, color: UIColor = EaterTheme.ink) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = EaterTheme.font(size, weight: weight)
        label.textColor = color
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        return label
    }
}

extension UITextField {
    func setLeftPadding(_ amount: CGFloat) {
        let padding = UIView(frame: CGRect(x: 0, y: 0, width: amount, height: 1))
        leftView = padding
        leftViewMode = .always
    }
}

extension UIButton.Configuration {
    static func eaterPrimary(_ title: String, image: UIImage? = nil) -> UIButton.Configuration {
        var config = UIButton.Configuration.filled()
        config.title = title
        config.image = image
        config.imagePadding = 8
        config.baseBackgroundColor = EaterTheme.forest
        config.baseForegroundColor = .white
        config.cornerStyle = .capsule
        config.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 20, bottom: 14, trailing: 20)
        config.titleTextAttributesTransformer = .init { attributes in
            var result = attributes
            result.font = EaterTheme.font(16, weight: .bold)
            return result
        }
        return config
    }
}

enum Feedback {
    @MainActor static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    @MainActor static func tap() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
}
