import SwiftUI

struct MainTabView: View {
    @Environment(AuthService.self) private var auth
    @State private var showingProfile = false

    var body: some View {
        TabView {
            Tab("Today", systemImage: "house.fill") {
                TodayView()
            }

            Tab("History", systemImage: "clock.fill") {
                HistoryView()
            }

            Tab("Activity", systemImage: "flame.fill") {
                ActivityView()
            }
        }
        .tint(.brand)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showingProfile = true } label: {
                    AsyncImage(url: auth.photoURL) { image in
                        image
                            .resizable()
                            .scaledToFill()
                    } placeholder: {
                        Image(systemName: "person.circle.fill")
                            .resizable()
                            .foregroundStyle(.secondary)
                    }
                    .frame(width: 28, height: 28)
                    .clipShape(Circle())
                }
            }
        }
        .sheet(isPresented: $showingProfile) {
            ProfileSheet()
                .presentationDetents([.medium])
        }
    }
}
