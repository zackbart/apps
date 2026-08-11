import UIKit

final class AppearanceViewController: SheetViewController {
    private let profile: BootstrapProfile?
    private let onChange: (String?) -> Void
    private var selectedTranslation: String?

    init(profile: BootstrapProfile?, onChange: @escaping (String?) -> Void) {
        self.profile = profile
        self.onChange = onChange
        selectedTranslation = profile?.translationPreference
        super.init(title: "Reading appearance", heightRatio: 0.80)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        setLightDim(true)
        addTranslation()
        addSurface()
        addTypeface()
        addTextControls()
        let done = ActionButton("Done")
        done.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(done)
    }

    private func sectionLabel(_ text: String) -> UILabel {
        let label = UILabel.label(text.uppercased(), font: Theme.ui(11), color: Theme.faint)
        label.letterSpacing(0.12)
        return label
    }

    private func addTranslation() {
        contentStack.addArrangedSubview(sectionLabel("Bible version"))
        let row = RowButton(name: "Version", note: "Used for reading and delivery", value: selectedTranslation?.uppercased())
        let group = GroupView(); group.addRow(row); contentStack.addArrangedSubview(group)
        row.addAction(UIAction { [weak self, weak row] _ in
            guard let self else { return }
            let ids = ["bsb", "csb", "esv", "nasb", "niv", "nlt", "kjv", "asv", "web"]
            let names = ["Berean Standard Bible", "Christian Standard Bible", "English Standard Version", "New American Standard Bible", "New International Version", "New Living Translation", "King James Version", "American Standard Version", "World English Bible"]
            let sheet = ChoiceSheetViewController(title: "Bible version", choices: Array(zip(ids, names)), selected: self.selectedTranslation) { choice in
                self.selectedTranslation = choice
                row?.valueLabel.text = choice.uppercased()
                self.onChange(choice)
                Task { try? await APIClient.shared.savePreference(translation: choice) }
            }
            self.present(sheet, animated: false)
        }, for: .touchUpInside)
    }

    private func addSurface() {
        contentStack.addArrangedSubview(sectionLabel("Surface"))
        let control = PillSegmentedControl(items: ["System", "Paper", "Sepia", "Night"])
        control.selectedSegmentIndex = Surface.allCases.firstIndex(of: Theme.surface) ?? 0
        control.addAction(UIAction { sender in
            guard let control = sender.sender as? UISegmentedControl else { return }
            Theme.surface = Surface.allCases[control.selectedSegmentIndex]
        }, for: .valueChanged)
        contentStack.addArrangedSubview(control)
    }

    private func addTypeface() {
        contentStack.addArrangedSubview(sectionLabel("Typeface"))
        let current = ReadingFont(rawValue: UserDefaults.standard.string(forKey: "readingFont") ?? "crimson-pro") ?? .crimsonPro
        let sheetButton = RowButton(name: current.title, note: "Tap to choose a reading face", value: "⌄")
        let group = GroupView(); group.addRow(sheetButton); contentStack.addArrangedSubview(group)
        sheetButton.nameLabel.font = UIFont(name: current.postScriptName, size: 18) ?? Theme.ui(18)
        sheetButton.addAction(UIAction { [weak self, weak sheetButton] _ in
            guard let self else { return }
            let currentID = UserDefaults.standard.string(forKey: "readingFont")
            let choices = ReadingFont.allCases.map { ($0.rawValue, $0.title) }
            self.present(ChoiceSheetViewController(title: "Typeface", choices: choices, selected: currentID) { choice in
                let font = ReadingFont(rawValue: choice) ?? .crimsonPro
                UserDefaults.standard.set(choice, forKey: "readingFont")
                sheetButton?.nameLabel.text = font.title
                sheetButton?.nameLabel.font = UIFont(name: font.postScriptName, size: 18) ?? Theme.ui(18)
                self.onChange(nil)
                Task { try? await APIClient.shared.savePreference(font: font) }
            }, animated: false)
        }, for: .touchUpInside)
    }

    private func addTextControls() {
        let controls = UIStackView.horizontal(spacing: 14)
        controls.distribution = .fillEqually
        controls.addArrangedSubview(stepper(title: "Text size", key: "readingSize", min: -2, max: 6, step: 1) { value in "\(Int(Theme.reading().pointSize))px" })
        controls.addArrangedSubview(stepper(title: "Weight", key: "readingWeight", min: 300, max: 600, step: 50) { "\($0)" })
        contentStack.addArrangedSubview(controls)
        contentStack.addArrangedSubview(sectionLabel("Line spacing"))
        let leading = PillSegmentedControl(items: ["Snug", "Normal", "Loose"])
        let current = UserDefaults.standard.object(forKey: "readingLeading") as? Int ?? 31
        leading.selectedSegmentIndex = [24, 28, 32].firstIndex(of: current) ?? 2
        leading.addAction(UIAction { [weak self] action in
            let control = action.sender as! UISegmentedControl
            UserDefaults.standard.set([24, 28, 32][control.selectedSegmentIndex], forKey: "readingLeading")
            self?.onChange(nil)
        }, for: .valueChanged)
        contentStack.addArrangedSubview(leading)
    }

    private func stepper(title: String, key: String, min: Int, max: Int, step: Int, format: @escaping (Int) -> String) -> UIView {
        let wrapper = UIStackView.vertical(spacing: 7)
        wrapper.addArrangedSubview(sectionLabel(title))
        let minus = UIButton(type: .system), plus = UIButton(type: .system)
        minus.setTitle("−", for: .normal); plus.setTitle("+", for: .normal)
        let value = UILabel.label(font: Theme.ui(13)); value.textAlignment = .center
        var number = UserDefaults.standard.object(forKey: key) as? Int ?? (key == "readingWeight" ? 400 : 0)
        value.text = format(number)
        func apply(_ delta: Int) {
            number = Swift.min(max, Swift.max(min, number + delta))
            UserDefaults.standard.set(number, forKey: key)
            value.text = format(number)
            onChange(nil)
        }
        minus.addAction(UIAction { _ in apply(-step) }, for: .touchUpInside)
        plus.addAction(UIAction { _ in apply(step) }, for: .touchUpInside)
        let row = UIStackView.horizontal([minus, value, plus])
        row.distribution = .fillEqually
        row.layer.borderWidth = 1 / UIScreen.main.scale; row.layer.borderColor = Theme.rule.cgColor; row.layer.cornerRadius = 10
        row.heightAnchor.constraint(equalToConstant: 40).isActive = true
        wrapper.addArrangedSubview(row)
        return wrapper
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
