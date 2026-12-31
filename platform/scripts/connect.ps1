param(
    [Parameter(Mandatory)][ValidateRange(1024, 65535)][int] $Port,
    [Parameter(Mandatory)][ValidateRange(1, 2147483647)][int] $Workspace,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{24}$')][string] $Instance,
    [switch] $DataForSEO,
    [switch] $Disconnect
)

$ErrorActionPreference = 'Stop'
function Read-SetupValue([string] $Prompt, [switch] $AsSecureString) {
    if ([Console]::IsInputRedirected) {
        throw 'Run the setup command in a private interactive Windows terminal. Do not pipe or redirect input.'
    }
    Read-Host -Prompt $Prompt -AsSecureString:$AsSecureString
}

if ($env:OS -ne 'Windows_NT' -or $env:LOCALAPPDATA -notmatch '^[A-Za-z]:\\') {
    throw 'Use a private Windows account with a local profile, or configure the server environment.'
}
$directory = Join-Path $env:LOCALAPPDATA 'Sitefold'
$provider = if ($DataForSEO) { 'dataforseo' } else { 'google' }
$load = if ($DataForSEO) { 'Load DataForSEO settings' } else { 'Load Windows settings' }
$path = Join-Path $directory "$provider-$Port-$Workspace-$Instance.dat"
$callback = "http://127.0.0.1:$Port/api/google/callback"
Write-Host "Sitefold on port $Port, workspace $Workspace. Setting up $provider. No websites or provider APIs will be contacted."
if ((Test-Path -LiteralPath $directory) -and (Get-Item -LiteralPath $directory).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    throw 'Choose an unlinked Windows profile directory.'
}
if ((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
    throw 'A linked settings file cannot be used.'
}
if ($Disconnect) {
    if ((Read-SetupValue "Type REMOVE to delete only this encrypted $provider profile") -ne 'REMOVE') { throw 'Cancelled.' }
    Remove-Item -LiteralPath $path
    Write-Host "Profile removed. Use $load in Connections to clear the running workspace."
    return
}

$settings = @{ port = $Port; workspace = $Workspace; instance = $Instance }
if ($DataForSEO) {
    Write-Host 'First set a daily spending limit at https://app.dataforseo.com/api-settings (UTC).'
    Write-Host 'Use API Access credentials only, not your account password. Both values are hidden.'
    foreach ($field in @('login', 'password')) {
        $value = Read-SetupValue "DataForSEO API $field" -AsSecureString
        try { $settings[$field] = [Net.NetworkCredential]::new('', $value).Password }
        finally { $value.Dispose() }
        if ($settings[$field] -notmatch '^[!-~]{1,512}$' -or ($field -eq 'login' -and $settings.login.Contains(':'))) {
            throw "Check the DataForSEO API $field. No settings saved."
        }
    }
    $ceiling = Read-SetupValue 'Maximum estimated USD per manual report (greater than 0, up to 1; e.g. 0.03)'
    if ($ceiling -notmatch '^(0\.[0-9]{1,6}|1(\.0{1,6})?)$' -or [decimal]$ceiling -le 0) {
        throw 'Enter a positive amount with a decimal point and up to six decimal places.'
    }
    $settings.maxCostUsd = [decimal]$ceiling
    Write-Host 'This limits estimates, not actual billing. Only the DataForSEO profile will be replaced.'
} else {
    Write-Host 'For Search Console, URL Inspection, GA4 or optional Business Profile use a Google Web application client with this redirect URI:'
    Write-Host $callback
    Write-Host 'Use only a private local terminal. Never type a Google password. Leave a service blank to omit it.'
    $file = (Read-SetupValue 'Path to the downloaded OAuth client JSON outside this repository (or Enter)').Trim().Trim('"')
    if ($file) {
        $root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..')) + '\'
        if ($file -notmatch '^[A-Za-z]:\\' -or [IO.Path]::GetFullPath($file).StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Select a private file on a local drive outside the repository.'
        }
        try {
            $item = Get-Item -LiteralPath $file
            if ($item.PSIsContainer -or $item.Length -gt 65536 -or $item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
                throw 'Invalid file.'
            }
            $web = (Get-Content -Raw -LiteralPath $file -Encoding UTF8 | ConvertFrom-Json).web
        } catch { throw 'Cannot read a local, unlinked Google OAuth JSON file (maximum 64 KiB).' }
        if ($web.client_id -notmatch '^[\w.-]+\.apps\.googleusercontent\.com$' -or
            $web.client_secret -notmatch '^[A-Za-z0-9_.-]{8,512}$' -or $web.redirect_uris -cnotcontains $callback) {
            throw 'Use a Web application client. Register the exact redirect URI shown above, then download the JSON again.'
        }
        $settings.clientId = $web.client_id
        $settings.clientSecret = $web.client_secret
    }
    foreach ($service in @('pageSpeedKey', 'cruxKey')) {
        $inputKey = Read-SetupValue "Restricted $service (hidden, or Enter)" -AsSecureString
        if ($inputKey.Length) {
            $key = [Net.NetworkCredential]::new('', $inputKey).Password
            if ($key -notmatch '^[A-Za-z0-9_-]{16,512}$') { throw "Check the format of $service." }
            $settings[$service] = $key
        }
        $inputKey.Dispose()
    }
    if ($settings.Count -eq 3) { throw 'No settings supplied. The existing profile was not changed.' }
    Write-Host 'This replaces the entire Google profile for this port and workspace. Omitted Google services will be disconnected.'
}
Write-Host 'Settings stay encrypted under your current Windows user in LOCALAPPDATA\Sitefold until you remove them.'
if ((Read-SetupValue 'Type SAVE to continue') -ne 'SAVE') { throw 'Cancelled. No changes saved.' }
$secret = ConvertTo-SecureString ($settings | ConvertTo-Json -Compress) -AsPlainText -Force
try {
    $encrypted = ConvertFrom-SecureString $secret
    [void][IO.Directory]::CreateDirectory($directory)
    $temporary = Join-Path $directory ([IO.Path]::GetRandomFileName())
    try {
        [IO.File]::WriteAllText($temporary, $encrypted, [Text.Encoding]::ASCII)
        if ([IO.File]::Exists($path)) { [IO.File]::Replace($temporary, $path, [NullString]::Value) }
        else { [IO.File]::Move($temporary, $path) }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
} finally { $secret.Dispose() }
Write-Host "Encrypted settings saved. Open Connections and select $load. Access is not yet verified."
