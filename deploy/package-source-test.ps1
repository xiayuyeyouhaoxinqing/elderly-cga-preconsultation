param(
    [string]$SourceRef = 'HEAD',
    [Parameter(Mandatory = $true)][string]$OutDirectory
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
function Read-Git([string[]]$GitArgs) {
    $result = & git -c core.quotepath=false -C $repoRoot @GitArgs
    if ($LASTEXITCODE -ne 0) { throw 'Git命令失败，未完成打包。' }
    return $result
}
if (Read-Git -GitArgs @('status', '--porcelain')) { throw '工作区有未提交内容，请先提交；测试包只交付确定的Git版本。' }
$sourceSha = (Read-Git -GitArgs @('rev-parse', '--verify', '--end-of-options', "$SourceRef^{commit}")).Trim()
$sourceTree = (Read-Git -GitArgs @('rev-parse', "$sourceSha^{tree}")).Trim()
$commitTime = [DateTimeOffset]::Parse((Read-Git -GitArgs @('show', '-s', '--format=%cI', $sourceSha)).Trim())
$targetDirectory = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDirectory)
if ($targetDirectory.Equals($repoRoot,[StringComparison]::OrdinalIgnoreCase) -or
    $targetDirectory.StartsWith($repoRoot + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) {
    throw '测试包请输出到仓库外目录，避免污染工作区。'
}
New-Item -ItemType Directory -Path $targetDirectory -Force | Out-Null
$zipPath = Join-Path $targetDirectory ("elderly-cga-test-" + $sourceSha.Substring(0,12) + '.zip')
if (Test-Path -LiteralPath $zipPath) { throw '该提交的测试包已存在，请使用新的输出目录。' }
$tracked = @(Read-Git -GitArgs @('ls-tree', '-r', '--name-only', $sourceSha))
foreach ($name in $tracked) {
    if ($name -match '(^|/)(node_modules|\.venv|__pycache__|\.git|storage)(/|$)' -or
        $name -match '(^|/)(config\.yaml|\.env|\.env\.production)$' -or
        $name -match '\.(pem|key|p12|pfx|dump|sql\.gz)$') {
        throw "发现不允许交付的已跟踪路径：$name。请核查后再打包。"
    }
}
foreach ($required in @('docs/acceptance/最新测试交接清单.md','backend/uv.lock','frontend/pnpm-lock.yaml')) {
    if ($required -notin $tracked) { throw "指定提交缺少交付文件：$required" }
}
# 固定导出换行，避免宿主机core.autocrlf改变提交中的源码字节。
Read-Git -GitArgs @('-c','core.autocrlf=false','-c','core.eol=lf','archive','--format=zip','--prefix=elderly-cga-preconsultation/',"--output=$zipPath",$sourceSha) | Out-Null
Add-Type -AssemblyName System.IO.Compression
$stream = [IO.File]::Open($zipPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite)
$archive = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Update)
try {
    $info = [ordered]@{
        format = 'elderly-cga-source-test-v1'
        source_commit = $sourceSha
        source_tree = $sourceTree
        source_commit_time = $commitTime.ToString('o')
        package_kind = '源码测试包，需安装依赖及配置隔离服务；不是生产发布镜像'
        guide = 'docs/acceptance/最新测试交接清单.md'
        real_model_and_voice = '按用户要求暂缓，未提供模型密钥'
        private_config_and_patient_data = '不包含'
    }
    $files = @{
        'PACKAGE_INFO.json' = ($info | ConvertTo-Json -Depth 5) + "`n"
        '测试包说明.md' = "# 开始测试`n`n源码提交：$sourceSha`n`n先阅读 docs/acceptance/最新测试交接清单.md。`n这是源码测试包，需安装依赖；API流程需隔离PostgreSQL/Redis及合成账号。`n模型和语音真实联调暂缓。无私有配置、密钥、真实患者或现成API会话。`n不要把Mock演示当真实业务验收。main发布仍需人工确认。`n"
    }
    foreach ($name in ($files.Keys | Sort-Object)) {
        $entryPath = "elderly-cga-preconsultation/$name"
        if ($archive.GetEntry($entryPath)) { throw "包内已有交接元数据：$entryPath" }
        $entry = $archive.CreateEntry($entryPath)
        $entry.LastWriteTime = $commitTime
        $writer = [IO.StreamWriter]::new($entry.Open(),[Text.UTF8Encoding]::new($false))
        try { $writer.Write($files[$name]) } finally { $writer.Dispose() }
    }
} finally { $archive.Dispose(); $stream.Dispose() }
$digest = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$zipPath.sha256", "$digest  $([IO.Path]::GetFileName($zipPath))`n", [Text.UTF8Encoding]::new($false))
Write-Output "源码提交：$sourceSha"
Write-Output "测试包：$zipPath"
Write-Output "SHA-256：$digest"
