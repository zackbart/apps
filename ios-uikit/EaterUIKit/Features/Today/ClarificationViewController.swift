import UIKit

final class ClarificationViewController: UIViewController {
    private let response: MealDraftResponse
    private let draftId: String
    private let completion: (Bool) -> Void
    private var answerFields: [String: UITextField] = [:]
    private let submitButton = UIButton(type: .system)
    private let activity = UIActivityIndicatorView(style: .medium)
    private var resolved = false

    init(response: MealDraftResponse, draftId: String, completion: @escaping (Bool) -> Void) {
        self.response = response
        self.draftId = draftId
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "A quick check"
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.cancel() })
        buildView()
    }

    private func buildView() {
        let background = WarmBackgroundView()
        view.addSubview(background)
        background.pinEdges(to: view)
        let scroll = UIScrollView()
        scroll.contentInsetAdjustmentBehavior = .never
        view.addSubview(scroll)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 16
        scroll.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 18),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -28),
        ])

        let intro = CardView()
        let name = UILabel.eater(text: response.name, size: 22, weight: .heavy)
        let total = UILabel.eater(text: "\(Int(response.calories.rounded())) kcal estimated", size: 14, weight: .semibold, color: EaterTheme.forest)
        let introStack = UIStackView(arrangedSubviews: [name, total])
        introStack.axis = .vertical
        introStack.spacing = 4
        intro.addSubview(introStack)
        introStack.pinEdges(to: intro, insets: UIEdgeInsets(top: 18, left: 18, bottom: 18, right: 18))
        stack.addArrangedSubview(intro)

        for question in response.questions {
            let card = CardView()
            let label = UILabel.eater(text: question.question, size: 16, weight: .bold)
            let field = UITextField()
            field.font = EaterTheme.font(16)
            field.textColor = EaterTheme.ink
            field.text = question.assumed
            field.placeholder = "Your answer"
            field.backgroundColor = EaterTheme.muted
            field.layer.cornerRadius = 13
            field.layer.cornerCurve = .continuous
            field.setLeftPadding(12)
            field.heightAnchor.constraint(equalToConstant: 48).isActive = true
            if !question.options.isEmpty {
                field.inputView = UIView(frame: .zero)
                field.addAction(UIAction { [weak self] _ in self?.showOptions(question, from: field) }, for: .editingDidBegin)
            }
            answerFields[question.id] = field
            let questionStack = UIStackView(arrangedSubviews: [label, field])
            questionStack.axis = .vertical
            questionStack.spacing = 10
            card.addSubview(questionStack)
            questionStack.pinEdges(to: card, insets: UIEdgeInsets(top: 18, left: 18, bottom: 18, right: 18))
            stack.addArrangedSubview(card)
        }

        submitButton.configuration = .eaterPrimary("Save meal", image: UIImage(systemName: "checkmark"))
        submitButton.addTarget(self, action: #selector(submit), for: .touchUpInside)
        let assumptions = UIButton(type: .system)
        assumptions.setTitle("Use the estimates", for: .normal)
        assumptions.setTitleColor(EaterTheme.forest, for: .normal)
        assumptions.titleLabel?.font = EaterTheme.font(15, weight: .bold)
        assumptions.addTarget(self, action: #selector(confirmAssumptions), for: .touchUpInside)
        let controls = UIStackView(arrangedSubviews: [submitButton, assumptions, activity])
        controls.axis = .vertical
        controls.spacing = 12
        controls.alignment = .fill
        stack.addArrangedSubview(controls)
    }

    private func showOptions(_ question: ClarificationQuestion, from field: UITextField) {
        field.resignFirstResponder()
        let sheet = UIAlertController(title: question.question, message: nil, preferredStyle: .actionSheet)
        for option in question.options {
            sheet.addAction(UIAlertAction(title: option, style: .default) { _ in field.text = option })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        sheet.popoverPresentationController?.sourceView = field
        present(sheet, animated: true)
    }

    @objc private func submit() {
        let answers = answerFields.mapValues { $0.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
        resolve(path: "/meals/drafts/\(draftId)/answers", body: DraftAnswersRequest(answers: answers))
    }

    @objc private func confirmAssumptions() {
        setLoading(true)
        Task {
            defer { setLoading(false) }
            do {
                let _: MealDraftResponse = try await AppStore.shared.api.sendWithoutBody("/meals/drafts/\(draftId)/confirm")
                finish()
            } catch { showError(error) }
        }
    }

    private func resolve(path: String, body: DraftAnswersRequest) {
        setLoading(true)
        Task {
            defer { setLoading(false) }
            do {
                let _: MealDraftResponse = try await AppStore.shared.api.send(path, body: body, timeout: 90)
                finish()
            } catch { showError(error) }
        }
    }

    private func finish() {
        resolved = true
        Feedback.success()
        completion(true)
        dismiss(animated: true)
    }

    private func cancel() {
        completion(false)
        dismiss(animated: true)
        Task { let _: MutationResponse? = try? await AppStore.shared.api.sendWithoutBody("/meals/drafts/\(draftId)", method: "DELETE") }
    }

    private func setLoading(_ value: Bool) {
        submitButton.isEnabled = !value
        value ? activity.startAnimating() : activity.stopAnimating()
    }
}
