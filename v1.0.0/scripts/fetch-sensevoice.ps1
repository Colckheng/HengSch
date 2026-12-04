$ErrorActionPreference = 'Stop'
$directory = Join-Path $PSScriptRoot '../resources/sensevoice'
$cache = Join-Path $env:TEMP 'hengsch-sensevoice-v2.0.1'
New-Item -ItemType Directory -Force -Path $directory, $cache | Out-Null

function Get-PinnedFile($target, $url, $sha) {
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target).Hash -eq $sha) { return }
    $partial = "$target.download"
    curl.exe --fail --location --connect-timeout 15 --retry 2 --header 'Accept: application/octet-stream' --output $partial $url
    if ($LASTEXITCODE -ne 0) { throw "Download failed: $url" }
    if ((Get-FileHash -LiteralPath $partial).Hash -ne $sha) { throw "SHA-256 check failed: $url" }
    Move-Item -Force -LiteralPath $partial -Destination $target
}

$runtime = 'sherpa-onnx-v2.0.1-win-x64-shared-MT-Release-no-tts'
$archive = Join-Path $cache "$runtime.tar.bz2"
$repo = 'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07'
$stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
Get-PinnedFile $archive "https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/678775025?stamp=$stamp" 'a644dfe2f7944afec9a356d2557c0452380f20ffcf2f8c704653cfce37558596'
tar.exe -xf $archive -C $cache
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the sherpa-onnx runtime' }
foreach ($name in @('sherpa-onnx-offline.exe', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll')) {
    Copy-Item -LiteralPath (Join-Path $cache "$runtime/bin/$name") -Destination $directory
}
Get-PinnedFile (Join-Path $directory 'model.int8.onnx') "$repo/model.int8.onnx" 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'
Get-PinnedFile (Join-Path $directory 'tokens.txt') "$repo/tokens.txt" 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'

$licenses = Join-Path $directory 'licenses'
New-Item -ItemType Directory -Force -Path $licenses | Out-Null
Get-PinnedFile (Join-Path $licenses 'FunASR-Model-License-v1.1.txt') 'https://raw.githubusercontent.com/modelscope/FunASR/58830eca4012644aac0c3218c3ccc7d98f003fda/MODEL_LICENSE' '7dba975a2069691db4992b0592d70828b330d2f8a30a71450f4e152a554e84f8'
Get-PinnedFile (Join-Path $licenses 'sherpa-onnx-LICENSE.txt') 'https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v2.0.1/LICENSE' 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30'
$ort = 'onnxruntime-win-x64-MT-Release-1.28.2'
$ortArchive = Join-Path $cache "$ort.tar.bz2"
Get-PinnedFile $ortArchive "https://api.github.com/repos/csukuangfj/onnxruntime-libs/releases/assets/548130187?stamp=$stamp" 'cd7f757f7a38ce14238bc9198bee197a9430b42ec3ecadea3408dd2e832eb02e'
tar.exe -xf $ortArchive -C $cache "$ort/LICENSE" "$ort/ThirdPartyNotices.txt"
if ($LASTEXITCODE -ne 0) { throw 'Could not extract the ONNX Runtime license files' }
Copy-Item -LiteralPath (Join-Path $cache "$ort/LICENSE") -Destination (Join-Path $licenses 'onnxruntime-LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $cache "$ort/ThirdPartyNotices.txt") -Destination (Join-Path $licenses 'onnxruntime-ThirdPartyNotices.txt')
