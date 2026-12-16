[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateRange(1024, 65535)]
    [int]$ListenPort,

    [Parameter(Mandatory = $true)]
    [ValidateRange(1024, 65535)]
    [int]$TargetPort,

    [ValidateLength(16, 256)]
    [string]$Token = $env:SIMNAV_FR24_CDP_TOKEN,

    [Parameter(Mandatory = $true)]
    [string]$ReadyFile,

    [string[]]$ListenAddress = @()
)

$ErrorActionPreference = "Stop"
if (-not $Token) {
    throw "SIMNAV_FR24_CDP_TOKEN is required."
}

function Test-PrivateBridgeIPv4([System.Net.IPAddress]$Address) {
    if ($Address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
        return $false
    }
    $Bytes = $Address.GetAddressBytes()
    if ($Bytes[0] -eq 10) { return $true }
    if ($Bytes[0] -eq 172 -and $Bytes[1] -ge 16 -and $Bytes[1] -le 31) { return $true }
    if ($Bytes[0] -eq 192 -and $Bytes[1] -eq 168) { return $true }
    if ($Bytes[0] -eq 169 -and $Bytes[1] -eq 254) { return $true }
    return $false
}

function Resolve-BridgeBindAddresses([string[]]$ExplicitAddresses) {
    $Parsed = [System.Collections.Generic.List[System.Net.IPAddress]]::new()
    $Seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)

    $AddAddress = {
        param([System.Net.IPAddress]$Addr)
        if ($null -ne $Addr -and $Seen.Add($Addr.ToString())) {
            $Parsed.Add($Addr)
        }
    }

    $Requested = @($ExplicitAddresses | Where-Object { $_ -and $_.Trim().Length -gt 0 })
    if ($Requested.Count -eq 0 -and $env:SIMNAV_FR24_BRIDGE_BIND_ADDRESS) {
        $Requested = @($env:SIMNAV_FR24_BRIDGE_BIND_ADDRESS -split '[,;\s]+' | Where-Object { $_ -and $_.Trim().Length -gt 0 })
    }

    if ($Requested.Count -gt 0) {
        foreach ($Raw in $Requested) {
            $Address = [System.Net.IPAddress]::Parse($Raw.Trim())
            & $AddAddress $Address
        }
        return ,$Parsed.ToArray()
    }

    # Never bind 0.0.0.0 by default so the bridge is not exposed on physical LAN adapters.
    # Bind loopback (for local host probes and Docker Desktop localhost proxy) plus any
    # active private Docker/WSL/Hyper-V virtual bridge IPv4 interfaces.
    & $AddAddress ([System.Net.IPAddress]::Loopback)
    $VirtualAdapterPattern = '(?i)(vEthernet.*(WSL|Docker|Default Switch|Hyper-V)|WSL|DockerNAT|Docker Desktop|Hyper-V Virtual Ethernet)'
    foreach ($Nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
        if ($Nic.OperationalStatus -ne [System.Net.NetworkInformation.OperationalStatus]::Up) {
            continue
        }
        if ($Nic.Name -notmatch $VirtualAdapterPattern -and $Nic.Description -notmatch $VirtualAdapterPattern) {
            continue
        }
        foreach ($Unicast in $Nic.GetIPProperties().UnicastAddresses) {
            if (Test-PrivateBridgeIPv4 $Unicast.Address) {
                & $AddAddress $Unicast.Address
            }
        }
    }
    return ,$Parsed.ToArray()
}

$BridgeSource = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

public sealed class SimNavFR24BridgeServer : IDisposable
{
    private const int MaxHeaderBytes = 65536;
    private const int HalfCloseGraceMs = 15000;

    private static readonly Regex TokenHeaderRegex = new Regex(@"^(?i:X-CDP-Token):\s*(.*)$", RegexOptions.Compiled);
    private static readonly Regex UpgradeWsRegex = new Regex(@"^(?i:Upgrade):\s*websocket\s*$", RegexOptions.Compiled);
    private static readonly Regex HostHeaderRegex = new Regex(@"^(?i:Host):", RegexOptions.Compiled);
    private static readonly Regex OriginHeaderRegex = new Regex(@"^(?i:Origin):", RegexOptions.Compiled);
    private static readonly Regex ConnectionHeaderRegex = new Regex(@"^(?i:Connection):", RegexOptions.Compiled);

    private readonly IPAddress[] _bindAddresses;
    private readonly int _listenPort;
    private readonly int _targetPort;
    private readonly string _token;
    private readonly List<TcpListener> _listeners = new List<TcpListener>();
    private readonly CancellationTokenSource _shutdown = new CancellationTokenSource();

    public SimNavFR24BridgeServer(IPAddress[] bindAddresses, int listenPort, int targetPort, string token)
    {
        _bindAddresses = bindAddresses;
        _listenPort = listenPort;
        _targetPort = targetPort;
        _token = token;
    }

    public void Start()
    {
        foreach (IPAddress address in _bindAddresses)
        {
            TcpListener listener = new TcpListener(address, _listenPort);
            listener.Start(32);
            _listeners.Add(listener);
        }
        if (_listeners.Count == 0)
        {
            throw new InvalidOperationException("No bind addresses were configured for the FR24 browser bridge.");
        }
    }

    public void RunUntilCancelled()
    {
        List<Task> acceptLoops = new List<Task>(_listeners.Count);
        foreach (TcpListener listener in _listeners)
        {
            acceptLoops.Add(AcceptLoopAsync(listener, _shutdown.Token));
        }
        Task.WhenAll(acceptLoops).GetAwaiter().GetResult();
    }

    public void Stop()
    {
        try { _shutdown.Cancel(); } catch { }
        foreach (TcpListener listener in _listeners)
        {
            try { listener.Stop(); } catch { }
        }
    }

    public void Dispose()
    {
        Stop();
        _shutdown.Dispose();
    }

    private async Task AcceptLoopAsync(TcpListener listener, CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            TcpClient client;
            try
            {
                client = await listener.AcceptTcpClientAsync().ConfigureAwait(false);
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch (SocketException)
            {
                if (cancellationToken.IsCancellationRequested) break;
                continue;
            }
            catch
            {
                if (cancellationToken.IsCancellationRequested) break;
                continue;
            }

            Task _ = Task.Run(() => HandleClientAsync(client, cancellationToken));
        }
    }

    private async Task HandleClientAsync(TcpClient client, CancellationToken serverCancellation)
    {
        TcpClient target = null;
        try
        {
            client.NoDelay = true;
            client.ReceiveTimeout = 15000;
            client.SendTimeout = 15000;
            NetworkStream clientStream = client.GetStream();

            byte[] headerBytes = await ReadHttpHeaderAsync(clientStream, serverCancellation).ConfigureAwait(false);
            if (headerBytes == null)
            {
                return;
            }

            byte[] authorizedHeader = ConvertAuthorizedHeader(headerBytes);
            if (authorizedHeader == null)
            {
                await WriteHttpErrorAsync(clientStream, 403, "Forbidden", serverCancellation).ConfigureAwait(false);
                return;
            }

            target = new TcpClient();
            target.NoDelay = true;
            await target.ConnectAsync(IPAddress.Loopback, _targetPort).ConfigureAwait(false);
            NetworkStream targetStream = target.GetStream();

            await targetStream.WriteAsync(authorizedHeader, 0, authorizedHeader.Length, serverCancellation).ConfigureAwait(false);
            await targetStream.FlushAsync(serverCancellation).ConfigureAwait(false);

            using (CancellationTokenSource clientToTargetCts = CancellationTokenSource.CreateLinkedTokenSource(serverCancellation))
            using (CancellationTokenSource targetToClientCts = CancellationTokenSource.CreateLinkedTokenSource(serverCancellation))
            {
                Task clientToTarget = ForwardClientToTargetAsync(clientStream, targetStream, target, clientToTargetCts.Token);
                Task targetToClient = ForwardTargetToClientAsync(targetStream, clientStream, client, clientToTargetCts, targetToClientCts.Token);

                Task firstFinished = await Task.WhenAny(clientToTarget, targetToClient).ConfigureAwait(false);
                if (firstFinished == clientToTarget)
                {
                    // Client finished sending or half-closed its write side.
                    // Wait for the server response to finish writing back to the client.
                    Task grace = Task.Delay(HalfCloseGraceMs, serverCancellation);
                    Task completed = await Task.WhenAny(targetToClient, grace).ConfigureAwait(false);
                    if (completed != targetToClient)
                    {
                        targetToClientCts.Cancel();
                    }
                }

                try { await targetToClient.ConfigureAwait(false); } catch { }
                try { clientToTargetCts.Cancel(); } catch { }
                try { await clientToTarget.ConfigureAwait(false); } catch { }
            }
        }
        catch
        {
            // A browser tab closing normally tears down one side of the socket.
            // The bridge carries no response bodies into logs.
        }
        finally
        {
            if (target != null)
            {
                try { target.Dispose(); } catch { }
            }
            try { client.Dispose(); } catch { }
        }
    }

    private static async Task ForwardClientToTargetAsync(
        NetworkStream clientStream,
        NetworkStream targetStream,
        TcpClient target,
        CancellationToken cancellationToken)
    {
        byte[] buffer = new byte[16384];
        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                int read = await clientStream.ReadAsync(buffer, 0, buffer.Length, cancellationToken).ConfigureAwait(false);
                if (read <= 0)
                {
                    await targetStream.FlushAsync(cancellationToken).ConfigureAwait(false);
                    try { target.Client.Shutdown(SocketShutdown.Send); } catch { }
                    break;
                }
                await targetStream.WriteAsync(buffer, 0, read, cancellationToken).ConfigureAwait(false);
                await targetStream.FlushAsync(cancellationToken).ConfigureAwait(false);
            }
        }
        catch
        {
            // Expected on cancellation or peer reset.
        }
    }

    private static async Task ForwardTargetToClientAsync(
        NetworkStream targetStream,
        NetworkStream clientStream,
        TcpClient client,
        CancellationTokenSource clientToTargetCts,
        CancellationToken cancellationToken)
    {
        byte[] buffer = new byte[16384];
        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                int read = await targetStream.ReadAsync(buffer, 0, buffer.Length, cancellationToken).ConfigureAwait(false);
                if (read <= 0)
                {
                    await clientStream.FlushAsync(cancellationToken).ConfigureAwait(false);
                    try { client.Client.Shutdown(SocketShutdown.Send); } catch { }
                    break;
                }
                await clientStream.WriteAsync(buffer, 0, read, cancellationToken).ConfigureAwait(false);
                await clientStream.FlushAsync(cancellationToken).ConfigureAwait(false);
            }
        }
        catch
        {
            // Expected on cancellation or peer reset.
        }
        finally
        {
            try { clientToTargetCts.Cancel(); } catch { }
        }
    }

    private static async Task<byte[]> ReadHttpHeaderAsync(NetworkStream stream, CancellationToken cancellationToken)
    {
        List<byte> bytes = new List<byte>(1024);
        byte[] single = new byte[1];
        while (bytes.Count < MaxHeaderBytes)
        {
            int read = await stream.ReadAsync(single, 0, 1, cancellationToken).ConfigureAwait(false);
            if (read <= 0)
            {
                return null;
            }
            bytes.Add(single[0]);
            int count = bytes.Count;
            if (count >= 4 &&
                bytes[count - 4] == 13 &&
                bytes[count - 3] == 10 &&
                bytes[count - 2] == 13 &&
                bytes[count - 1] == 10)
            {
                return bytes.ToArray();
            }
        }
        throw new InvalidOperationException("The browser-control request header exceeded 64 KiB.");
    }

    private static async Task WriteHttpErrorAsync(
        NetworkStream stream,
        int status,
        string reason,
        CancellationToken cancellationToken)
    {
        string body = "Browser bridge rejected the request.";
        int bodyLength = Encoding.UTF8.GetByteCount(body);
        string response = "HTTP/1.1 " + status + " " + reason + "\r\n" +
            "Content-Type: text/plain; charset=utf-8\r\n" +
            "Content-Length: " + bodyLength + "\r\n" +
            "Connection: close\r\n\r\n" + body;
        byte[] data = Encoding.UTF8.GetBytes(response);
        await stream.WriteAsync(data, 0, data.Length, cancellationToken).ConfigureAwait(false);
        await stream.FlushAsync(cancellationToken).ConfigureAwait(false);
    }

    private static bool FixedTimeEquals(string left, string right)
    {
        byte[] leftBytes = Encoding.UTF8.GetBytes(left ?? string.Empty);
        byte[] rightBytes = Encoding.UTF8.GetBytes(right ?? string.Empty);
        int difference = leftBytes.Length ^ rightBytes.Length;
        int count = Math.Max(leftBytes.Length, rightBytes.Length);
        for (int index = 0; index < count; index++)
        {
            byte lb = index < leftBytes.Length ? leftBytes[index] : (byte)0;
            byte rb = index < rightBytes.Length ? rightBytes[index] : (byte)0;
            difference |= (lb ^ rb);
        }
        return difference == 0;
    }

    private byte[] ConvertAuthorizedHeader(byte[] headerBytes)
    {
        string headerText = Encoding.ASCII.GetString(headerBytes);
        string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        string providedToken = string.Empty;
        bool isWebSocket = false;

        foreach (string line in lines)
        {
            Match tokenMatch = TokenHeaderRegex.Match(line);
            if (tokenMatch.Success)
            {
                providedToken = tokenMatch.Groups[1].Value.Trim();
            }
            if (UpgradeWsRegex.IsMatch(line))
            {
                isWebSocket = true;
            }
        }

        if (!FixedTimeEquals(providedToken, _token))
        {
            return null;
        }

        List<string> output = new List<string>(lines.Length + 1);
        bool connectionWritten = false;
        foreach (string line in lines)
        {
            if (TokenHeaderRegex.IsMatch(line))
            {
                continue;
            }
            if (HostHeaderRegex.IsMatch(line))
            {
                output.Add("Host: 127.0.0.1:" + _targetPort);
                continue;
            }
            if (OriginHeaderRegex.IsMatch(line))
            {
                output.Add("Origin: http://127.0.0.1:" + _targetPort);
                continue;
            }
            if (!isWebSocket && ConnectionHeaderRegex.IsMatch(line))
            {
                if (!connectionWritten)
                {
                    output.Add("Connection: close");
                    connectionWritten = true;
                }
                continue;
            }
            output.Add(line);
        }

        if (!isWebSocket && !connectionWritten)
        {
            output.Insert(Math.Max(1, output.Count - 2), "Connection: close");
        }

        return Encoding.ASCII.GetBytes(string.Join("\r\n", output.ToArray()));
    }
}
'@

if (-not ("SimNavFR24BridgeServer" -as [type])) {
    Add-Type -TypeDefinition $BridgeSource -Language CSharp
}

$BindAddresses = Resolve-BridgeBindAddresses $ListenAddress
$ReadyDirectory = Split-Path -Parent $ReadyFile
New-Item -ItemType Directory -Force -Path $ReadyDirectory | Out-Null

$Bridge = [SimNavFR24BridgeServer]::new($BindAddresses, $ListenPort, $TargetPort, $Token)
$Bridge.Start()
Set-Content -LiteralPath $ReadyFile -Value "$PID" -Encoding ascii

try {
    $Bridge.RunUntilCancelled()
} finally {
    $Bridge.Dispose()
    if (Test-Path -LiteralPath $ReadyFile) {
        Remove-Item -LiteralPath $ReadyFile -Force
    }
}
