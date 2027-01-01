// Draw the 1200×630 link previews declared in BaseHead.astro. Use the site's own
// font and avoid counts that may change. Redraw only when the titles change.
//
//   swiftc -O scripts/cards/card.swift -o "$TMPDIR/card" && "$TMPDIR/card" .
//
// If the compiler says that it doesn't support the SDK, name one of those in
// /Library/Developer/CommandLineTools/SDKs with -sdk, and a -module-cache-path in $TMPDIR.
//
// It needs macOS (CoreText) and the Swift compiler. The text is drawn here, once, and the build
// only copies the files: drawn on the build server it would come out in that machine's fonts
// (src/pages/monterrey/casas-deshabitadas.png.ts draws no text for the same reason).
import CoreGraphics
import CoreText
import Foundation
import ImageIO

struct Card {
	let file: String
	let title: [String] // one string per line
	let notes: [[String]] // one list per line; its parts are joined by an accent dot, as on the page
	let address: String
	var notice: String? = "sitio no oficial"
}

let cards = [
	Card(
		file: "public/martinme.png",
		title: ["Martin M. E."],
		notes: [["Data engineer", "Monterrey, Mexico"]],
		address: "martinme.dev",
		notice: nil
	),
	Card(
		file: "public/listas-sat.png",
		title: ["Revisa RFC en", "las listas del SAT"],
		notes: [["69 · 69-B · 69-B Bis · 49 Bis", "datos del SAT y del DOF"]],
		address: "martinme.dev/listas-sat"
	),
	Card(
		file: "public/licitaciones.png",
		title: ["Licitaciones públicas", "abiertas en México"],
		notes: [["datos de Compras MX"]],
		address: "martinme.dev/licitaciones"
	),
]

let width = 1200.0, height = 630.0, left = 84.0
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> CGColor {
	CGColor(colorSpace: space, components: [r / 255, g / 255, b / 255, a])!
}
let background = color(10, 15, 30) // #0a0f1e, the site's background
let white = color(255, 255, 255)
let soft = color(255, 255, 255, 0.72)
let accent = color(251, 191, 36) // #fbbf24, --accent

let root = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")
let fontFile = root.appendingPathComponent("src/assets/fonts/source-serif-roman.woff2")
guard let found = CTFontManagerCreateFontDescriptorsFromURL(fontFile as CFURL) as? [CTFontDescriptor], let face = found.first else {
	fatalError("could not read \(fontFile.path)")
}

/// Source Serif at a weight, with the optical size that fits the size drawn (the font has 8 to 60).
func font(_ size: Double, weight: Double) -> CTFont {
	func tag(_ name: String) -> CFNumber { name.utf8.reduce(0) { $0 << 8 | Int($1) } as CFNumber }
	var descriptor = CTFontDescriptorCreateCopyWithVariation(face, tag("wght"), weight)
	descriptor = CTFontDescriptorCreateCopyWithVariation(descriptor, tag("opsz"), min(60, max(8, size)))
	return CTFontCreateWithFontDescriptor(descriptor, size, nil)
}

func line(_ parts: [(String, CGColor)], _ font: CTFont, tracking: Double = 0) -> CTLine {
	let text = NSMutableAttributedString()
	for (string, color) in parts {
		text.append(NSAttributedString(string: string, attributes: [
			NSAttributedString.Key(kCTFontAttributeName as String): font,
			NSAttributedString.Key(kCTForegroundColorAttributeName as String): color,
			NSAttributedString.Key(kCTKernAttributeName as String): tracking * CTFontGetSize(font),
		]))
	}
	return CTLineCreateWithAttributedString(text)
}

for card in cards {
	let context = CGContext(
		data: nil, width: Int(width), height: Int(height), bitsPerComponent: 8, bytesPerRow: 0, space: space,
		bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
	)!
	context.setFillColor(background)
	context.fill(CGRect(x: 0, y: 0, width: width, height: height))
	context.setShouldSmoothFonts(false) // plain grey antialiasing, the same on any screen

	// Baselines are measured from the top, as in CSS; CoreGraphics counts from the bottom.
	func draw(_ line: CTLine, baseline: Double) {
		let room = width - 2 * left
		let wide = CTLineGetTypographicBounds(line, nil, nil, nil)
		precondition(wide <= room, "\(card.file): a line is \(Int(wide)) wide, and there is room for \(Int(room))")
		context.textPosition = CGPoint(x: left, y: height - baseline)
		CTLineDraw(line, context)
	}

	var y = card.title.count == 1 ? 285.0 : 196.0
	for text in card.title {
		draw(line([(text, white)], font(card.title.count == 1 ? 126 : 96, weight: 650), tracking: -0.025), baseline: y)
		y += 104
	}
	y += 2
	for parts in card.notes {
		var pieces: [(String, CGColor)] = []
		for (i, part) in parts.enumerated() {
			if i > 0 { pieces.append(("  ·  ", accent)) }
			pieces.append((part, soft))
		}
		draw(line(pieces, font(40, weight: 400)), baseline: y)
		y += 54
	}
	// «sitio no oficial» stands beside the address, as bright as the title: nobody should take a
	// card that names the SAT for the SAT's own.
	var signature = [(card.address, accent)]
	if let notice = card.notice {
		signature += [("  ·  ", accent), (notice, white)]
	}
	draw(line(signature, font(38, weight: 600)), baseline: height - 76)

	let target = root.appendingPathComponent(card.file)
	let image = CGImageDestinationCreateWithURL(target as CFURL, "public.png" as CFString, 1, nil)!
	CGImageDestinationAddImage(image, context.makeImage()!, nil)
	precondition(CGImageDestinationFinalize(image), "could not write \(target.path)")
	print("wrote", card.file)
}
