@echo off
setlocal
echo KLASSE Connect - instalacao piloto
echo Use somente o pacote verificado fornecido pelo suporte KLASSE.
echo Este pacote ainda nao possui assinatura digital.
choice /C SN /N /M "Aceita instalar este pacote piloto? [S/N] "
if errorlevel 2 exit /b 0
if not errorlevel 1 exit /b 1
powershell.exe -NoProfile -File "%~dp0Install.ps1" -AllowUnsignedPilot
if errorlevel 1 (
    echo Instalacao nao concluida. Contacte o suporte KLASSE.
    pause
    exit /b 1
)
exit /b 0
