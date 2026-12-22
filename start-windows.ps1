$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host ""
Write-Host "=== MONCHES WHATSAPP CRM ===" -ForegroundColor Green
Write-Host "Inicialização local do servidor Baileys"
Write-Host ""

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "Node.js não encontrado. Instale Node.js 24 LTS e execute este arquivo novamente." }
$nodeVersion = [version]((node -p "process.versions.node").Trim())
if ($nodeVersion -lt [version]"22.5.0") { throw "Node.js 22.5 ou superior é obrigatório. Recomendado Node.js 24 LTS." }

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Criei o arquivo .env a partir do exemplo." -ForegroundColor Yellow
  Write-Host "Antes de continuar, preencha APP_SECRET, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env."
  Write-Host "Depois execute start-windows.ps1 novamente."
  exit 2
}

$envText = Get-Content ".env" -Raw
if ($envText -notmatch "(?m)^NODE_ENV=production\s*$") {
  if ($envText -match "(?m)^NODE_ENV=.*$") { $envText = [regex]::Replace($envText, "(?m)^NODE_ENV=.*$", "NODE_ENV=production") }
  else { $envText = "NODE_ENV=production`r`n" + $envText }
  Set-Content ".env" $envText -Encoding utf8
}
if ($envText -match "(?m)^APP_SECRET=\s*$" -or $envText -match "(?m)^APP_SECRET=troque-este") {
  $generatedSecret = (node -e "process.stdout.write(require('crypto').randomBytes(48).toString('base64url'))").Trim()
  $envText = [regex]::Replace($envText, "(?m)^APP_SECRET=.*$", "APP_SECRET=$generatedSecret")
  Set-Content ".env" $envText -Encoding utf8
  Write-Host "APP_SECRET forte gerado e salvo no .env." -ForegroundColor Green
}
if ($envText -notmatch "(?m)^SUPABASE_URL=.+$" -or $envText -notmatch "(?m)^SUPABASE_SERVICE_ROLE_KEY=.+$") {
  Write-Warning "Backup na nuvem não está configurado. O banco ficará somente neste computador até configurar as duas variáveis do Supabase."
}

if (-not (Test-Path "node_modules")) {
  Write-Host "Instalando dependências..." -ForegroundColor Cyan
  npm install
  if ($LASTEXITCODE -ne 0) { throw "Falha ao instalar dependências." }
}

Write-Host "Compilando e validando o projeto..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "Falha ao compilar o projeto." }

$cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
if (-not $cloudflared) {
  $winget = Get-Command winget -ErrorAction SilentlyContinue
  if ($winget) {
    Write-Host "Instalando Cloudflare Tunnel gratuito..." -ForegroundColor Cyan
    winget install --id Cloudflare.cloudflared --exact --silent --accept-package-agreements --accept-source-agreements
    $wingetLinks = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Links"
    if (Test-Path $wingetLinks) { $env:PATH = "$env:PATH;$wingetLinks" }
    $cloudflared = Get-Command cloudflared -ErrorAction SilentlyContinue
  }
}
if ($cloudflared) {
  $logOut = Join-Path $env:TEMP "monches-cloudflared-out.log"
  $logErr = Join-Path $env:TEMP "monches-cloudflared-err.log"
  Remove-Item $logOut,$logErr -Force -ErrorAction SilentlyContinue
  $tunnel = Start-Process -FilePath $cloudflared.Source -ArgumentList @("tunnel","--no-autoupdate","--url","http://localhost:3000") -RedirectStandardOutput $logOut -RedirectStandardError $logErr -WindowStyle Hidden -PassThru
  Start-Sleep -Seconds 8
  $tunnelText = ((Get-Content $logOut,$logErr -ErrorAction SilentlyContinue) -join "`n")
  $publicUrl = [regex]::Match($tunnelText, "https://[a-z0-9-]+\.trycloudflare\.com").Value
  if ($publicUrl) {
    $envText = Get-Content ".env" -Raw
    if ($envText -match "(?m)^APP_URL=.*$") { $envText = [regex]::Replace($envText, "(?m)^APP_URL=.*$", "APP_URL=$publicUrl") }
    else { $envText += "`r`nAPP_URL=$publicUrl`r`n" }
    Set-Content ".env" $envText -Encoding utf8
    Write-Host "Painel público: $publicUrl" -ForegroundColor Green
  } else {
    Write-Warning "O túnel iniciou, mas a URL ainda não apareceu. Consulte os logs em $logOut e $logErr."
  }
} else {
  Write-Warning "cloudflared não está instalado. O CRM funcionará em http://localhost:3000 neste computador."
  Write-Host "Para acesso externo gratuito, instale Cloudflare Tunnel (cloudflared) e execute novamente."
}

Write-Host ""
Write-Host "O servidor ficará ativo nesta janela. Não feche para manter o WhatsApp conectado." -ForegroundColor Yellow
Write-Host "Para encerrar corretamente, pressione Ctrl+C; o sistema tentará salvar o backup e fechar o Baileys."
Write-Host ""
npm run start:pc
