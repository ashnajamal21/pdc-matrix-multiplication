#!/usr/bin/env bash
set -e
cd ~/pdc-project
pkill -f 'webapp/app.py' || true
sleep 1
nohup python3 webapp/app.py > /tmp/flask_demo.log 2>&1 &
disown
sleep 2
echo LAUNCHED
