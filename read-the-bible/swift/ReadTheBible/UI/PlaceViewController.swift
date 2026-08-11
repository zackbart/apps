import UIKit

final class PlaceViewController: SheetViewController {
    private let payload: ReadingsPayload
    private let onSave: (ReadingsPayload) -> Void
    private let shiftLabel = UILabel.label("Today", font: Theme.ui(17, weight: .semibold))
    private var shift = 0

    init(payload: ReadingsPayload, onSave: @escaping (ReadingsPayload) -> Void) {
        self.payload = payload; self.onSave = onSave
        super.init(title: "Adjust your place")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        contentStack.addArrangedSubview(UILabel.label(payload.plan?.name, font: Theme.ui(13), color: Theme.muted))
        contentStack.addArrangedSubview(UILabel.label("Missed a day, or read ahead? Stage the change here. Tomorrow continues from the place you save.", font: Theme.ui(), color: Theme.muted, lines: 0))
        let back = UIButton(type: .system), forward = UIButton(type: .system)
        back.setTitle("←", for: .normal); forward.setTitle("→", for: .normal)
        let center = UIStackView.vertical([shiftLabel, UILabel.label("in your reading plan", font: Theme.ui(11), color: Theme.faint)], spacing: 2)
        center.alignment = .center
        let row = UIStackView.horizontal([back, center, forward])
        row.distribution = .equalCentering; row.alignment = .center; row.heightAnchor.constraint(equalToConstant: 88).isActive = true
        contentStack.addArrangedSubview(row)
        back.addAction(UIAction { [weak self] _ in self?.change(-1) }, for: .touchUpInside)
        forward.addAction(UIAction { [weak self] _ in self?.change(1) }, for: .touchUpInside)
        let save = ActionButton("No change")
        save.isEnabled = false
        save.addAction(UIAction { [weak self, weak save] _ in
            guard let self, let plan = payload.plan, shift != 0 else { return }
            save?.isEnabled = false; save?.configuration?.title = "Saving…"
            Task { @MainActor in
                do {
                    let result = try await APIClient.shared.adjustProgress(days: self.shift, planID: plan.id, revision: self.payload.planRevision)
                    self.onSave(result); self.close()
                } catch {
                    self.showError(error)
                    save?.isEnabled = true
                    save?.configuration?.title = "Save place"
                    if case APIError.conflict = error {
                        if let refreshed = try? await APIClient.shared.readings() { self.onSave(refreshed); self.close() }
                    }
                }
            }
        }, for: .touchUpInside)
        footer.addArrangedSubview(save)
        let cancel = UIButton(type: .system); cancel.setTitle("Cancel", for: .normal); cancel.addTarget(self, action: #selector(close), for: .touchUpInside)
        footer.addArrangedSubview(cancel)
        save.tag = 700
    }

    private func change(_ delta: Int) {
        shift = max(-payload.rewindAvailable, min(3650, shift + delta))
        shiftLabel.text = shift == 0 ? "Today" : (shift > 0 ? "\(shift) day\(shift == 1 ? "" : "s") ahead" : "\(-shift) day\(shift == -1 ? "" : "s") back")
        let save = footer.viewWithTag(700) as? UIButton
        save?.isEnabled = shift != 0
        save?.configuration?.title = shift == 0 ? "No change" : "Save place"
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}
