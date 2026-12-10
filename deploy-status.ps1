<#
  deploy-status.ps1 - чи дійшла остання збірка на живий сайт GitHub Pages.

  Запуск:   powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy-status.ps1
  Результат: код 0 - на сайті та сама «Збірка №N», що в origin/main; інакше 1 і підказка, що робити.
  Мережевий, тому не входить у verify.ps1. Запускати після кожного git push.

  Файл зберігати в UTF-8 з BOM.
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location $PSScriptRoot

$Repo    = 'Callemul/RTTTL_creator_Piano_mode_UA'
$SiteUrl = 'https://callemul.github.io/RTTTL_creator_Piano_mode_UA/'
$Pattern = 'Збірка №\d+[^<]*'

git fetch origin --quiet
$notPushed = [int](git rev-list --count origin/main..main)
if ($notPushed -gt 0) {
    Write-Host "Не відправлено на GitHub комітів: $notPushed. Сайт їх не покаже, поки немає git push (лише з дозволу людини)."
}

$tmp = Join-Path $env:TEMP "rtttl_origin_main_$(Get-Random).html"
try {
    cmd /c "git show origin/main:rtttl_micro_bit.html > `"$tmp`""
    $expected = [regex]::Match([IO.File]::ReadAllText($tmp, [Text.Encoding]::UTF8), $Pattern).Value
} finally {
    Remove-Item $tmp -ErrorAction SilentlyContinue
}

$resp = Invoke-WebRequest "$SiteUrl`?nocache=$(Get-Random)" -UseBasicParsing
$live = [regex]::Match([Text.Encoding]::UTF8.GetString($resp.RawContentStream.ToArray()), $Pattern).Value

Write-Host "origin/main: $expected"
Write-Host "Живий сайт:  $live"

if ($expected -and $expected -eq $live) {
    Write-Host 'Сайт оновлено.'
    exit 0
}

$run = $null
if (Get-Command gh -ErrorAction SilentlyContinue) {
    $run = gh run list -R $Repo -w pages.yml -L 1 --json databaseId,status,conclusion | ConvertFrom-Json | Select-Object -First 1
}
if (-not $run) {
    Write-Host "Сайт відстає. Подивіться Actions: https://github.com/$Repo/actions"
} elseif ($run.status -ne 'completed') {
    Write-Host "Деплой ще йде (запуск $($run.databaseId), стан $($run.status)). Запустіть скрипт ще раз за 1-2 хвилини."
} elseif ($run.conclusion -ne 'success') {
    Write-Host "Останній деплой упав (запуск $($run.databaseId)). Лог: gh run view $($run.databaseId) -R $Repo --log-failed"
    Write-Host "Перезапуск: gh run rerun $($run.databaseId) -R $Repo"
} else {
    Write-Host 'Деплой успішний, але сайт ще віддає стару версію (кеш до ~10 хв). Перевірте пізніше.'
}
exit 1
