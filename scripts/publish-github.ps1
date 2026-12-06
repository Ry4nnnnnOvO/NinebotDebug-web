# 一键发布：建私有仓库 NinebotDebug-web 并推送
#
# 用法（在 PowerShell 里，仓库根目录执行）：
#   $env:GITHUB_TOKEN = "ghp_xxx"        # 需要 repo 权限（classic）或 Contents+Administration（fine-grained）
#   .\scripts\publish-github.ps1
#
# 说明：token 只在本次进程内使用，不会落盘。

param(
  [string]$Owner = "",
  [string]$Repo = "NinebotDebug-web",
  [string]$Token = $env:GITHUB_TOKEN,
  [switch]$Public
)

$ErrorActionPreference = "Stop"

if (-not $Token) {
  Write-Error "缺少 GITHUB_TOKEN：先设置 `$env:GITHUB_TOKEN='ghp_xxx' 再运行"
}

$headers = @{
  Authorization          = "Bearer $Token"
  Accept                 = "application/vnd.github+json"
  "X-GitHub-Api-Version" = "2022-11-28"
  "User-Agent"           = "nb-app-publish"
}

# 1) 取当前用户
$me = Invoke-RestMethod -Uri "https://api.github.com/user" -Headers $headers
if (-not $Owner) { $Owner = $me.login }
Write-Host "账号: $Owner"

# 2) 创建仓库（已存在则跳过）
$exists = $false
try {
  Invoke-RestMethod -Uri "https://api.github.com/repos/$Owner/$Repo" -Headers $headers | Out-Null
  $exists = $true
} catch {
  if ($_.Exception.Response.StatusCode.value__ -ne 404) { throw }
}

if ($exists) {
  Write-Host "仓库已存在: $Owner/$Repo"
} else {
  $body = @{
    name        = $Repo
    private     = -not $Public
    description = "Ninebot BLE 调试工具（Web 版）：固件刷写 / 电池容量标定 / 灯条颜色"
    has_issues  = $true
    has_wiki    = $false
  } | ConvertTo-Json

  Invoke-RestMethod -Uri "https://api.github.com/user/repos" -Method Post -Headers $headers -Body $body -ContentType "application/json" | Out-Null
  Write-Host "已创建私有仓库: $Owner/$Repo"
}

# 3) 配置 remote 并推送
$remote = "https://x-access-token:$Token@github.com/$Owner/$Repo.git"

if (-not (Test-Path ".git")) {
  git init -b main | Out-Null
}

$existing = git remote 2>$null
if ($existing -contains "origin") {
  git remote set-url origin $remote
} else {
  git remote add origin $remote
}

git add -A
if ((git status --porcelain | Measure-Object).Count -gt 0) {
  git commit -m "chore: 初始化 NinebotDebug-web" | Out-Null
}
git branch -M main
git push -u origin main

# 4) 推送后把 remote 改成不含 token 的地址，避免凭据留在 .git/config
git remote set-url origin "https://github.com/$Owner/$Repo.git"
Write-Host ""
Write-Host "完成: https://github.com/$Owner/$Repo" -ForegroundColor Green
Write-Host "下一步：Netlify → Add new site → Import an existing project → 选该仓库（构建命令 pnpm build，发布目录 dist，已在 netlify.toml 里配好）"
