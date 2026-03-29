import Foundation
import FirebaseFirestore

@Observable @MainActor
final class BurnService {
    var todayBurns: [Burn] = []
    var allBurns: [Burn] = []

    private var db: Firestore { Firestore.firestore() }
    private var listener: ListenerRegistration?

    func listenToBurns(userId: String) {
        listener?.remove()
        listener = db.collection("burns")
            .whereField("userId", isEqualTo: userId)
            .order(by: "createdAt", descending: true)
            .addSnapshotListener { [weak self] snapshot, error in
                Task { @MainActor in
                    guard let self else { return }
                    if let error {
                        // Log but don't surface to UI for listeners
                        print("BurnService listener error: \(error.localizedDescription)")
                        return
                    }
                    guard let snapshot else { return }
                    let burns = snapshot.documents.compactMap { doc in
                        try? doc.data(as: Burn.self)
                    }
                    self.allBurns = burns
                    self.updateTodayBurns()
                }
            }
    }

    func stopListening() {
        listener?.remove()
        listener = nil
    }

    private func updateTodayBurns() {
        let (start, end) = DayBoundary.todayQueryRange()
        todayBurns = allBurns.filter { burn in
            burn.createdAt >= start && burn.createdAt < end
        }
    }

    var todayActivityCalories: Int {
        todayBurns.reduce(0) { $0 + $1.calories }
    }
}
