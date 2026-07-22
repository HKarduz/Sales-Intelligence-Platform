<#
  deploy-dashboard.ps1  —  reliable one-command deploy for the Sales Intelligence dashboard.

  Usage (from anywhere):
      .\deploy-dashboard.ps1 -Message "Dashboard: what I changed"
      .\deploy-dashboard.ps1            # prompts for a message if you omit it

  What it does (and why it's reliable):
    1. Commits your dashboard/ changes to main and pushes main (source of truth).
    2. Subtree-splits dashboard/ into a fresh temp branch (app at repo root, the layout Azure runs).
    3. Writes the Azure deploy workflow INTO that branch  <-- the fix: the workflow lives in
       .github/ (outside dashboard/), so a plain subtree split would strip it and the GitHub
       Action would never fire. We add it back before pushing, every time.
    4. Force-pushes the temp branch to origin/dashboard-deploy. That push (with the workflow
       present) is what triggers the Azure deploy.
    5. Switches back to main and deletes the temp branch.

  It never does a `git pull` on dashboard-deploy (so no merge-editor popup), never touches a
  local "dashboard-deploy" branch, and never self-deletes.
#>

param(
  [string]$Message
)

# Continue (not Stop): git writes normal status to stderr; Stop would make
# PowerShell throw on harmless messages. Real failures are caught via $LASTEXITCODE.
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"

# Always operate from the repo root (this script's folder)
Set-Location $PSScriptRoot

if (-not $Message -or $Message.Trim() -eq "") {
  $Message = Read-Host "Commit message for this deploy"
  if (-not $Message -or $Message.Trim() -eq "") {
    Write-Host "No commit message given. Aborting." -ForegroundColor Red
    exit 1
  }
}

# Clear any stale git lock from a previous interrupted run
if (Test-Path ".git\index.lock") {
  Remove-Item ".git\index.lock" -Force
  Write-Host "Removed stale .git\index.lock" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "=== Step 1: commit dashboard changes to main + push ===" -ForegroundColor Cyan
git checkout main
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m $Message
} else {
  Write-Host "No new dashboard changes to commit; pushing any existing commits." -ForegroundColor DarkGray
}
git push origin main
if ($LASTEXITCODE -ne 0) { Write-Host "git push origin main failed. Stopping." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "=== Step 2: build the deploy branch (subtree split + workflow) ===" -ForegroundColor Cyan
git branch -D _deploy_temp 2>$null | Out-Null
git subtree split --prefix=dashboard -b _deploy_temp
if ($LASTEXITCODE -ne 0) { Write-Host "subtree split failed. Stopping." -ForegroundColor Red; exit 1 }
git checkout _deploy_temp

# Write the Azure deploy workflow into the deploy branch so the Action fires.
New-Item -ItemType Directory -Force -Path ".github\workflows" | Out-Null
$workflow = @'
name: Build and deploy Node.js app to Azure Web App - sales-intelligence-agent

on:
  push:
    branches:
      - dashboard-deploy
  workflow_dispatch:

jobs:
  build-and-deploy:
    runs-on: ubuntu-latest
    permissions:
      id-token: write
      contents: read

    steps:
      - uses: actions/checkout@v4

      - name: Set up Node.js version
        uses: actions/setup-node@v4
        with:
          node-version: '24.x'

      - name: npm install
        run: |
          npm install
          npm run build --if-present
          npm run test --if-present

      - name: Login to Azure
        uses: azure/login@v2
        with:
          client-id: ${{ secrets.AZUREAPPSERVICE_CLIENTID_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE }}
          tenant-id: ${{ secrets.AZUREAPPSERVICE_TENANTID_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE }}
          subscription-id: ${{ secrets.AZUREAPPSERVICE_SUBSCRIPTIONID_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE }}

      - name: 'Deploy to Azure Web App'
        id: deploy-to-webapp
        uses: azure/webapps-deploy@v3
        with:
          app-name: 'sales-intelligence-agent'
          slot-name: 'Production'
          package: .
'@
Set-Content -Path ".github\workflows\dashboard-deploy_sales-intelligence-agent.yml" -Value $workflow -Encoding UTF8
git add ".github/workflows/dashboard-deploy_sales-intelligence-agent.yml"
git commit -m "Add Azure deploy workflow" | Out-Null

Write-Host ""
Write-Host "=== Step 3: force-push to dashboard-deploy (this fires the Azure build) ===" -ForegroundColor Cyan
git push origin _deploy_temp:dashboard-deploy --force
if ($LASTEXITCODE -ne 0) { Write-Host "Force-push to dashboard-deploy failed. Stopping." -ForegroundColor Red; git checkout main; exit 1 }

Write-Host ""
Write-Host "=== Step 4: back to main + cleanup ===" -ForegroundColor Cyan
git checkout main
git branch -D _deploy_temp 2>$null | Out-Null

Write-Host ""
Write-Host "=== Verify ===" -ForegroundColor Cyan
git fetch origin --quiet
git log origin/main -1 --format="origin/main:             %h %ad %s" --date=short
git log origin/dashboard-deploy -1 --format="origin/dashboard-deploy:  %h %ad %s" --date=short

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host "Watch the deploy: https://github.com/Advantive-Business-Systems/sales-intelligence-agent/actions" -ForegroundColor Gray
Write-Host "The Action fires within ~30s and takes ~3-4 min. When green, hard-refresh the dashboard (Ctrl+Shift+R)." -ForegroundColor Gray
Write-Host ""
