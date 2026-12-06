# Install or update Cube Timer on Windows. In PowerShell:
#   irm https://raw.githubusercontent.com/justutsav/CubeTimer/main/install.ps1 | iex
# Code goes to %USERPROFILE%\CubeTimer\app (replaced on every update); your solves and videos stay in
# %USERPROFILE%\CubeTimer\data, which this script never touches. Uninstall: delete that folder and the shortcuts.
# CUBETIMER_HOME overrides %USERPROFILE%\CubeTimer. CUBETIMER_SRC=<folder> installs from a local copy instead.
# Runs inside a function: under "irm | iex" a bare "exit" would close the user's PowerShell window.

function Install-CubeTimer {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'  # the progress bar makes downloads very slow on Windows PowerShell 5.1
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $ctHome = if ($env:CUBETIMER_HOME) { $env:CUBETIMER_HOME } else { Join-Path $HOME 'CubeTimer' }
    $app = Join-Path $ctHome 'app'
    $data = Join-Path $ctHome 'data'

    function Find-Python {
        # 'Continue' here: Windows PowerShell 5.1 turns a native command's stderr into a terminating error under 'Stop'
        $ErrorActionPreference = 'Continue'
        foreach ($name in 'py', 'python', 'python3') {
            $cmd = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
            # the Microsoft Store stub in WindowsApps only opens the Store: skip it
            if (-not $cmd -or $cmd.Source -like '*\WindowsApps\*') { continue }
            # no double quotes in this argument: older PowerShell passes them to native programs unescaped
            $exe = & $cmd.Source -c 'import sys; assert sys.version_info >= (3, 10); print(sys.executable)' 2>$null
            if ($LASTEXITCODE -eq 0 -and $exe) { return "$exe".Trim() }
        }
        return $null
    }

    function Offer($id) {
        $line = "winget install -e --id $id"
        if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
            Write-Host '  winget is not available here: get it from https://www.python.org or https://ffmpeg.org instead.'
            return
        }
        Write-Host "  To install it, run:  $line"
        if ((Read-Host '  Run it now? [y/N]') -notmatch '^[yY]') { return }
        winget install -e --id $id
        # pick up the new PATH without opening a new window
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }

    Write-Host 'Cube Timer installer'
    $py = Find-Python
    if (-not $py) {
        Write-Host 'Cube Timer needs Python 3.10 or newer.'
        Offer 'Python.Python.3.12'
        $py = Find-Python
        if (-not $py) { throw 'Python 3.10+ still not found. Install it from https://www.python.org and run this again.' }
    }
    Write-Host "  Python: $py"
    if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
        Write-Host 'ffmpeg is missing. Without it Cube Timer keeps each camera''s video but cannot build the combined video.'
        Offer 'Gyan.FFmpeg'
    }

    New-Item -ItemType Directory -Force -Path $ctHome, $data | Out-Null
    $tmp = Join-Path $ctHome ('.download.' + [guid]::NewGuid().ToString('N'))
    $new = Join-Path $tmp 'new'
    try {
        New-Item -ItemType Directory -Force -Path $new | Out-Null
        if ($env:CUBETIMER_SRC) {
            Write-Host "  Copying from $env:CUBETIMER_SRC"
            $skip = 'data', 'vendor', '.git', 'node_modules', '.superpowers', '.claude', 'graphify-out', 'test-results', 'playwright-report'
            # top-level skips only: data\ and vendor\ of a checkout are never read
            Get-ChildItem -LiteralPath $env:CUBETIMER_SRC -Force | Where-Object { $skip -notcontains $_.Name } |
                Copy-Item -Destination $new -Recurse -Force
        } else {
            $url = 'https://github.com/justutsav/CubeTimer/archive/refs/heads/main.zip'
            Write-Host "  Downloading $url"
            $zip = Join-Path $tmp 'main.zip'
            Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
            Expand-Archive -LiteralPath $zip -DestinationPath $tmp
            Remove-Item -LiteralPath $new
            Move-Item -LiteralPath (Join-Path $tmp 'CubeTimer-main') -Destination $new
        }
        if (-not (Test-Path -LiteralPath (Join-Path $new 'cubetimer.py'))) { throw 'The download looks incomplete (no cubetimer.py). Nothing was changed.' }

        # Solves kept inside the app folder (a copy that was started by hand with its data there) must survive:
        # move them out before the folder is replaced. Never delete them.
        $inside = Join-Path $app 'data'
        if (Test-Path -LiteralPath $inside) {
            if (-not (Get-ChildItem -LiteralPath $data -Force | Select-Object -First 1)) {
                Remove-Item -LiteralPath $data
                Move-Item -LiteralPath $inside -Destination $data
                Write-Host "  Moved your solves from $inside to $data"
            } else {
                $keep = Join-Path $ctHome ('data-from-app-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
                Move-Item -LiteralPath $inside -Destination $keep
                Write-Host "  Found solves inside the app folder. They are kept in $keep"
            }
        }

        # swap in only after a full download
        $old = "$app.old"
        if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
        if (Test-Path -LiteralPath $app) {
            try { Move-Item -LiteralPath $app -Destination $old }
            catch { throw 'Could not replace the app folder. Close Cube Timer (and any window open in that folder), then run this again.' }
        }
        Move-Item -LiteralPath $new -Destination $app
        if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
    } finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force }
    }

    # pythonw.exe runs without a console window. A shortcut cannot set environment variables, so it sets
    # CUBETIMER_DATA in Python and then runs cubetimer.py; both paths travel as separate quoted arguments.
    $pyw = Join-Path (Split-Path $py) 'pythonw.exe'
    if (-not (Test-Path -LiteralPath $pyw)) { $pyw = $py }
    $code = "import os, sys, runpy; os.environ['CUBETIMER_DATA'] = sys.argv[1]; runpy.run_path(sys.argv[2], run_name='__main__')"
    $launcher = Join-Path $app 'cubetimer.py'
    $icon = Join-Path $app 'web\icon.ico'
    $shell = New-Object -ComObject WScript.Shell
    foreach ($dir in [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) {
        $lnk = $shell.CreateShortcut((Join-Path $dir 'Cube Timer.lnk'))
        $lnk.TargetPath = $pyw
        $lnk.Arguments = "-c `"$code`" `"$data`" `"$launcher`""
        $lnk.WorkingDirectory = $ctHome
        if (Test-Path -LiteralPath $icon) { $lnk.IconLocation = $icon }
        $lnk.Save()
    }
    Write-Host 'Done. Open Cube Timer from the Start menu or the desktop shortcut.'
}

Install-CubeTimer
