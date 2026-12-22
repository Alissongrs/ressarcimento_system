# iniciar.ps1 — liga o processamento local das faturas Claro (uma vez por dia de uso, ou na inicialização do Windows).
# Sobe o receptor (127.0.0.1:8801), que recebe os zips da extensão, e 2 consumidores, que extraem,
# sobem para o Google Drive e gravam os links. Se já estiverem rodando, não duplica.
# Parar: New-Item C:\claro_bf\STOP2 (os consumidores saem) e feche o receptor.
$ErrorActionPreference = 'Stop'
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path $aqui '..\..\..\.venv\Scripts\python.exe' | Resolve-Path
$raiz = 'C:\claro_bf'
New-Item -ItemType Directory -Force $raiz | Out-Null
if (Test-Path "$raiz\STOP2") { Remove-Item "$raiz\STOP2" -Force }

$porta = Get-NetTCPConnection -LocalPort 8801 -State Listen -ErrorAction SilentlyContinue
if ($porta) { Write-Output 'receptor: já estava rodando (porta 8801)' }
else {
  Start-Process -FilePath $py -ArgumentList "`"$aqui\recv_claro.py`"" -WindowStyle Minimized `
    -RedirectStandardOutput "$raiz\recv_claro.out" -RedirectStandardError "$raiz\recv_claro.err"
  Write-Output 'receptor: iniciado (porta 8801)'
}

$rodando = @(Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -like '*consumer_claro.py*' })
for ($i = $rodando.Count + 1; $i -le 2; $i++) {
  Start-Process -FilePath $py -ArgumentList "`"$aqui\consumer_claro.py`" 6" -WindowStyle Minimized `
    -RedirectStandardOutput "$raiz\consumer_claro_$i.out" -RedirectStandardError "$raiz\consumer_claro_$i.err"
}
Write-Output ("consumidores: {0} rodando" -f [Math]::Max(2, $rodando.Count))
