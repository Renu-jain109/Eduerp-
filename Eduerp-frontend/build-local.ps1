# ============================================================
# EduERP Build Script - Uses Local Node v24.15.0 (PowerShell)
# This script uses Node.js v24.15.0 installed locally
# DOES NOT affect global Node.js version on your system
# ============================================================

Write-Host ""
Write-Host "======================================================"
Write-Host "EduERP Frontend Build - Local Node v24.15.0" -ForegroundColor Cyan
Write-Host "======================================================"
Write-Host ""

# Set local Node path - only for this process
$env:PATH = "$PSScriptRoot\.node\v24.15.0;$env:PATH"

# Verify local Node is being used
Write-Host "Checking Node version:" -ForegroundColor Green
& "$PSScriptRoot\.node\v24.15.0\node.exe" --version
Write-Host ""

# Verify npm is working
Write-Host "Checking npm version:" -ForegroundColor Green
& "$PSScriptRoot\.node\v24.15.0\node.exe" "$PSScriptRoot\.node\v24.15.0\npm" --version
Write-Host ""

# Run the build
Write-Host "Starting build..." -ForegroundColor Yellow
Write-Host ""

& npm run build

Write-Host ""
Write-Host "======================================================"
if ($LASTEXITCODE -eq 0) {
    Write-Host "✓ Build completed successfully!" -ForegroundColor Green
} else {
    Write-Host "✗ Build failed with error code $LASTEXITCODE" -ForegroundColor Red
}
Write-Host "======================================================"
Write-Host ""
