# Starts Réplique minimised each time you sign in to Windows.
# Remove it by deleting "Réplique.lnk" from the folder that opens with Win+R, shell:startup.
$ErrorActionPreference = 'Stop'
$node = (Get-Command node).Source
$root = Split-Path -Parent $PSScriptRoot
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Réplique.lnk'
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath = $node
$shortcut.Arguments = '--disable-warning=ExperimentalWarning src\server.mjs'
$shortcut.WorkingDirectory = $root
$shortcut.WindowStyle = 7
$shortcut.Save()
Write-Output "Réplique will start when you sign in. Shortcut: $link"
