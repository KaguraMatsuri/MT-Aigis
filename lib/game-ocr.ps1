# Windows PowerShell 5.1 projects the built-in Windows Runtime OCR APIs.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]::new('ja-JP')
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
    if ($null -eq $engine) { exit 2 }
} catch { exit 2 }

# Select AsTask<T>(IAsyncOperation<T>), excluding progress and cancellation overloads.
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
}
function Resolve-Operation($operation, [type]$resultType) {
    $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
    return $task.GetAwaiter().GetResult()
}

try {
    $memory = [System.IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($memory)
    $memory.Position = 0
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($memory)
    $decoder = Resolve-Operation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Resolve-Operation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Resolve-Operation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @(foreach ($line in $result.Lines) {
        if ($line.Words.Count -eq 0) { continue }
        $left = $bitmap.PixelWidth
        $top = $bitmap.PixelHeight
        $right = $bottom = 0
        foreach ($word in $line.Words) {
            $box = $word.BoundingRect
            $left = [Math]::Min([double]$left, $box.X)
            $top = [Math]::Min([double]$top, $box.Y)
            $right = [Math]::Max([double]$right, $box.X + $box.Width)
            $bottom = [Math]::Max([double]$bottom, $box.Y + $box.Height)
        }
        @{
            text = $line.Text
            x = $left / $bitmap.PixelWidth
            y = $top / $bitmap.PixelHeight
            width = ($right - $left) / $bitmap.PixelWidth
            height = ($bottom - $top) / $bitmap.PixelHeight
        }
    })
    $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $lines -Compress))
    [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
} catch { exit 1 }
