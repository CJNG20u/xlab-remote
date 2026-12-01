#!/bin/sh
set -eu
python3 /app/gateway_devices.py /app/docker-nginx.conf > /etc/nginx/conf.d/default.conf
