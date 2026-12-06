import AuthenticationServices
import SwiftUI
import UIKit

final class CredentialProviderViewController: ASCredentialProviderViewController {
    private let model = PickerModel()
    private var completed = false

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        model.cancel = { [weak self] in self?.cancelRequest(code: .userCanceled) }
        model.complete = { [weak self] pick in self?.complete(pick) }
        model.finish = { [weak self] in
            guard let self, !self.completed else { return }
            self.completed = true
            self.model.closeAndWipe()
            self.extensionContext.completeExtensionConfigurationRequest()
        }
        let host = UIHostingController(rootView: PickerView(model: model))
        host.overrideUserInterfaceStyle = .dark
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        model.appear()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if !completed {
            model.closeAndWipe()
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        let cleanup = model
        Task { @MainActor in cleanup.closeAndWipe() }
    }

    @objc private func handleBackground() {
        cancelRequest(code: .userCanceled)
    }

    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        completed = false
        let destinations = serviceIdentifiers.map(AutoFillMatcher.parseRequest)
        model.start(.passwords(destinations: destinations))
    }

    override func prepareOneTimeCodeCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        completed = false
        let destinations = serviceIdentifiers.map(AutoFillMatcher.parseRequest)
        model.start(.oneTimeCodes(destinations: destinations))
    }

    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        // Every AutoFill release requires biometric authentication in the extension UI.
        extensionContext.cancelRequest(withError: ASExtensionError(.userInteractionRequired))
    }

    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
        completed = false
        guard let (vaultID, itemID) = AutoFillIdentities.parse(credentialRequest.credentialIdentity.recordIdentifier) else {
            cancelRequest(code: .credentialIdentityNotFound)
            return
        }
        let destination = AutoFillMatcher.parseRequest(credentialRequest.credentialIdentity.serviceIdentifier)
        if credentialRequest is ASOneTimeCodeCredentialRequest {
            model.start(.one(vaultID: vaultID, itemID: itemID, destination: destination, kind: .oneTimeCode))
        } else if credentialRequest is ASPasswordCredentialRequest {
            model.start(.one(vaultID: vaultID, itemID: itemID, destination: destination, kind: .password))
        } else {
            cancelRequest(code: .failed)
        }
    }

    override func prepareInterfaceForExtensionConfiguration() {
        completed = false
        model.start(.configuration)
    }

    private func cancelRequest(code: ASExtensionError.Code) {
        guard !completed else { return }
        completed = true
        model.closeAndWipe()
        extensionContext.cancelRequest(withError: ASExtensionError(code))
    }

    private func complete(_ pick: PickerModel.Pick) {
        guard !completed else { return }
        completed = true
        model.closeAndWipe()
        switch pick {
        case let .password(user, password):
            extensionContext.completeRequest(withSelectedCredential: ASPasswordCredential(user: user, password: password))
        case let .oneTimeCode(code):
            extensionContext.completeOneTimeCodeRequest(using: ASOneTimeCodeCredential(code: code))
        case .failed:
            extensionContext.cancelRequest(withError: ASExtensionError(.failed))
        }
    }
}
