
$ErrorActionPreference = "Stop"

$ProjectRef = "pnscqqdepvlguqlbqqqv"
$OutputDir = ".\supabase\snippets-backup"

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

# Request token securely
$secureToken = Read-Host "Supabase access token" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)

try {
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

$headers = @{
    Authorization = "Bearer $token"
    Accept = "application/json"
}

# Fetch all pages
$allSnippets = @()
$cursor = $null

do {
    $url = "https://api.supabase.com/v1/snippets?project_ref=$ProjectRef&limit=100"

    if ($cursor) {
        $url += "&cursor=$([uri]::EscapeDataString($cursor))"
    }

    $response = Invoke-RestMethod -Uri $url -Headers $headers

    $allSnippets += @($response.data)
    $cursor = $response.cursor

    Write-Host "Retrieved $($allSnippets.Count) snippets..."

} while (-not [string]::IsNullOrWhiteSpace($cursor))

Write-Host "Total snippets found: $($allSnippets.Count)"

# Download individual SQL files
$downloaded = 0

foreach ($snippet in $allSnippets) {

    $id = [uri]::EscapeDataString([string]$snippet.id)

    $detail = Invoke-RestMethod `
        -Uri "https://api.supabase.com/v1/snippets/$id" `
        -Headers $headers

    $sql = $detail.content.sql

    if ([string]::IsNullOrWhiteSpace($sql)) {
        Write-Warning "Empty SQL: $($snippet.name)"
        continue
    }

    $safeName = $snippet.name -replace '[\\/:*?"<>|]', '_'
    $file = Join-Path $OutputDir "$safeName.sql"

    if (Test-Path -LiteralPath $file) {
        $file = Join-Path $OutputDir "$safeName-$id.sql"
    }

    [System.IO.File]::WriteAllText(
        $file,
        $sql,
        [System.Text.UTF8Encoding]::new($false)
    )

    $downloaded++
    Write-Host "Downloaded: $($snippet.name)"
}

Write-Host "-----------------------------"
Write-Host "BACKUP COMPLETED"
Write-Host "Total: $downloaded / $($allSnippets.Count)"
Write-Host "Folder: $OutputDir"

Remove-Variable token -ErrorAction SilentlyContinue
