import Foundation
import Vision

struct TextLine: Encodable {
    let text: String
    let x, y, width, height: CGFloat
}

do {
    let image = FileHandle.standardInput.readDataToEndOfFile()
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["ja-JP", "en-US"]
    request.usesLanguageCorrection = true
    try VNImageRequestHandler(data: image, options: [:]).perform([request])

    let lines = (request.results ?? []).compactMap { observation -> TextLine? in
        guard let text = observation.topCandidates(1).first?.string else { return nil }
        // Vision measures from the bottom left. The game viewport starts at the top left.
        let box = observation.boundingBox
        return TextLine(text: text, x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height)
    }
    try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(lines))
} catch {
    exit(EXIT_FAILURE)
}
