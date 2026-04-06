import UIKit

enum ImageUtils {
    /// Downscale an image so its longest edge is at most `maxDimension` pixels,
    /// then encode as JPEG at the given quality. Returns nil if encoding fails.
    static func resizeForAnalysis(_ image: UIImage, maxDimension: CGFloat = 1400) -> Data? {
        let size = image.size
        let scale = min(1.0, maxDimension / max(size.width, size.height))
        let newSize = CGSize(width: size.width * scale, height: size.height * scale)

        let renderer = UIGraphicsImageRenderer(size: newSize)
        let resized = renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: newSize))
        }
        return resized.jpegData(compressionQuality: 0.8)
    }
}
