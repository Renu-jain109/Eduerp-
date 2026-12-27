#Requires -RunAsAdministrator
$ErrorActionPreference = 'Continue'
$dir = 'D:\EduERP-ASUS-Connection\cert-staging'
$openssl = 'C:\Program Files\Git\usr\bin\openssl.exe'
$ca = 'D:\EduERP-Database-Transfer\mysql-tls\mysql-ca.pem'
$caKey = 'C:\ProgramData\MySQL\MySQL Server 8.0\Data\ca-key.pem'
$csr = Join-Path $dir 'hp-mysql-server.csr.pem'
$key = Join-Path $dir 'hp-mysql-server-key.pem'
$tempCert = Join-Path $dir 'hp-mysql-server-cert.pending.pem'
$cert = Join-Path $dir 'hp-mysql-server-cert.pem'
$certPub = Join-Path $dir 'cert-public-key.pending.pem'
$keyPub = Join-Path $dir 'key-public-key.pending.pem'
if (Test-Path -LiteralPath $cert) { throw 'Final certificate already exists; refusing to overwrite.' }
foreach ($file in @($ca,$caKey,$csr,$key)) { if (-not (Test-Path -LiteralPath $file)) { throw "Required file unavailable: $file" } }
$fingerprint = (& $openssl x509 -in $ca -noout -fingerprint -sha256) -join ''
if ($LASTEXITCODE -ne 0 -or $fingerprint -notmatch 'CB:D5:59:D6:F9:6C:71:E9:8E:CE:F1:30:03:CC:2E:9E:70:50:5B:26:6F:D8:A6:A1:4C:8C:BE:FB:72:B9:EC:0F') { throw 'CA fingerprint mismatch; signing stopped.' }
& $openssl req -in $csr -noout -verify
if ($LASTEXITCODE -ne 0) { throw 'CSR signature verification failed.' }
$serialBytes = New-Object byte[] 16
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($serialBytes); $rng.Dispose()
$serialBytes[0] = $serialBytes[0] -band 0x7f
$serial = ([BitConverter]::ToString($serialBytes) -replace '-', '')
& $openssl x509 -req -in $csr -CA $ca -CAkey $caKey -set_serial "0x$serial" -days 825 -sha256 -copy_extensions copy -out $tempCert
if ($LASTEXITCODE -ne 0) { throw 'Signing failed; pending file may remain for review.' }
& $openssl verify -CAfile $ca -purpose sslserver -verify_hostname LAPTOP-M38S7O9Q $tempCert
if ($LASTEXITCODE -ne 0) { throw 'Certificate chain, time, hostname or serverAuth verification failed.' }
$details = (& $openssl x509 -in $tempCert -noout -text) -join "`n"
if ($LASTEXITCODE -ne 0 -or $details -notmatch 'DNS:LAPTOP-M38S7O9Q(?:\s|,|$)' -or $details -notmatch 'TLS Web Server Authentication') { throw 'Required DNS SAN or serverAuth extension missing.' }
& $openssl x509 -in $tempCert -pubkey -noout -out $certPub
if ($LASTEXITCODE -ne 0) { throw 'Cannot read certificate public key.' }
& $openssl pkey -in $key -pubout -out $keyPub
if ($LASTEXITCODE -ne 0) { throw 'Cannot derive server public key.' }
if ((Get-Content -Raw -LiteralPath $certPub).Trim() -cne (Get-Content -Raw -LiteralPath $keyPub).Trim()) { throw 'Certificate and server private key do not match.' }
Remove-Item -LiteralPath $certPub,$keyPub -Force
Move-Item -LiteralPath $tempCert -Destination $cert
& $openssl x509 -in $cert -noout -subject -issuer -dates -fingerprint -sha256
if ($LASTEXITCODE -ne 0) { throw 'Certificate summary failed.' }
Write-Output 'Certificate signed and verified. MySQL was not reconfigured or restarted.'
