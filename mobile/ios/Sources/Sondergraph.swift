import SwiftUI
import SafariServices
import UniformTypeIdentifiers

@main
struct Sondergraph: App {
    var body: some Scene { WindowGroup { Launcher() } }
}

struct MobileFile: FileDocument {
    static var readableContentTypes: [UTType] { [.json] }
    var data = Data()
    init() {}
    init(configuration: ReadConfiguration) throws {
        data = configuration.file.regularFileContents ?? Data()
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

struct Destination: Identifiable {
    let id = UUID()
    let url: URL
}

struct Launcher: View {
    @AppStorage("server") private var server = "sondergraph.lenerva.com"
    @State private var sites = UserDefaults.standard.stringArray(forKey: "sites") ?? []
    @State private var remote: Destination?
    @State private var file: URL?
    @State private var importing = false
    @State private var exporting = false
    @State private var error = ""

    func connect(_ input: String) {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: text.contains("://") ? text : "https://" + text),
              url.scheme == "https", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path(percentEncoded: true).range(of: #"^(/|/hub|/community/?|/(community|workspace)/[a-z0-9-]{3,48}/?)?$"#,
                                                    options: .regularExpression) != nil
        else { error = "Enter an HTTPS server or family link."; return }
        error = ""
        if !sites.contains(url.absoluteString) {
            sites.insert(url.absoluteString, at: 0)
            UserDefaults.standard.set(sites, forKey: "sites")
        }
        server = url.absoluteString
        remote = Destination(url: url)
    }

    var body: some View {
        NavigationStack {
            if let url = file {
                LocalDocument(url: url, connect: connect)
                    .navigationTitle("Local workspace").navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarLeading) {
                            Button("‹ Sites") { file = nil }
                        }
                    }
            } else {
                List {
                    Section("Server or family") {
                        TextField("Server", text: $server).textInputAutocapitalization(.never)
                            .autocorrectionDisabled().keyboardType(.URL)
                        Button("Connect and remember") { connect(server) }
                        Button("Open Vasaikers family") { connect("https://vasaikers.com") }
                    }
                    if !sites.isEmpty {
                        Section("Saved sites") {
                            ForEach(sites, id: \.self) { site in Button(site) { connect(site) } }
                                .onDelete { offsets in
                                    sites.remove(atOffsets: offsets)
                                    UserDefaults.standard.set(sites, forKey: "sites")
                                }
                        }
                    }
                    Section("On this device") {
                        Button("Open local workspace") {
                            do {
                                let folder = try FileManager.default.url(for: .applicationSupportDirectory,
                                    in: .userDomainMask, appropriateFor: nil, create: true)
                                file = folder.appendingPathComponent("workspace.json")
                            } catch { self.error = error.localizedDescription }
                        }
                        Button("New workspace in Files…") { exporting = true }
                        Button("Open workspace in Files…") { importing = true }
                    }
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                }.navigationTitle("Sondergraph")
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { result in
            do { file = try result.get() } catch { self.error = error.localizedDescription }
        }
        .fileExporter(isPresented: $exporting, document: MobileFile(), contentType: .json,
                      defaultFilename: "Sondergraph") { result in
            do { file = try result.get() } catch { self.error = error.localizedDescription }
        }
        .sheet(item: $remote) { site in Hosted(url: site.url).ignoresSafeArea() }
    }
}

// A hosted site has no script channel to the selected document.
struct Hosted: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
