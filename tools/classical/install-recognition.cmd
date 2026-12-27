@echo off
setlocal
pushd "%~dp0"
echo RhinE Classical - optional local score recognition
echo This step needs 64-bit Python 3.12, internet and several GB of disk space.
echo The installer downloads Python dependencies, NoteLens and the Copista models.
choice /M "Install local recognition"
if errorlevel 2 goto done
py -3.12 -c "import sys,tkinter; assert sys.maxsize > 2**32" >nul 2>&1
if errorlevel 1 (
    echo Install Python 3.12 x64 with the Python launcher and Tcl/Tk from python.org, then try again.
    goto done
)
py -3.12 -X utf8 setup_notelens.py --reader
if errorlevel 1 (
    echo Installation incomplete. Check the messages above and retry.
) else (
    echo Ready. Return to RhinE and refresh the score tasks.
)
:done
popd
pause
