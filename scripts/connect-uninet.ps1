[CmdletBinding()]
param(
    [ValidatePattern('^[a-z][a-z0-9-]{4,28}[a-z0-9]$')][string]$Project = 'uninet-517219',
    [ValidatePattern('^[a-z][a-z0-9-]{2,38}[a-z0-9]$')][string]$Vm = 'uninet-portal',
    [ValidatePattern('^[a-z][a-z0-9-]+-[a-z]$')][string]$Zone = 'us-central1-a',
    [ValidatePattern('^[A-Za-z0-9_][A-Za-z0-9_.-]*$')][string]$SshUser,
    [ValidatePattern('^compute\.[0-9]+$')][string]$HostKeyAlias,
    [string]$CaFile,
    [switch]$OpenBrowser
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$listeners = @()
$tunnel = $null
$forward = $null

function Wait-LocalPorts($process, [int[]]$expected, [int]$seconds) {
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        if ($process.HasExited) { throw "Connection process exited with code $($process.ExitCode)." }
        $missing = @()
        foreach ($port in $expected) {
            $client = [Net.Sockets.TcpClient]::new()
            try { $client.Connect('127.0.0.1', $port) }
            catch [Net.Sockets.SocketException] { $missing += $port }
            finally { $client.Dispose() }
        }
        if (!$missing.Count) { return }
        Start-Sleep -Milliseconds 350
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for loopback ports $($missing -join ', ')."
}

function Get-MonitorAddresses {
    $ErrorActionPreference = 'Continue'
    $response = @(& $ssh @sshOptions $destination 'sudo -n /usr/local/sbin/uninet-monitor-addresses' 2>&1)
    [pscustomobject]@{ Code = $LASTEXITCODE; Text = ($response -join [Environment]::NewLine) }
}

function Stop-ConnectionProcess($process) {
    if ($process -and !$process.HasExited) {
        $ErrorActionPreference = 'Continue'
        & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F 2>$null | Out-Null
    }
}

try {
    foreach ($port in 2222, 8443, 3000, 9090, 9093) {
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
        $listener.ExclusiveAddressUse = $true
        try { $listener.Start(); $listeners += $listener }
        catch [Net.Sockets.SocketException] { throw "Local port $port is occupied or unavailable." }
    }
    try { $resolved = @([Net.Dns]::GetHostAddresses('uninet.test')) }
    catch [Net.Sockets.SocketException] { throw 'Map uninet.test to 127.0.0.1 in the Windows hosts file before connecting.' }
    if (!$resolved.Count -or @($resolved | Where-Object { $_.ToString() -ne '127.0.0.1' }).Count) {
        throw 'Map uninet.test exclusively to 127.0.0.1 in the Windows hosts file before connecting.'
    }
    $ssh = (Get-Command ssh.exe -CommandType Application).Source
    $keygen = (Get-Command ssh-keygen.exe -CommandType Application).Source
    $gcloud = (Get-Command gcloud.cmd -CommandType Application).Source
    $curl = (Get-Command curl.exe -CommandType Application).Source
    if ($CaFile) { $CaFile = (Resolve-Path -LiteralPath $CaFile).Path }
    Push-Location -LiteralPath $HOME
    try {
        $key = '.ssh/uninet-iap'
        $knownHosts = '.ssh/known_hosts'
        if (!(Test-Path -LiteralPath $key -PathType Leaf) -or !(Test-Path -LiteralPath $knownHosts -PathType Leaf)) {
            throw 'Install the existing SSH key and independently verified known_hosts entry before connecting.'
        }
        if (!$SshUser) {
            $SshUser = (& $gcloud compute os-login describe-profile "--project=$Project" '--format=value(posixAccounts[0].username)' |
                Out-String).Trim()
            if ($LASTEXITCODE -ne 0 -or $SshUser -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*$') {
                throw 'Unable to determine the OS Login username. Supply -SshUser for your approved profile.'
            }
        }
        if (!$HostKeyAlias) {
            $instance = (& $gcloud compute instances describe $Vm "--project=$Project" "--zone=$Zone" '--format=value(id)' |
                Out-String).Trim()
            if ($LASTEXITCODE -ne 0 -or $instance -notmatch '^[0-9]+$') { throw 'Supply the verified -HostKeyAlias.' }
            $HostKeyAlias = "compute.$instance"
        }
        & $keygen -F $HostKeyAlias -f $knownHosts | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "No trusted SSH host key is installed for $HostKeyAlias." }
        foreach ($listener in $listeners) { $listener.Stop() }
        $listeners = @()

        $start = "& '" + $gcloud.Replace("'", "''") + "' --quiet compute start-iap-tunnel $Vm 22 " +
            "--project=$Project --zone=$Zone --local-host-port=127.0.0.1:2222; " + 'exit $LASTEXITCODE'
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($start))
        $powershell = (Get-Command powershell.exe -CommandType Application).Source
        $tunnel = Start-Process -FilePath $powershell -ArgumentList @('-NoProfile', '-EncodedCommand', $encoded) -WindowStyle Hidden -PassThru
        Wait-LocalPorts $tunnel @(2222) 35

        # Use relative SSH paths from the Windows profile, including Unicode profile paths.
        $sshOptions = @('-F', 'none', '-i', $key, '-p', '2222', '-o', 'IdentitiesOnly=yes',
            '-o', 'StrictHostKeyChecking=yes', '-o', "HostKeyAlias=$HostKeyAlias", '-o', "UserKnownHostsFile=$knownHosts",
            '-o', 'GlobalKnownHostsFile=none', '-o', 'CheckHostIP=no', '-o', 'ConnectTimeout=15',
            '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=2')
        $destination = "$SshUser@127.0.0.1"
        $discovery = Get-MonitorAddresses
        if ($discovery.Code -ne 0 -and $discovery.Text -match 'Permission denied \(publickey\)') {
            if (!(Test-Path -LiteralPath "$key.pub" -PathType Leaf)) { throw 'The existing public key file is missing.' }
            if ((Read-Host 'SSH key was rejected. Type YES to register the existing public key in OS Login for 24 hours') -cne 'YES') {
                throw 'OS Login key was not registered.'
            }
            & $gcloud --quiet compute os-login ssh-keys add "--project=$Project" "--key-file=$key.pub" --ttl=24h | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'OS Login key registration failed.' }
            for ($attempt = 0; $attempt -lt 3; $attempt++) {
                Start-Sleep -Seconds 5
                $discovery = Get-MonitorAddresses
                if ($discovery.Code -eq 0 -or $discovery.Text -notmatch 'Permission denied \(publickey\)') { break }
            }
        }
        if ($discovery.Code -ne 0) {
            throw 'SSH discovery failed. Verify the trusted host key, OS Login identity and approved monitoring helper.'
        }
        $addresses = $discovery.Text | ConvertFrom-Json
        $forwardArgs = $sshOptions + @('-o', 'ExitOnForwardFailure=yes', '-N', '-T', '-L', '127.0.0.1:8443:127.0.0.1:443')
        foreach ($entry in @{grafana=3000; prometheus=9090; alertmanager=9093}.GetEnumerator()) {
            $address = [string]$addresses.($entry.Key)
            $ip = $null
            if ($address -notmatch '^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)\d' -or
                $address -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or ![Net.IPAddress]::TryParse($address, [ref]$ip)) {
                throw "Invalid private address returned for $($entry.Key)."
            }
            $forwardArgs += '-L', ('127.0.0.1:{0}:{1}:{0}' -f $entry.Value, $address)
        }
        $forward = Start-Process -FilePath $ssh -ArgumentList ($forwardArgs + $destination) -WorkingDirectory $HOME -NoNewWindow -PassThru
        Wait-LocalPorts $forward @(8443, 3000, 9090, 9093) 120
        $checks = 'https://uninet.test:8443/healthz', 'http://127.0.0.1:3000/api/health',
            'http://127.0.0.1:9090/-/ready', 'http://127.0.0.1:9093/-/ready'
        foreach ($url in $checks) {
            $options = @('--noproxy', '*', '--silent', '--fail', '--max-time', '10', '--output', 'NUL')
            if ($CaFile -and $url.StartsWith('https://')) { $options += '--cacert', $CaFile }
            & $curl @options $url
            if ($LASTEXITCODE -ne 0) { throw "Readiness check failed for $url. For HTTPS, verify hostname and CA trust." }
        }
        $urls = 'https://uninet.test:8443', 'http://localhost:3000', 'http://localhost:9090', 'http://localhost:9093'
        $urls | Write-Output
        if ($OpenBrowser) { foreach ($url in $urls) { Start-Process $url } }
        Write-Host 'Press Ctrl+C to close all forwards.'
        while (!$forward.WaitForExit(500)) {
            if ($tunnel.HasExited) { throw 'IAP tunnel exited.' }
        }
        if ($forward.ExitCode -ne 0) { throw "SSH forwarding exited with code $($forward.ExitCode)." }
    } finally { Pop-Location }
} finally {
    foreach ($listener in $listeners) { $listener.Stop() }
    Stop-ConnectionProcess $forward
    Stop-ConnectionProcess $tunnel
}
