<#
  deploy-realtime.ps1 — deploy the EXPERIMENTAL 'realtime-voice' branch to Azure.

  Use this to test the gpt-realtime voice build on the hosted app WITHOUT merging
  to main. It deploys the realtime-voice branch to the same Azure app.

  Classic ADA still works after this deploy (the realtime page is additive at
  /jarvis-realtime.html; /jarvis.html is unchanged).

  TO REVERT to the known-good build at any time:
      git checkout main
      .\deploy-dashboard.ps1 -Message "Revert to classic ADA"

  Usage:
      .\deploy-realtime.ps1 -Message "Realtime: what I changed"
#>

param(
  [string]$Message
)

$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
Set-Location $PSScriptRoot

$BRANCH = "realtime-voice"

if (-not $Message -or $Message.Trim() -eq "") {
  $Message = Read-Host "Commit message for this realtime deploy"
  if (-not $Message -or $Message.Trim() -eq "") {
    Write-Host "No commit message given. Aborting." -ForegroundColor Red
    exit 1
  }
}

if (Test-Path ".git\index.lock") {
  Remove-Item ".git\index.lock" -Force
  Write-Host "Removed stale .git\index.lock" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "=== Step 1: commit '$BRANCH' changes + push ===" -ForegroundColor Cyan
git checkout $BRANCH
if ($LASTEXITCODE -ne 0) { Write-Host "Could not checkout $BRANCH. Stopping." -ForegroundColor Red; exit 1 }
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git commit -m $Message
} else {
  Write-Host "No new dashboard changes to commit; pushing any existing commits." -ForegroundColor DarkGray
}
git push origin $BRANCH
if ($LASTEXITCODE -ne 0) { Write-Host "git push origin $BRANCH failed. Stopping." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "=== Step 2: build the deploy branch (subtree split of $BRANCH + workflow) ===" -ForegroundColor Cyan
git branch -D _deploy_temp 2>$null | Out-Null
git subtree split --prefix=dashboard -b _deploy_temp
if ($LASTEXITCODE -ne 0) { Write-Host "subtree split failed. Stopping." -ForegroundColor Red; git checkout $BRANCH; exit 1 }
git checkout _deploy_temp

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
Write-Host "=== Step 3: force-push to dashboard-deploy (fires the Azure build) ===" -ForegroundColor Cyan
git push origin _deploy_temp:dashboard-deploy --force
if ($LASTEXITCODE -ne 0) { Write-Host "Force-push failed. Stopping." -ForegroundColor Red; git checkout $BRANCH; exit 1 }

Write-Host ""
Write-Host "=== Step 4: back to $BRANCH + cleanup ===" -ForegroundColor Cyan
git checkout $BRANCH
git branch -D _deploy_temp 2>$null | Out-Null

Write-Host ""
Write-Host "Done. Deployed branch '$BRANCH'." -ForegroundColor Green
Write-Host "Realtime page:  https://<your-app>.azurewebsites.net/jarvis-realtime.html" -ForegroundColor Gray
Write-Host "Classic ADA still at /jarvis.html. To revert fully: git checkout main; .\deploy-dashboard.ps1" -ForegroundColor Gray
Write-Host "Watch: https://github.com/Advantive-Business-Systems/sales-intelligence-agent/actions" -ForegroundColor Gray
Write-Host ""
