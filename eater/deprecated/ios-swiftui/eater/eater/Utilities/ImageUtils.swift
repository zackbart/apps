import UIKit

/// Photo preparation for meal analysis.
///
/// A 12MP capture is ~45MB once decoded, and the pipeline (decode → downscale →
/// JPEG encode → base64) holds several copies at once. All of it used to run on the
/// main actor — the PhotosPicker handler, the camera delegate, and `MealService`
/// (which is `@MainActor`) — so picking a photo stalled the UI for the whole thing.
///
/// Every step here runs on a detached task and each UIKit stage is wrapped in an
/// `autoreleasepool`, so the large intermediates are freed at the end of the
/// operation instead of at the next main-runloop drain. Only the final JPEG `Data`
/// (or base64 `String`) crosses back to the caller.
/// Everything here is explicitly `nonisolated`: the target defaults to `MainActor`
/// isolation, which would otherwise pull the work straight back onto the thread we are
/// trying to keep free.
nonisolated enum ImageUtils {
    /// Longest-edge cap for an analysis upload.
    static let maxAnalysisDimension: CGFloat = 1400
    private static let jpegQuality: CGFloat = 0.8

    /// Decode `data`, downscale, and re-encode as JPEG — all off the main actor.
    static func prepareForAnalysis(_ data: Data, maxDimension: CGFloat = maxAnalysisDimension) async -> Data? {
        await Task.detached(priority: .userInitiated) {
            autoreleasepool {
                guard let image = UIImage(data: data) else { return nil }
                return render(image, maxDimension: maxDimension)
            }
        }.value
    }

    /// Downscale an already-decoded image (camera capture) and encode as JPEG,
    /// off the main actor.
    static func prepareForAnalysis(_ image: UIImage, maxDimension: CGFloat = maxAnalysisDimension) async -> Data? {
        await Task.detached(priority: .userInitiated) {
            autoreleasepool { render(image, maxDimension: maxDimension) }
        }.value
    }

    /// Base64-encode off the main actor. A 4MB JPEG becomes a ~5.5MB string, which is
    /// not work the UI should be blocked on.
    static func base64(_ data: Data) async -> String {
        await Task.detached(priority: .userInitiated) { data.base64EncodedString() }.value
    }

    /// Downscale so the longest edge is at most `maxDimension` points, then encode as
    /// JPEG. Returns nil if encoding fails.
    private static func render(_ image: UIImage, maxDimension: CGFloat) -> Data? {
        let size = image.size
        let scale = min(1.0, maxDimension / max(size.width, size.height))
        let newSize = CGSize(width: size.width * scale, height: size.height * scale)

        let renderer = UIGraphicsImageRenderer(size: newSize)
        let resized = renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: newSize))
        }
        return resized.jpegData(compressionQuality: jpegQuality)
    }
}
