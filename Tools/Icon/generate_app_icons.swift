import AppKit
import Foundation

struct IconVariant {
    let style: Int
    let assetName: String
    let filePrefix: String
    let webPreviewName: String
    let saturation: CGFloat
    let contrast: CGFloat
    let brightness: CGFloat
    let nightStyle: Bool
}

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let assetsRoot = root.appendingPathComponent("NavPlanner/Support/Assets.xcassets", isDirectory: true)
let webIconRoot = root.appendingPathComponent("NavPlanner/Resources/Web/app-icons", isDirectory: true)

// Active in-app styles (1 = E3-2B default/primary, 2 = E3-2D modern monolith, 3 = E3-2E modern close-up)
let styleMasterURLs: [Int: [Bool: URL]] = [
    1: [
        false: root.appendingPathComponent("Tools/Icon/Sources/style1-day-appstore-master.png"),
        true: root.appendingPathComponent("Tools/Icon/Sources/style1-night-appstore-master.png")
    ],
    2: [
        false: root.appendingPathComponent("Tools/Icon/Sources/style2-day-appstore-master.png"),
        true: root.appendingPathComponent("Tools/Icon/Sources/style2-night-appstore-master.png")
    ],
    3: [
        false: root.appendingPathComponent("Tools/Icon/Sources/style3-day-appstore-master.png"),
        true: root.appendingPathComponent("Tools/Icon/Sources/style3-night-appstore-master.png")
    ]
]

// Archived / backup styles preserved in Tools/Icon/Sources/ but intentionally excluded from App Settings UI:
//   - style4: archived previous shipping Style 2
//   - style5: backup E3-2A (color-aligned sky-sapphire)
let archivedStyleMasterURLs: [Int: [Bool: URL]] = [
    4: [
        false: root.appendingPathComponent("Tools/Icon/Sources/style4-day-appstore-master.png"),
        true: root.appendingPathComponent("Tools/Icon/Sources/style4-night-appstore-master.png")
    ],
    5: [
        false: root.appendingPathComponent("Tools/Icon/Sources/style5-day-appstore-master.png"),
        true: root.appendingPathComponent("Tools/Icon/Sources/style5-night-appstore-master.png")
    ]
]

let iconEntries: [(idiom: String, size: String, scale: String, pixels: Int)] = [
    ("iphone", "20x20", "2x", 40),
    ("iphone", "20x20", "3x", 60),
    ("iphone", "29x29", "2x", 58),
    ("iphone", "29x29", "3x", 87),
    ("iphone", "40x40", "2x", 80),
    ("iphone", "40x40", "3x", 120),
    ("iphone", "60x60", "2x", 120),
    ("iphone", "60x60", "3x", 180),
    ("ipad", "20x20", "1x", 20),
    ("ipad", "20x20", "2x", 40),
    ("ipad", "29x29", "1x", 29),
    ("ipad", "29x29", "2x", 58),
    ("ipad", "40x40", "1x", 40),
    ("ipad", "40x40", "2x", 80),
    ("ipad", "76x76", "1x", 76),
    ("ipad", "76x76", "2x", 152),
    ("ipad", "83.5x83.5", "2x", 167),
    ("ios-marketing", "1024x1024", "1x", 1024)
]

func generatedStyleVariants(style: Int) -> [IconVariant] {
    let dayHighAsset = style == 3 ? "AppIconDayHigh" : "AppIconStyle\(style)DayHigh"
    let dayMediumAsset = style == 1 ? "AppIcon" : "AppIconStyle\(style)DayMedium"
    let daySoftAsset = style == 3 ? "AppIconDaySoft" : "AppIconStyle\(style)DaySoft"
    let nightHighAsset = style == 3 ? "AppIconNightHigh" : "AppIconStyle\(style)NightHigh"
    let nightMediumAsset = style == 3 ? "AppIconNightMedium" : "AppIconStyle\(style)NightMedium"
    let nightSoftAsset = style == 3 ? "AppIconNightSoft" : "AppIconStyle\(style)NightSoft"

    return [
        IconVariant(style: style, assetName: dayHighAsset, filePrefix: "style\(style)-day-high", webPreviewName: "style\(style)-day-high", saturation: 1.12, contrast: 1.04, brightness: -0.004, nightStyle: false),
        IconVariant(style: style, assetName: dayMediumAsset, filePrefix: "style\(style)-day-medium", webPreviewName: "style\(style)-day-medium", saturation: 1.00, contrast: 1.00, brightness: 0.000, nightStyle: false),
        IconVariant(style: style, assetName: daySoftAsset, filePrefix: "style\(style)-day-soft", webPreviewName: "style\(style)-day-soft", saturation: 0.78, contrast: 0.93, brightness: 0.018, nightStyle: false),
        IconVariant(style: style, assetName: nightHighAsset, filePrefix: "style\(style)-night-high", webPreviewName: "style\(style)-night-high", saturation: 1.12, contrast: 1.05, brightness: -0.004, nightStyle: true),
        IconVariant(style: style, assetName: nightMediumAsset, filePrefix: "style\(style)-night-medium", webPreviewName: "style\(style)-night-medium", saturation: 1.00, contrast: 1.00, brightness: 0.000, nightStyle: true),
        IconVariant(style: style, assetName: nightSoftAsset, filePrefix: "style\(style)-night-soft", webPreviewName: "style\(style)-night-soft", saturation: 0.78, contrast: 0.92, brightness: 0.014, nightStyle: true)
    ]
}

// Style 1 (E3-2B) day-medium is the primary AppIcon; Styles 2 (E3-2D) & 3 (E3-2E) are selectable alternates.
let variants: [IconVariant] =
    generatedStyleVariants(style: 1) +
    generatedStyleVariants(style: 2) +
    generatedStyleVariants(style: 3)

var styleMasterImages: [Int: [Bool: NSImage]] = [:]
for (style, urls) in styleMasterURLs {
    var images: [Bool: NSImage] = [:]
    for (nightStyle, url) in urls {
        guard let image = NSImage(contentsOf: url) else {
            fatalError("无法读取风格 \(style) 图标母版：\(url.path)")
        }
        images[nightStyle] = image
    }
    styleMasterImages[style] = images
}

for (style, urls) in archivedStyleMasterURLs {
    for (_, url) in urls {
        guard FileManager.default.fileExists(atPath: url.path) else {
            fatalError("缺少存档/备份风格 \(style) 图标母版：\(url.path)")
        }
    }
}

var processedSourceCache: [String: NSImage] = [:]

func clamp(_ value: CGFloat, min lower: CGFloat = 0, max upper: CGFloat = 1) -> CGFloat {
    Swift.min(upper, Swift.max(lower, value))
}

func drawSourceImage(_ image: NSImage, into destination: NSRect) {
    let sourceSize = image.size
    let sourceSide = min(sourceSize.width, sourceSize.height)
    let sourceRect = NSRect(
        x: (sourceSize.width - sourceSide) / 2,
        y: (sourceSize.height - sourceSide) / 2,
        width: sourceSide,
        height: sourceSide
    )
    image.draw(
        in: destination,
        from: sourceRect,
        operation: .sourceOver,
        fraction: 1,
        respectFlipped: true,
        hints: [.interpolation: NSImageInterpolation.high]
    )
}

func toneAdjustedImage(from image: NSImage, variant: IconVariant) -> NSImage {
    guard abs(variant.saturation - 1) > 0.001 ||
        abs(variant.contrast - 1) > 0.001 ||
        abs(variant.brightness) > 0.001,
        let tiff = image.tiffRepresentation,
        let sourceRep = NSBitmapImageRep(data: tiff) else {
        return image
    }

    let width = sourceRep.pixelsWide
    let height = sourceRep.pixelsHigh
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: width,
        pixelsHigh: height,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bitmapFormat: .alphaNonpremultiplied,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else {
        return image
    }

    for y in 0..<height {
        for x in 0..<width {
            guard let color = sourceRep.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB) else {
                continue
            }
            let r = CGFloat(color.redComponent)
            let g = CGFloat(color.greenComponent)
            let b = CGFloat(color.blueComponent)
            let alpha = CGFloat(color.alphaComponent)
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
            let adjusted = (
                r: clamp(((luma + (r - luma) * variant.saturation) - 0.5) * variant.contrast + 0.5 + variant.brightness),
                g: clamp(((luma + (g - luma) * variant.saturation) - 0.5) * variant.contrast + 0.5 + variant.brightness),
                b: clamp(((luma + (b - luma) * variant.saturation) - 0.5) * variant.contrast + 0.5 + variant.brightness)
            )
            rep.setColor(
                NSColor(deviceRed: adjusted.r, green: adjusted.g, blue: adjusted.b, alpha: alpha),
                atX: x,
                y: y
            )
        }
    }

    let output = NSImage(size: NSSize(width: width, height: height))
    output.addRepresentation(rep)
    return output
}

func processedSourceImage(for variant: IconVariant) -> NSImage {
    if let cached = processedSourceCache[variant.filePrefix] {
        return cached
    }
    guard let master = styleMasterImages[variant.style]?[variant.nightStyle] else {
        fatalError("缺少风格 \(variant.style) 的图标母版")
    }
    let image = toneAdjustedImage(from: master, variant: variant)
    processedSourceCache[variant.filePrefix] = image
    return image
}

func renderBitmapImage(size: Int, drawing: (NSRect) -> Void) -> NSImage {
    guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(
              data: nil,
              width: size,
              height: size,
              bitsPerComponent: 8,
              bytesPerRow: size * 4,
              space: colorSpace,
              bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.noneSkipLast.rawValue
          ) else {
        fatalError("无法创建 App 图标位图上下文")
    }

    let outputSize = NSSize(width: size, height: size)
    let bounds = NSRect(origin: .zero, size: outputSize)
    let graphicsContext = NSGraphicsContext(cgContext: context, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = graphicsContext
    context.setShouldAntialias(true)
    NSGraphicsContext.current?.imageInterpolation = .high
    drawing(bounds)
    NSGraphicsContext.restoreGraphicsState()

    guard let cgImage = context.makeImage() else {
        fatalError("无法导出 App 图标位图")
    }
    let bitmap = NSBitmapImageRep(cgImage: cgImage)
    let image = NSImage(size: outputSize)
    image.addRepresentation(bitmap)
    return image
}

func renderIcon(size: Int, variant: IconVariant) -> NSImage {
    renderBitmapImage(size: size) { bounds in
        drawSourceImage(processedSourceImage(for: variant), into: bounds)
    }
}

func writePNG(_ image: NSImage, to url: URL) throws {
    let bitmap = image.representations.compactMap { $0 as? NSBitmapImageRep }.first
        ?? image.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }
    guard let bitmap,
          let png = bitmap.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "NavPlannerIcon", code: 1, userInfo: [NSLocalizedDescriptionKey: "PNG 编码失败"])
    }
    try png.write(to: url)
}

func appIconContents(prefix: String) -> Data {
    let images = iconEntries.map { entry -> [String: String] in
        [
            "filename": "\(prefix)-\(entry.idiom)-\(entry.pixels).png",
            "idiom": entry.idiom,
            "scale": entry.scale,
            "size": entry.size
        ]
    }
    let root: [String: Any] = [
        "images": images,
        "info": [
            "author": "xcode",
            "version": 1
        ]
    ]
    return try! JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys])
}

func validatePNG(at url: URL, expectedPixels: Int) throws {
    let data = try Data(contentsOf: url)
    guard let bitmap = NSBitmapImageRep(data: data) else {
        throw NSError(domain: "NavPlannerIcon", code: 2, userInfo: [NSLocalizedDescriptionKey: "无法校验 PNG：\(url.path)"])
    }
    guard bitmap.pixelsWide == expectedPixels, bitmap.pixelsHigh == expectedPixels else {
        throw NSError(
            domain: "NavPlannerIcon",
            code: 3,
            userInfo: [NSLocalizedDescriptionKey: "图标尺寸不合格：\(url.lastPathComponent) 实际为 \(bitmap.pixelsWide)x\(bitmap.pixelsHigh)，应为 \(expectedPixels)x\(expectedPixels)"]
        )
    }
    guard !bitmap.hasAlpha else {
        throw NSError(domain: "NavPlannerIcon", code: 4, userInfo: [NSLocalizedDescriptionKey: "图标含 Alpha 通道：\(url.lastPathComponent)"])
    }
}

func validateGeneratedOutputs() throws {
    for variant in variants {
        let setURL = assetsRoot.appendingPathComponent("\(variant.assetName).appiconset", isDirectory: true)
        for entry in iconEntries {
            try validatePNG(
                at: setURL.appendingPathComponent("\(variant.filePrefix)-\(entry.idiom)-\(entry.pixels).png"),
                expectedPixels: entry.pixels
            )
        }
        try validatePNG(
            at: webIconRoot.appendingPathComponent("\(variant.webPreviewName).png"),
            expectedPixels: 180
        )
    }
}

func removeObsoleteOutputs() throws {
    let validAssetNames = Set(variants.map(\.assetName))
    if let assetSets = try? FileManager.default.contentsOfDirectory(at: assetsRoot, includingPropertiesForKeys: nil) {
        for url in assetSets where url.pathExtension == "appiconset" && url.lastPathComponent.hasPrefix("AppIcon") {
            let name = url.deletingPathExtension().lastPathComponent
            if !validAssetNames.contains(name) {
                try FileManager.default.removeItem(at: url)
            }
        }
    }

    let validPreviewNames = Set(variants.map { "\($0.webPreviewName).png" })
    if let previews = try? FileManager.default.contentsOfDirectory(at: webIconRoot, includingPropertiesForKeys: nil) {
        for url in previews where url.pathExtension == "png" && !validPreviewNames.contains(url.lastPathComponent) {
            try FileManager.default.removeItem(at: url)
        }
    }
}

try FileManager.default.createDirectory(at: assetsRoot, withIntermediateDirectories: true)
try FileManager.default.createDirectory(at: webIconRoot, withIntermediateDirectories: true)
try removeObsoleteOutputs()

for variant in variants {
    let setURL = assetsRoot.appendingPathComponent("\(variant.assetName).appiconset", isDirectory: true)
    if FileManager.default.fileExists(atPath: setURL.path) {
        try FileManager.default.removeItem(at: setURL)
    }
    try FileManager.default.createDirectory(at: setURL, withIntermediateDirectories: true)
    for entry in iconEntries {
        let filename = "\(variant.filePrefix)-\(entry.idiom)-\(entry.pixels).png"
        let image = renderIcon(size: entry.pixels, variant: variant)
        try writePNG(image, to: setURL.appendingPathComponent(filename))
    }
    try appIconContents(prefix: variant.filePrefix).write(to: setURL.appendingPathComponent("Contents.json"))
    try writePNG(renderIcon(size: 180, variant: variant), to: webIconRoot.appendingPathComponent("\(variant.webPreviewName).png"))
}

try validateGeneratedOutputs()
print("已生成并校验三套在线风格（风格1=E3-2B默认主图标、风格2=E3-2D、风格3=E3-2E）全部日/夜三档 App 图标，并校验风格4存档与风格5备份母版存在；所有 PNG 尺寸正确且不含 Alpha。")
