#!/usr/bin/env python3
"""Run the experiment with an injected key or only this verified service's STRATA_API_KEY."""
import os
import re
import shutil
import subprocess
import sys

os.environ.setdefault('XDG_RUNTIME_DIR', '/run/user/1000')
os.environ.setdefault('DBUS_SESSION_BUS_ADDRESS', 'unix:path=/run/user/1000/bus')
try:
    pid = subprocess.check_output(['systemctl', '--user', 'show', 'strata.service', '-p', 'MainPID', '--value'], text=True).strip()
    assert pid.isdecimal() and int(pid) > 0
    active = subprocess.check_output(['systemctl', '--user', 'is-active', 'strata.service'], text=True).strip()
    assert active == 'active'
    listen = subprocess.check_output(['ss', '-ltnp', '( sport = :8080 )'], text=True)
    assert re.findall(r'pid=(\d+)', listen) == [pid]
    command = open('/proc/' + pid + '/cmdline', 'rb').read().split(b'\x00')
    assert b'/home/g0/strata/terminal/serve/server.py' in command
    assert b'--port' in command and command[command.index(b'--port') + 1] == b'8080'
    key = os.environ.get('STRATA_API_KEY')
    if not key:
        with open('/proc/' + pid + '/environ', 'rb') as environ:
            raw = next((entry[len(b'STRATA_API_KEY='):] for entry in environ.read().split(b'\x00') if entry.startswith(b'STRATA_API_KEY=')), None)
        assert raw
        key = raw.decode('utf-8')
    bun = shutil.which('bun')
    assert bun
    env = os.environ.copy()
    env['STRATA_API_KEY'] = key
    runner = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'runner.ts')
    os.execve(bun, [bun, runner, *sys.argv[1:]], env)
except Exception:
    print('blocked: verified same-endpoint credential launch failed', file=sys.stderr)
    sys.exit(2)
