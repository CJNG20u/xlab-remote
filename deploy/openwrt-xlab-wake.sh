#!/bin/sh
# xlab-remote: OpenWrt forced command for waking several TVs with one SSH key.
# Install as /usr/bin/xlab-wake (chmod 755) and list allowed MACs, one per
# line, in /etc/xlab-wake.macs. In /etc/dropbear/authorized_keys change the
# key's  command="/usr/bin/etherwake -b -i br-lan AA:BB:..."  to
#        command="/usr/bin/xlab-wake"
# The gateway still sends "/usr/bin/etherwake -b -i <iface> <MAC>"; this only
# runs it when the interface name is sane and the MAC is on the allow-list.
set -f
set -- $SSH_ORIGINAL_COMMAND
[ "$#" -eq 5 ] && [ "$1" = /usr/bin/etherwake ] && [ "$2" = -b ] && [ "$3" = -i ] || exit 1
case "$4" in *[!A-Za-z0-9_.-]*|'') exit 1 ;; esac
mac=$(printf '%s' "$5" | tr 'a-f' 'A-F')
grep -qixF "$mac" /etc/xlab-wake.macs 2>/dev/null || exit 1
exec /usr/bin/etherwake -b -i "$4" "$mac"
