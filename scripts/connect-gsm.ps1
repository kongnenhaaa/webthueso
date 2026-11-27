param(
    [string]$WebUrl,
    [string]$WorkerId,
    [string]$GsmExe
)
$ErrorActionPreference = 'Stop'
if (-not $WebUrl) { $WebUrl = Read-Host 'URL web (https://sim.example.com or http://localhost:3980)' }
if (-not $WorkerId) { $WorkerId = Read-Host 'Worker ID shown in the admin page' }
$secureKey = Read-Host 'Worker secret (input hidden)' -AsSecureString
if (-not $GsmExe) {
    $candidate = Join-Path $PSScriptRoot '..\..\tool\toolgsm\.codex-build\webthueso-secure\bin\gsm\debug\ToolGSM.exe'
    if (Test-Path -LiteralPath $candidate) { $GsmExe = $candidate }
    else { $GsmExe = Read-Host 'Full path to updated ToolGSM.exe' }
}
$resolvedExe = (Resolve-Path -LiteralPath $GsmExe).Path
if ([IO.Path]::GetExtension($resolvedExe) -ne '.exe') { throw 'Select the updated ToolGSM.exe.' }
$uri = [Uri]$WebUrl
if (-not $uri.IsAbsoluteUri -or ($uri.Scheme -ne 'https' -and -not ($uri.Scheme -eq 'http' -and $uri.IsLoopback))) { throw 'Remote connections require HTTPS.' }
if ($WorkerId -notmatch '^[a-f0-9]{24}$') { throw 'Worker ID is invalid.' }
$secretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
    $secretValue = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
    if ($secretValue -notmatch '^[A-Za-z0-9_-]{43}$') { throw 'Worker secret is invalid.' }
    $processInfo = [Diagnostics.ProcessStartInfo]::new()
    $processInfo.FileName = $resolvedExe
    $processInfo.WorkingDirectory = [IO.Path]::GetDirectoryName($resolvedExe)
    $processInfo.UseShellExecute = $false
    $processInfo.EnvironmentVariables['TOOLGSM_WORKER_URL'] = $WebUrl.TrimEnd('/')
    $processInfo.EnvironmentVariables['TOOLGSM_WORKER_ID'] = $WorkerId
    $processInfo.EnvironmentVariables['TOOLGSM_WORKER_SECRET'] = $secretValue
    [void][Diagnostics.Process]::Start($processInfo)
    Write-Host 'ToolGSM opened with authenticated worker transport. Enable Web/Firebase sync in ToolGSM.'
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
    $secretValue = $null
    if ($processInfo) { $processInfo.EnvironmentVariables.Remove('TOOLGSM_WORKER_SECRET') }
}
