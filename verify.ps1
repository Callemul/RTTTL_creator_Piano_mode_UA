<#
  verify.ps1 — одна команда перевірки проєкту.

  Запуск:   powershell -NoProfile -ExecutionPolicy Bypass -File .\verify.ps1
            pwsh -NoProfile -File .\verify.ps1
  Контракт: останній рядок — «Підсумок: N пройшло, M впало».
            Код виходу 0 лише тоді, коли M = 0 і N > 0; інакше 1.

  Файл збережено в UTF-8 з BOM. Без BOM Windows PowerShell 5.1 прочитає його як ANSI і зіпсує кирилицю.
#>
param(
    # Показувати вивід проєктних перевірок і тоді, коли вони пройшли.
    [switch]$ShowOutput
)

# ---------------------------------------------------------------------------
# Проєктні перевірки: одна команда — один рядок у фігурних дужках.
# Перевірка пройдена, якщо команда завершилась без помилки й з кодом виходу 0.
# Команди виконуються в корені проєкту. Першою варто мати наскрізний smoke-тест
# головного сценарію. Поки список порожній, verify перевіряє лише каркас.
# ---------------------------------------------------------------------------
$ProjectChecks = @(
    { node --test tests/rtttl_core.test.mjs }
    { node --test tests/build_version.test.mjs }
    { if ((git config --get core.hooksPath) -ne '.githooks') { throw 'Хук номера збірки вимкнено: git config core.hooksPath .githooks' } }
)

# Імена файлів, схожих на секрети (шаблони -like, регістр не важить).
$SecretPatterns = @(
    '.env', '.env.*', '.dev.vars', 'secrets.*', 'config.local.*', 'settings.local.*',
    '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', '*.keystore',
    'keystore.properties', 'local.properties', 'google-services.json',
    'credentials*.json', 'client_secret*.json', 'service-account*.json', 'token.json',
    'id_rsa', 'id_ecdsa', 'id_ed25519'
)
# Заготовки з порожніми полями — не секрети.
$SecretExceptions = @('*.example', '*.example.*', '*.sample', '*.template')

$AgentsMaxLines = 100

# ---------------------------------------------------------------------------
$Root = $PSScriptRoot
$script:ProjectFilesCache = $null
$script:Passed = 0
$script:Failed = 0

function Write-Check {
    param([bool]$Ok, [string]$Name, [string]$Detail)
    if ($Ok) {
        $script:Passed++
        Write-Host ('  OK     ' + $Name) -ForegroundColor Green
    } else {
        $script:Failed++
        Write-Host ('  ВПАЛО  ' + $Name) -ForegroundColor Red
    }
    if ($Detail) { Write-Host ('         ' + $Detail) }
}

function Invoke-Git {
    param([string[]]$GitArgs)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & git @GitArgs 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    return [pscustomobject]@{ Code = $code; Output = @($out) }
}

function Test-SecretName {
    param([string]$FileName)
    foreach ($e in $SecretExceptions) { if ($FileName -like $e) { return $false } }
    foreach ($p in $SecretPatterns) { if ($FileName -like $p) { return $true } }
    return $false
}

function Read-Text {
    param([string]$FilePath)
    return [IO.File]::ReadAllText($FilePath, [Text.Encoding]::UTF8)
}

# Файли проєкту відносно кореня, через «/»: відстежувані git і неігноровані нові, без видалених.
function Get-ProjectFiles {
    if ($null -ne $script:ProjectFilesCache) { return $script:ProjectFilesCache }
    if ($hasGit -and $isRepo) {
        $r = Invoke-Git @('-C', $Root, '-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard')
        $list = @($r.Output | Where-Object { $_ } | Sort-Object -Unique)
    } else {
        $list = @(Get-ChildItem -LiteralPath $Root -Recurse -File -Force -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\(node_modules|\.venv|\.git)\\' } |
            ForEach-Object { $_.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/') })
    }
    $script:ProjectFilesCache = @($list | Where-Object { Test-Path -LiteralPath (Join-Path $Root $_) -PathType Leaf })
    return $script:ProjectFilesCache
}

$prevEncoding = $null
try {
    $prevEncoding = [Console]::OutputEncoding
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
} catch { $prevEncoding = $null }

try {
    Write-Host "Перевірка проєкту: $Root"

    $hasGit = [bool](Get-Command git -ErrorAction SilentlyContinue)
    $isRepo = Test-Path -LiteralPath (Join-Path $Root '.git')

    # 1. Секрети не відстежуються git і не потраплять у нього через «git add -A».
    $name = 'Секрети не відстежуються git'
    if (-not $hasGit) {
        Write-Check $false $name 'git не знайдено в PATH.'
    } elseif (-not $isRepo) {
        Write-Check $false $name 'У корені проєкту немає git-репозиторію: виконайте git init.'
    } else {
        $tracked = Invoke-Git @('-C', $Root, '-c', 'core.quotepath=false', 'ls-files')
        $untracked = Invoke-Git @('-C', $Root, '-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard')
        if ($tracked.Code -ne 0 -or $untracked.Code -ne 0) {
            Write-Check $false $name ('git ls-files не спрацював: ' + (($tracked.Output + $untracked.Output) -join ' '))
        } else {
            $inGit = @($tracked.Output | Where-Object { $_ -and (Test-SecretName ($_ -split '/')[-1]) })
            $willGo = @($untracked.Output | Where-Object { $_ -and (Test-SecretName ($_ -split '/')[-1]) })
            if ($inGit.Count -gt 0) {
                Write-Check $false $name ('У git: ' + ($inGit -join ', ') + '. Приберіть з індексу (git rm --cached <файл>), додайте шаблон у розділ «Секрети» .gitignore і замініть сам секрет: він міг потрапити в історію.')
            } elseif ($willGo.Count -gt 0) {
                Write-Check $false $name ('Не ігноруються і потраплять у git з наступним «git add -A»: ' + ($willGo -join ', ') + '. Додайте їх у розділ «Секрети» .gitignore.')
            } else {
                Write-Check $true $name ('файлів у git: ' + @($tracked.Output | Where-Object { $_ }).Count + ', схожих на секрети немає')
            }
        }
    }

    # 2. Розділ «Секрети» в .gitignore закриває .env.
    $name = '.gitignore закриває .env'
    if (-not $hasGit -or -not $isRepo) {
        Write-Check $false $name 'Немає git-репозиторію — .gitignore не діє.'
    } else {
        $r = Invoke-Git @('-C', $Root, 'check-ignore', '-q', '--no-index', '.env')
        if ($r.Code -eq 0) { Write-Check $true $name '' }
        else { Write-Check $false $name 'Додайте .env і .env.* у розділ «Секрети» файлу .gitignore.' }
    }

    # 3. AGENTS.md лишається коротким: це правила, а не журнал.
    $name = "AGENTS.md не довший за $AgentsMaxLines рядків"
    $agentsPath = Join-Path $Root 'AGENTS.md'
    if (-not (Test-Path -LiteralPath $agentsPath)) {
        Write-Check $false $name 'Файлу AGENTS.md немає.'
    } else {
        $lines = [IO.File]::ReadAllLines($agentsPath, [Text.Encoding]::UTF8).Count
        if ($lines -le $AgentsMaxLines) { Write-Check $true $name "рядків: $lines" }
        else { Write-Check $false $name "рядків: $lines. Журнал і подробиці винесіть у docs/, у AGENTS.md лишіть чинні правила." }
    }

    # 4. Файли інших агентів лише посилаються на AGENTS.md, а не копіюють правила.
    $name = 'CLAUDE.md = @AGENTS.md (GEMINI.md — лише посилання)'
    $claudePath = Join-Path $Root 'CLAUDE.md'
    $geminiPath = Join-Path $Root 'GEMINI.md'
    $problems = @()
    if (-not (Test-Path -LiteralPath $claudePath)) {
        $problems += 'немає CLAUDE.md (потрібен один рядок @AGENTS.md)'
    } elseif ((Read-Text $claudePath).Trim() -cne '@AGENTS.md') {
        $problems += 'CLAUDE.md має містити лише рядок @AGENTS.md, правила пишуть в AGENTS.md'
    }
    if (Test-Path -LiteralPath $geminiPath) {
        $g = Read-Text $geminiPath
        $gLines = @($g -split "`r?`n" | Where-Object { $_.Trim() }).Count
        if ($g -notmatch 'AGENTS\.md' -or $gLines -gt 3) {
            $problems += 'GEMINI.md має лише посилатися на AGENTS.md (не більше 3 непорожніх рядків)'
        }
    }
    if ($problems.Count -eq 0) { Write-Check $true $name '' }
    else { Write-Check $false $name ($problems -join '; ') }

    # 5. Скрипти .ps1 з не-ASCII символами збережено в UTF-8 з BOM.
    $name = 'Скрипти .ps1 з кирилицею мають BOM'
    if ($hasGit -and $isRepo) {
        $ps1 = @((Invoke-Git @('-C', $Root, '-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '--', '*.ps1')).Output |
            Where-Object { $_ } | ForEach-Object { Join-Path $Root $_ })
    } else {
        $ps1 = @(Get-ChildItem -LiteralPath $Root -Filter *.ps1 -File -Recurse -Depth 3 -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -notmatch '\\(node_modules|\.venv|\.git)\\' } | ForEach-Object { $_.FullName })
    }
    $noBom = @()
    foreach ($f in $ps1) {
        if (-not (Test-Path -LiteralPath $f)) { continue }
        $bytes = [IO.File]::ReadAllBytes($f)
        $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
        if ($hasBom) { continue }
        for ($i = 0; $i -lt $bytes.Length; $i++) {
            if ($bytes[$i] -gt 0x7F) { $noBom += $f.Substring($Root.Length).TrimStart('\', '/'); break }
        }
    }
    if ($noBom.Count -eq 0) { Write-Check $true $name ('скриптів: ' + $ps1.Count) }
    else { Write-Check $false $name ('Без BOM: ' + ($noBom -join ', ') + '. Збережіть як «UTF-8 with BOM».') }

    # --- Перевірка типу «content-site»: links ---
    try {
        & {
            # Відносні посилання в .md і .html ведуть на наявні файли проєкту.
            # Зовнішні адреси (http, https, mailto, tel, data, javascript) і якорі «#…» не перевіряються.
            # Абсолютний шлях на диск (C:\…, file:) — помилка: на іншій машині його немає.
            $name = 'Відносні посилання ведуть на наявні файли'
            $files = @(Get-ProjectFiles)
            # raw/ — недоторкані оригінали: їхні посилання не виправляють, тому й не перевіряють.
            $docs = @($files | Where-Object { $_ -match '\.(md|html?)$' -and $_ -notmatch '^raw/' })
            $known = @{}
            foreach ($f in $files) {
                $leaf = ($f -split '/')[-1]
                $known[$leaf] = $true
                if ($leaf -match '^(.+)\.md$') { $known[$Matches[1]] = $true }
            }
            $rootFull = [IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
            $bad = New-Object System.Collections.Generic.List[string]
            $count = 0
            foreach ($doc in $docs) {
                $text = Read-Text (Join-Path $Root $doc)
                $text = [regex]::Replace($text, '(?ms)^[ \t]*(```|~~~).*?^[ \t]*\1[^\r\n]*$', '')
                $text = [regex]::Replace($text, '(?s)<!--.*?-->', '')
                $text = [regex]::Replace($text, '`[^`\r\n]*`', '')
                $links = New-Object System.Collections.Generic.List[string]
                $wiki = New-Object System.Collections.Generic.List[string]
                if ($doc -match '\.md$') {
                    foreach ($m in [regex]::Matches($text, '\]\(\s*<([^>\r\n]+)>')) { $links.Add($m.Groups[1].Value) }
                    foreach ($m in [regex]::Matches($text, '\]\(\s*([^)<\s]+)(\s+"[^"]*")?\s*\)')) { $links.Add($m.Groups[1].Value) }
                    foreach ($m in [regex]::Matches($text, '(?m)^ {0,3}\[[^\]\r\n]+\]:\s*<?([^\s>]+)>?')) { $links.Add($m.Groups[1].Value) }
                    foreach ($m in [regex]::Matches($text, '\[\[([^\]\|#\r\n]+)')) { $wiki.Add($m.Groups[1].Value.Trim()) }
                }
                foreach ($m in [regex]::Matches($text, '(?i)\b(?:href|src)\s*=\s*["'']([^"''\r\n]+)["'']')) { $links.Add($m.Groups[1].Value) }

                $docDir = Split-Path -Parent (Join-Path $Root $doc)
                foreach ($link in $links) {
                    $t = $link.Trim()
                    if (-not $t -or $t.StartsWith('#') -or $t -match '\{\{|\$\{|^\{') { continue }
                    $count++
                    if ($t -match '^[A-Za-z]:[\\/]' -or $t -match '^(?i)file:' -or $t.StartsWith('\\')) {
                        $bad.Add("$doc → $t (абсолютний шлях цієї машини)")
                        continue
                    }
                    if ($t -match '^[A-Za-z][A-Za-z0-9+.-]*:') { continue }
                    $t = ($t -split '[#?]')[0]
                    if (-not $t) { continue }
                    try { $t = [uri]::UnescapeDataString($t) } catch { }
                    if ($t.StartsWith('/')) { $full = Join-Path $Root $t.TrimStart('/') } else { $full = Join-Path $docDir $t }
                    $full = [IO.Path]::GetFullPath($full)
                    if (-not ($full.TrimEnd('\') + '\').StartsWith($rootFull, [StringComparison]::OrdinalIgnoreCase)) {
                        $bad.Add("$doc → $link (веде за межі проєкту)")
                    } elseif (-not (Test-Path -LiteralPath $full)) {
                        $bad.Add("$doc → $link")
                    }
                }
                foreach ($w in $wiki) {
                    $count++
                    $leaf = ($w.Replace('\', '/') -split '/')[-1]
                    if (-not $known.ContainsKey($leaf)) { $bad.Add("$doc → [[$w]]") }
                }
            }
            if ($bad.Count -eq 0) {
                Write-Check $true $name ("документів: {0}, посилань: {1}" -f $docs.Count, $count)
            } else {
                $shown = @($bad | Select-Object -First 10)
                $more = ''
                if ($bad.Count -gt 10) { $more = " … і ще $($bad.Count - 10)" }
                Write-Check $false $name ("битих: $($bad.Count): " + ($shown -join '; ') + $more)
            }
        }
    } catch {
        Write-Check $false 'Перевірка типу: links' ('перевірка зламалась: ' + $_.Exception.Message)
    }

    # --- Перевірка типу «content-site»: queue-evidence ---
    try {
        & {
            # У черзі задач ЧЕРГА.md рядок зі статусом «готово» (✅, ☑, [x], зроблено, перевірено, done) мусить мати
            # заповнений стовпець «Доказ»: команду й підсумок, файл звіту чи де перевірено наживо.
            $name = 'ЧЕРГА.md: «готово» лише з доказом'
            $queuePath = Join-Path $Root 'ЧЕРГА.md'
            if (-not (Test-Path -LiteralPath $queuePath)) {
                Write-Check $false $name 'Немає ЧЕРГА.md у корені проєкту.'
                return
            }
            $done = '(?i)^(✅|☑️?|\[x\]|готово|зроблено|перевірено|done|verified)(\s|$|[.,:;!])'
            $empty = '^(|-|—|–|\?|_+|…)$'
            $statusCol = -1; $proofCol = -1; $tables = 0; $rows = 0; $ready = 0
            $bad = @()
            $lineNo = 0
            $nul = [string][char]0   # тимчасова заміна для «\|» усередині клітинки
            foreach ($line in [IO.File]::ReadAllLines($queuePath, [Text.Encoding]::UTF8)) {
                $lineNo++
                $t = $line.Trim()
                if (-not $t.StartsWith('|')) { $statusCol = -1; $proofCol = -1; continue }
                $cells = @(($t.Trim('|') -replace '\\\|', $nul) -split '\|' | ForEach-Object { $_.Replace($nul, '|').Trim() })
                if ($statusCol -lt 0) {
                    for ($c = 0; $c -lt $cells.Count; $c++) {
                        if ($cells[$c] -match '^(?i)статус$') { $statusCol = $c }
                        if ($cells[$c] -match '^(?i)доказ') { $proofCol = $c }
                    }
                    if ($statusCol -ge 0 -and $proofCol -ge 0) { $tables++ } else { $statusCol = -1; $proofCol = -1 }
                    continue
                }
                if ($t -match '^\|[\s:|-]+\|?$') { continue }
                $rows++
                $status = ''; $proof = ''
                if ($statusCol -lt $cells.Count) { $status = $cells[$statusCol] }
                if ($proofCol -lt $cells.Count) { $proof = $cells[$proofCol] }
                if ($status -match $done) {
                    $ready++
                    if ($proof -match $empty) { $bad += "рядок $lineNo" }
                }
            }
            if ($tables -eq 0) {
                Write-Check $false $name 'У ЧЕРГА.md немає таблиці зі стовпцями «Статус» і «Доказ».'
            } elseif ($bad.Count -eq 0) {
                Write-Check $true $name "задач: $rows, готових: $ready, усі з доказом"
            } else {
                Write-Check $false $name ("«готово» без доказу: " + ($bad -join ', ') + '. Впишіть доказ або поверніть статус «в роботі».')
            }
        }
    } catch {
        Write-Check $false 'Перевірка типу: queue-evidence' ('перевірка зламалась: ' + $_.Exception.Message)
    }

    # 6. Проєктні перевірки.
    foreach ($check in $ProjectChecks) {
        $label = $check.ToString().Trim()
        $global:LASTEXITCODE = 0
        $threw = $false
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        Push-Location -LiteralPath $Root
        try {
            $out = @(& $check 2>&1 | ForEach-Object { "$_" })
        } catch {
            $threw = $true
            $out = @("$_")
        } finally {
            Pop-Location
            $ErrorActionPreference = $prev
        }
        $code = $LASTEXITCODE
        $ok = (-not $threw) -and ($code -eq 0 -or $null -eq $code)
        $detail = ''
        if (-not $ok) { $detail = "код виходу $code" }
        Write-Check $ok $label $detail
        if (($ShowOutput -or -not $ok) -and $out.Count -gt 0) {
            $out | Select-Object -Last 40 | ForEach-Object { Write-Host ('         | ' + $_) }
        }
    }

    # Попередження: не впливають на підсумок, але їх видно щоразу.
    if ($ProjectChecks.Count -eq 0) {
        Write-Host ''
        Write-Host '  ================================================================' -ForegroundColor Yellow
        Write-Host '  УВАГА: список проєктних перевірок порожній.' -ForegroundColor Yellow
        Write-Host '  Зелений підсумок зараз означає лише, що пройшли вбудовані перевірки, а не що результат працює.' -ForegroundColor Yellow
        Write-Host '  Додайте команди в $ProjectChecks на початку verify.ps1 — одна на рядок.' -ForegroundColor Yellow
        Write-Host '  ================================================================' -ForegroundColor Yellow
    }
    if ($hasGit -and $isRepo) {
        $remotes = @((Invoke-Git @('-C', $Root, 'remote')).Output | Where-Object { $_ })
        if ($remotes.Count -eq 0) {
            Write-Host '  УВАГА: немає git remote — робота існує лише на цьому диску. Підключіть приватний репозиторій.' -ForegroundColor Yellow
        }
        $dirty = @((Invoke-Git @('-C', $Root, 'status', '--porcelain')).Output | Where-Object { $_ })
        if ($dirty.Count -gt 0) {
            Write-Host "  Незакомічених файлів: $($dirty.Count). Якщо задачу завершено, а перевірки зелені, — час комітити." -ForegroundColor Yellow
        }
    }

    Write-Host ''
    $total = $script:Passed + $script:Failed
    $color = 'Green'
    if ($script:Failed -gt 0 -or $total -eq 0) { $color = 'Red' }
    Write-Host ("Підсумок: {0} пройшло, {1} впало" -f $script:Passed, $script:Failed) -ForegroundColor $color
} finally {
    if ($null -ne $prevEncoding) { try { [Console]::OutputEncoding = $prevEncoding } catch { } }
}

if ($script:Failed -eq 0 -and $script:Passed -gt 0) { exit 0 }
exit 1
