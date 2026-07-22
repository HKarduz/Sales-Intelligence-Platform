$ErrorActionPreference = "Continue"

if (Test-Path ".git\index.lock") {
    Remove-Item ".git\index.lock" -Force
    Write-Host "Removed stale .git\index.lock" -ForegroundColor Green
}

Write-Host ""
Write-Host "=== Step 1: Commit to main ===" -ForegroundColor Cyan
git checkout main
git add -A
git status --short
git commit -m "Dashboard: add Activity Calendar (Phase 1, Salesforce only, AONE-default filter) and Win/Loss Substantive/Administrative drill-through"
git push origin main

Write-Host ""
Write-Host "=== Step 2: Sync dashboard-deploy branch (subtree split from main) ===" -ForegroundColor Cyan
git fetch origin
git subtree split --prefix=dashboard -b dashboard-deploy-temp
git push origin dashboard-deploy-temp:dashboard-deploy --force
git branch -D dashboard-deploy-temp

Write-Host ""
Write-Host "=== Step 3: Restore deploy workflow file on dashboard-deploy ===" -ForegroundColor Cyan
git checkout dashboard-deploy
git pull origin dashboard-deploy

if (-not (Test-Path ".github\workflows\dashboard-deploy_sales-intelligence-agent.yml")) {
    New-Item -ItemType Directory -Force -Path ".github\workflows" | Out-Null

    $workflowContent = @'
name: Build and deploy Node.js app to Azure Web App - sales-intelligence-agent

on:
  push:
    branches:
      - dashboard-deploy
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      contents: read

    steps:
      - uses: actions/checkout@v4

      - name: Set up Node.js version
        uses: actions/setup-node@v3
        with:
          node-version: '24.x'

      - name: npm install, build, and test
        run: |
          npm install
          npm run build --if-present
          npm run test --if-present

      - name: Upload artifact for deployment job
        uses: actions/upload-artifact@v4
        with:
          name: node-app
          path: .

  deploy:
    runs-on: ubuntu-latest
    needs: build
    permissions:
      id-token: write
      contents: read

    steps:
      - name: Download artifact from build job
        uses: actions/download-artifact@v4
        with:
          name: node-app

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

    Set-Content -Path ".github\workflows\dashboard-deploy_sales-intelligence-agent.yml" -Value $workflowContent -Encoding UTF8
    git add .github/workflows/dashboard-deploy_sales-intelligence-agent.yml
    git commit -m "Restore Azure deploy workflow on dashboard-deploy"
    git push origin dashboard-deploy
} else {
    Write-Host "Workflow file already present on dashboard-deploy. Skipping." -ForegroundColor Gray
}

Write-Host ""
Write-Host "=== Step 4: Switch back to main ===" -ForegroundColor Cyan
git checkout main

Write-Host ""
Write-Host "=== Step 5: Verify ===" -ForegroundColor Cyan
git fetch origin
$latestMain = git log origin/main -1 --format="%h %ad %s" --date=short
$latestDeploy = git log origin/dashboard-deploy -1 --format="%h %ad %s" --date=short
Write-Host "origin/main:           $latestMain" -ForegroundColor Cyan
Write-Host "origin/dashboard-deploy: $latestDeploy" -ForegroundColor Cyan

Write-Host ""
Write-Host "=== Done ===" -ForegroundColor Green
Write-Host "Watch the deploy at:" -ForegroundColor Gray
Write-Host "  https://github.com/Advantive-Business-Systems/sales-intelligence-agent/actions" -ForegroundColor Gray
Write-Host "The new 'Build and deploy Node.js app' workflow should fire on dashboard-deploy within 30 seconds." -ForegroundColor Gray
Write-Host "Deploy takes 3-4 minutes. After it shows green, HARD REFRESH (Ctrl+Shift+R) the dashboard URL." -ForegroundColor Gray
Write-Host ""

Write-Host "Press Enter to delete this script and close." -ForegroundColor Gray
Read-Host

if (Test-Path $MyInvocation.MyCommand.Path) {
    Remove-Item $MyInvocation.MyCommand.Path -Force
}
