import SwiftUI
import UIKit

struct CameraView: View {
    @Binding var imageData: Data?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                CameraRepresentable(imageData: $imageData, dismiss: dismiss)
                    .ignoresSafeArea()
            } else {
                ContentUnavailableView {
                    Label("Camera Unavailable", systemImage: "camera.fill")
                } description: {
                    Text("Use a device with a camera or choose a photo from your library.")
                } actions: {
                    Button("Close") { dismiss() }
                }
                .foregroundStyle(.white)
            }
        }
    }
}

/// Thin UIKit wrapper — UIImagePickerController is still the simplest way
/// to get a camera capture in SwiftUI. Styled to fill the screen cleanly.
private struct CameraRepresentable: UIViewControllerRepresentable {
    @Binding var imageData: Data?
    let dismiss: DismissAction

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.cameraDevice = .rear
        picker.delegate = context.coordinator
        picker.modalPresentationStyle = .fullScreen
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator {
        Coordinator(self)
    }

    class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraRepresentable

        init(_ parent: CameraRepresentable) {
            self.parent = parent
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            // Resize/encode runs detached (see ImageUtils) so the delegate doesn't hold
            // the main thread while a full-resolution capture is re-rendered. The task
            // suspends immediately, so the dismiss below still happens right away.
            if let image = info[.originalImage] as? UIImage {
                let binding = parent
                Task { binding.imageData = await ImageUtils.prepareForAnalysis(image) }
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}

#Preview {
    CameraView(imageData: .constant(nil))
}
