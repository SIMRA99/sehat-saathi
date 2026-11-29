# Downloads a Whisper model on this computer (using Windows' own certificate store), into stt/models/<name>.
# The Docker build then copies it in, so the container never needs internet access.
#   .\stt\download-model.ps1            -> small (0.5 GB, default)
#   .\stt\download-model.ps1 turbo      -> large-v3-turbo (1.6 GB, better Hindi, slower)
#   .\stt\download-model.ps1 medium     -> medium (1.5 GB)
param([ValidateSet('small', 'medium', 'turbo')][string]$Model = 'small')

$repos = @{ small = 'Systran/faster-whisper-small'; medium = 'Systran/faster-whisper-medium'; turbo = 'mobiuslabsgmbh/faster-whisper-large-v3-turbo' }
$repo = $repos[$Model]
$dest = Join-Path $PSScriptRoot "models\$Model"
New-Item -ItemType Directory -Force $dest | Out-Null
$files = (Invoke-RestMethod "https://huggingface.co/api/models/$repo/tree/main").path | Where-Object { $_ -notin '.gitattributes', 'README.md' }
foreach ($f in $files) {
  $out = Join-Path $dest $f
  if (Test-Path $out) { Write-Host "have $f"; continue }
  Write-Host "downloading $f ..."
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest "https://huggingface.co/$repo/resolve/main/$f" -OutFile "$out.part" -UseBasicParsing
  Move-Item "$out.part" $out
}
Write-Host "Model '$Model' is in $dest"
