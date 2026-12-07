# 一键发布到 Netlify（推送不会自动构建，只有这个脚本会发布）
#
# 背景：
#   Netlify 站点已设置 stop_builds = true —— 任何 git push 都不会触发构建/部署。
#   只有本脚本会：临时解锁 → 调 build hook 构建 → 等就绪 → 重新上锁。
#
# 用法：
#   .\scripts\publish.ps1                # 发布当前 GitHub 上的 main
#   .\scripts\publish.ps1 -Push          # 先推送本地提交，再发布
#
# 需要：
#   - 环境变量 NETLIFY_AUTH_TOKEN（或在 -Token 里传）
#   - 环境变量 GITHUB_TOKEN（仅 -Push 时需要）
#   - 站点 ID：96567da8-f689-4ba2-9e73-51f5b8bf437e

param(
  [string]$SiteId = "96567da8-f689-4ba2-9e73-51f5b8bf437e",
  [string]$HookUrl = "",
  [string]$Token = $env:NETLIFY_AUTH_TOKEN,
  [string]$HookFile = "C:\DSH工作区\九号项目\.netlify-build-hook.txt",
  [switch]$Push,
  [switch]$KeepUnlocked
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not $HookUrl -and (Test-Path $HookFile)) {
  $HookUrl = (Get-Content $HookFile -Raw).Trim()
}
if (-not $HookUrl) { throw "缺少 build hook URL（参数 -HookUrl 或 $HookFile）" }
if (-not $Token) { throw "缺少 NETLIFY_AUTH_TOKEN" }

$headers = @{ Authorization = "Bearer $Token"; "User-Agent" = "nb-publish" }

function Set-StopBuilds([bool]$value) {
  $body = @{ build_settings = @{ stop_builds = $value } } | ConvertTo-Json -Depth 4
  $r = Invoke-RestMethod -Uri "https://api.netlify.com/api/v1/sites/$SiteId" -Method Patch -Headers $headers -ContentType "application/json" -Body $body
  return $r.build_settings.stop_builds
}

# 0) 可选：先推送
if ($Push) {
  $gt = $env:GITHUB_TOKEN
  if (-not $gt) { throw "需要 GITHUB_TOKEN 才能推送" }

  # 从本地 remote 读取地址，脚本里不写死账号
  $origin = (git remote get-url origin).Trim()
  if (-not $origin) { throw "未配置 git remote origin" }
  $nettlifyRepo = $origin -replace '^https://', "https://x-access-token:$gt@"

  # Netlify 实际构建的仓库（若存在同名 -5f6bf 副本则一并推送）
  $mirror = $nettlifyRepo -replace '\.git$', '-5f6bf.git'

  git push $nettlifyRepo main
  try { git push $mirror main } catch { Write-Host "（镜像仓库不存在，跳过）" }
}

# 1) 解锁 + 触发构建
Write-Host "解锁构建…" -ForegroundColor Cyan
Set-StopBuilds $false | Out-Null

Write-Host "触发 build hook…" -ForegroundColor Cyan
Invoke-RestMethod -Uri $HookUrl -Method Post -ContentType "application/json" -Body "{}" | Out-Null

# 2) 等构建就绪
Write-Host "等待构建完成…" -ForegroundColor Cyan
$deadline = (Get-Date).AddMinutes(8)
$state = ""
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 10
  $d = Invoke-RestMethod -Uri "https://api.netlify.com/api/v1/sites/$SiteId/deploys?per_page=1" -Headers $headers
  $state = $d[0].state
  $ref = $d[0].commit_ref
  if ($ref) { $ref = $ref.Substring(0, 7) }
  Write-Host ("  state={0} ref={1}" -f $state, $ref)
  if ($state -in @("ready", "error")) { break }
}

# 3) 重新上锁
if (-not $KeepUnlocked) {
  Write-Host "重新锁定构建（push 不再部署）…" -ForegroundColor Cyan
  Set-StopBuilds $true | Out-Null
}

if ($state -ne "ready") {
  throw "构建未成功（state=$state），详见 Netlify 后台 Deploys"
}

# 4) 输出线上资源指纹，便于核对
$html = (Invoke-WebRequest -Uri "https://ninebotdebug.netlify.app/" -UseBasicParsing -TimeoutSec 20).Content
$asset = [regex]::Match($html, "/assets/index-[A-Za-z0-9_-]+\.js").Value
Write-Host ""
Write-Host "发布完成。" -ForegroundColor Green
Write-Host "线上 JS : $asset"
Write-Host "本地 JS : /assets/$((Get-ChildItem 'dist\assets\*.js' | Select-Object -First 1).Name)"
