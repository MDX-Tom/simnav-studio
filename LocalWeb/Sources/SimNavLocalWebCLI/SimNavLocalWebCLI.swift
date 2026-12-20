import SimNavLocalWeb

@main
enum SimNavLocalWebCLI {
#if os(macOS) && canImport(AppKit)
    @MainActor static func main() {
        SimNavLocalWebMain.run()
    }
#else
    static func main() async throws {
        try await SimNavLocalWebMain.run()
    }
#endif
}
